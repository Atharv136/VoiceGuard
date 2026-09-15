import { GoogleGenerativeAI } from "@google/generative-ai";
import { ComplaintPayload, CrimeSection, ScamProgression, ScamProgressionStage } from "../types";
import { heuristicIntent, INTENT_FLAG_LABELS, IntentAnalysis } from "../utils/scamAnalysis";
import { crimeForStage, mapCrimes } from "../utils/crimeMapper";

const GEMINI_KEY = process.env.GEMINI_API_KEY ?? "";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-flash-latest";

const SYSTEM_PROMPT = `You are a legal document assistant helping Indian citizens file cybercrime complaints. Generate a formal complaint in the exact format required by the National Cyber Crime Reporting Portal of India at cybercrime.gov.in. The complaint must include:
1. A formal salutation to the Cyber Crime Cell
2. A clear incident description using the provided details
3. All relevant facts organized chronologically
4. The financial loss if any
5. A request for investigation and action under the specific law sections provided (e.g. Section 66D, Information Technology Act, 2000; Sections 318/319, Bharatiya Nyaya Sanhita, 2023)
6. A formal closing with the complainant details

Use formal Hindi-English mixed formal language as is standard in Indian legal documents. Do not add any commentary, only output the complaint text.`;

const COMPLAINT_TIMEOUT_MS = 45_000;

export async function generateComplaint(payload: ComplaintPayload): Promise<string> {
  if (!GEMINI_KEY) {
    return buildFallbackComplaint(payload);
  }

  try {
    const genAI = new GoogleGenerativeAI(GEMINI_KEY);
    const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });

    const userPrompt = `Generate a formal cybercrime complaint for the following incident:
- Incident Type: ${payload.incidentType}
- Caller Number: ${payload.callerNumber}
- Date of Incident: ${payload.date}
- Time: ${payload.time}
- Amount Lost (if any): ₹${payload.amountLost || "0"}
- Applicable law sections: ${(payload.crimeSections || []).join("; ") || "Information Technology Act, 2000 and Bharatiya Nyaya Sanhita, 2023"}
- What happened (in complainant's words): ${payload.description}
- Complainant Name: ${payload.name}
- Address: ${payload.address}
- Contact Number: ${payload.contactNumber}`;

    const result = await Promise.race([
      model.generateContent([
        { text: SYSTEM_PROMPT },
        { text: userPrompt },
      ]),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), COMPLAINT_TIMEOUT_MS)),
    ]);

    if (!result) {
      console.warn("[Gemini] Complaint generation timed out — using fallback template");
      return buildFallbackComplaint(payload);
    }

    const text = result.response.text();
    return text;
  } catch (err) {
    console.error("[Gemini] Error:", (err as Error).message);
    return buildFallbackComplaint(payload);
  }
}

function buildFallbackComplaint(p: ComplaintPayload): string {
  return `To,
The Cyber Crime Cell,
[Police Station / Cyber Crime Unit]

Subject: Complaint Regarding Cybercrime — ${p.incidentType}

Respected Sir/Madam,

I, ${p.name}, resident of ${p.address}, contact number ${p.contactNumber}, wish to bring to your kind notice the following incident of cybercrime that I have been subjected to.

INCIDENT DETAILS:
On ${p.date} at ${p.time}, I received a fraudulent call from the number ${p.callerNumber}. The caller, posing as a ${p.incidentType} scammer, did the following:

${p.description}

FINANCIAL LOSS:
The total amount involved / lost is ₹${p.amountLost || "0"}.

LEGAL PROVISIONS:
The above acts constitute offences under ${(p.crimeSections || []).join("; ") || "the Information Technology Act, 2000 (Sections 66C/66D) and the Bharatiya Nyaya Sanhita, 2023 (Sections 318/319)"}.

REQUEST:
I request your good office to kindly register my complaint, initiate investigation against the accused, and take appropriate legal action under the above-mentioned provisions of the Information Technology Act, 2000, and the Bharatiya Nyaya Sanhita, 2023.

I hereby declare that the above information is true and correct to the best of my knowledge and belief.

Yours faithfully,
${p.name}
${p.address}
${p.contactNumber}
Date: ${p.date}`;
}

const INTENT_TIMEOUT_MS = 12_000;

const INTENT_SYSTEM_PROMPT = `You analyze phone call transcripts for scam intent. Focus on the Indian scam context (digital arrest, KYC fraud, OTP theft, family emergency voice cloning, lottery fraud).

Respond with ONLY a JSON object, no commentary, in this exact shape:
{
  "asksForMoney": boolean,
  "threatensOrUrgency": boolean,
  "requestsPersonalInfo": boolean,
  "impersonatesAuthority": boolean,
  "summary": "one sentence"
}`;

/**
 * LLM-based intent analysis (spec §10 signal #3, max 20 pts).
 * Uses Gemini; falls back to keyword heuristics when the key is missing,
 * the call fails, or it takes longer than INTENT_TIMEOUT_MS.
 */
export async function analyzeIntent(transcript: string): Promise<IntentAnalysis> {
  if (!transcript || transcript.trim().length === 0) {
    return { score: 0, flags: [], summary: "No transcript available for intent analysis.", unavailable: false };
  }

  if (!GEMINI_KEY) {
    return heuristicIntent(transcript);
  }

  try {
    const genAI = new GoogleGenerativeAI(GEMINI_KEY);
    const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });

    const result = await Promise.race([
      model.generateContent([
        { text: INTENT_SYSTEM_PROMPT },
        { text: `Transcript:\n${transcript.slice(0, 4000)}` },
      ]),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), INTENT_TIMEOUT_MS)),
    ]);

    if (!result) {
      console.warn("[Gemini] Intent analysis timed out — using heuristic fallback");
      return heuristicIntent(transcript);
    }

    const raw = result.response.text();
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return heuristicIntent(transcript);

    const parsed = JSON.parse(match[0]) as {
      asksForMoney?: boolean;
      threatensOrUrgency?: boolean;
      requestsPersonalInfo?: boolean;
      impersonatesAuthority?: boolean;
      summary?: string;
    };

    const flags: string[] = [];
    let score = 0;
    if (parsed.asksForMoney) { score += 8; flags.push(INTENT_FLAG_LABELS.money); }
    if (parsed.threatensOrUrgency) { score += 7; flags.push(INTENT_FLAG_LABELS.threat); }
    if (parsed.requestsPersonalInfo) { score += 5; flags.push(INTENT_FLAG_LABELS.personalInfo); }
    if (parsed.impersonatesAuthority) { score += 8; flags.push(INTENT_FLAG_LABELS.authority); }

    return {
      score: Math.min(20, score),
      flags,
      summary: typeof parsed.summary === "string" ? parsed.summary : flags.join(", ") || "No scam intent detected.",
      unavailable: false,
    };
  } catch (err) {
    console.error("[Gemini] Intent analysis failed:", (err as Error).message);
    return heuristicIntent(transcript);
  }
}

const PROGRESSION_TIMEOUT_MS = 15_000;

const PROGRESSION_SYSTEM_PROMPT = `You analyze phone call transcripts to map how a scam unfolds, stage by stage. Focus on the Indian scam context (digital arrest, KYC fraud, OTP theft, family emergency voice cloning, lottery fraud, remote access fraud).

For each stage of the scam identified in the conversation, return the stage name, what happened, an approximate timestamp within the call, the scam signals observed, and which crime that stage constitutes under Indian law (Information Technology Act, 2000 and Bharatiya Nyaya Sanhita, 2023).

Respond with ONLY a JSON object, no commentary, in this exact shape:
{
  "applicableCrimes": [
    {
      "section": "e.g. Section 66D",
      "law": "Information Technology Act, 2000",
      "description": "one sentence on what this offence covers"
    }
  ],
  "stages": [
    {
      "stage": "short stage name, e.g. Initial authority claim",
      "description": "one or two sentences on what the caller did in this stage",
      "timestamp": "approximate call time (mm:ss) or empty string if unknown",
      "signals": ["short signal labels, e.g. Impersonating CBI", "Urgency pressure"],
      "crime": "the crime/section this stage constitutes, e.g. 'Personating a public servant — Section 172, BNS'"
    }
  ],
  "pattern": "one sentence naming the overall scam pattern (e.g. Digital arrest fraud)",
  "escalation": "one sentence describing how pressure escalated toward money or data extraction"
}`;

/**
 * Gemini-based scam progression analysis (spec §4.10): a structured,
 * stage-by-stage read of how the scam unfolds across the call timeline.
 * Falls back to keyword heuristics when the key is missing, the call fails,
 * or it takes longer than PROGRESSION_TIMEOUT_MS.
 */
export async function analyzeScamProgression(
  transcript: string,
  detectedKeywords?: string[]
): Promise<ScamProgression> {
  if (!transcript || transcript.trim().length === 0) {
    return {
      stages: [],
      pattern: "No transcript",
      escalation: "No transcript available to trace the scam progression.",
      unavailable: true,
    };
  }

  if (!GEMINI_KEY) {
    return heuristicProgression(transcript, detectedKeywords);
  }

  try {
    const genAI = new GoogleGenerativeAI(GEMINI_KEY);
    const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });

    const result = await Promise.race([
      model.generateContent([
        { text: PROGRESSION_SYSTEM_PROMPT },
        { text: `Transcript:\n${transcript.slice(0, 6000)}` },
      ]),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), PROGRESSION_TIMEOUT_MS)),
    ]);

    if (!result) {
      console.warn("[Gemini] Progression analysis timed out — using heuristic fallback");
      return heuristicProgression(transcript, detectedKeywords);
    }

    const raw = result.response.text();
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return heuristicProgression(transcript, detectedKeywords);

    const parsed = JSON.parse(match[0]) as {
      stages?: Partial<ScamProgressionStage>[];
      pattern?: string;
      escalation?: string;
      applicableCrimes?: Partial<CrimeSection>[];
    };
    const stages: ScamProgressionStage[] = Array.isArray(parsed.stages)
      ? parsed.stages
          .filter((s) => typeof s?.stage === "string" && s.stage.length > 0)
          .slice(0, 12)
          .map((s) => ({
            stage: s.stage as string,
            description: typeof s.description === "string" ? s.description : "",
            timestamp: typeof s.timestamp === "string" && s.timestamp ? s.timestamp : undefined,
            signals: Array.isArray(s.signals) ? s.signals.filter((x) => typeof x === "string") : [],
            crime: typeof s.crime === "string" && s.crime.trim() ? s.crime.trim() : undefined,
          }))
      : [];

    if (stages.length === 0) {
      return heuristicProgression(transcript, detectedKeywords);
    }

    const pattern = typeof parsed.pattern === "string" ? parsed.pattern : "Unknown";
    const applicableCrimes = Array.isArray(parsed.applicableCrimes)
      ? parsed.applicableCrimes
          .filter((c) => typeof c?.section === "string" && c.section.trim())
          .slice(0, 8)
          .map((c) => ({
            section: c.section as string,
            law: typeof c.law === "string" && c.law ? c.law : "Indian law",
            description: typeof c.description === "string" && c.description ? c.description : "",
          }))
      : [];

    return {
      stages,
      pattern,
      escalation:
        typeof parsed.escalation === "string" ? parsed.escalation : "Escalation details not extracted.",
      applicableCrimes:
        applicableCrimes.length > 0 ? applicableCrimes : mapCrimes("", pattern),
      unavailable: false,
    };
  } catch (err) {
    console.error("[Gemini] Progression analysis failed:", (err as Error).message);
    return heuristicProgression(transcript, detectedKeywords);
  }
}

/**
 * Heuristic fallback for scam progression — traces the transcript through
 * the canonical scam arc: authority claim → urgency/secrecy → data/money
 * demand → escalation. Used only when Gemini is unavailable.
 */
function heuristicProgression(transcript: string, detectedKeywords?: string[]): ScamProgression {
  const t = (transcript || "").toLowerCase();
  const keywords = (detectedKeywords || []).map((k) => k.toLowerCase());

  const has = (patterns: RegExp[]) => patterns.some((p) => p.test(t));
  const kwHas = (words: string[]) => words.some((w) => keywords.some((k) => k.includes(w)));

  const stages: ScamProgressionStage[] = [];
  let escalation = "";
  let pattern = "General scam";
  const stageCrime = (kind: string) => crimeForStage(kind)?.section;

  if (has([/cbi|fbi|police|income tax|customs|court|rbi|trai|enforcement directorate|arrest/i]) ||
      kwHas(["cbi", "police", "income tax", "arrest", "court"])) {
    pattern = "Authority impersonation / digital arrest fraud";
    stages.push({
      stage: "Authority claim",
      description: "The caller claimed to represent an official agency (police, CBI, bank, tax department, etc.) to gain authority.",
      signals: ["Impersonating authority"],
      crime: `${stageCrime("authority")} — personating a public servant (BNS 172) / impersonation via computer (IT Act 66D)`,
    });
  } else if (has([/kyc|bank manager|sim will be blocked|account blocked|account suspended/i]) ||
             kwHas(["kyc", "bank manager"])) {
    pattern = "Banking / KYC fraud";
    stages.push({
      stage: "Banking pretext",
      description: "The caller posed as a bank or telecom official and raised an account/SIM problem.",
      signals: ["Banking impersonation", "Account threat"],
      crime: `${stageCrime("banking")} — banking impersonation / cheating by personation (IT Act 66D, BNS 318(4))`,
    });
  } else if (has([/lottery|prize money|you have won|kbc/i]) || kwHas(["lottery", "prize money"])) {
    pattern = "Lottery / prize fraud";
    stages.push({
      stage: "Prize lure",
      description: "The caller announced a lottery or prize win to create excitement and trust.",
      signals: ["Prize lure"],
      crime: `${stageCrime("prize")} — cheating on false promise of a prize (BNS 318(4), IT Act 66D)`,
    });
  } else if (has([/i am in danger|i am in trouble|accident happened|kidnapped|police custody/i]) ||
             kwHas(["accident", "kidnapped"])) {
    pattern = "Family emergency / voice clone fraud";
    stages.push({
      stage: "Emergency claim",
      description: "A caller claiming to be a distressed family member asked for urgent help.",
      signals: ["Family emergency manipulation"],
      crime: `${stageCrime("family")} — cloned identity/voice (IT Act 66C), cheating by personation (BNS 319)`,
    });
  }

  if (has([/do not disconnect|do not tell|keep this secret|between us only/i]) ||
      kwHas(["do not tell", "keep this secret", "do not disconnect"])) {
    stages.push({
      stage: "Isolation / secrecy pressure",
      description: "The caller tried to isolate the victim — asking them not to disconnect, not to tell family, or to keep the call secret.",
      signals: ["Isolation pressure", "Secrecy demand"],
      crime: `${stageCrime("isolation")} — intimidation through secrecy pressure (BNS 351)`,
    });
  }

  if (has([/otp|cvv|atm pin|upi pin|card number|aadhaar|verify your identity|last four digits/i]) ||
      kwHas(["otp", "cvv", "atm pin", "upi pin", "aadhaar"])) {
    stages.push({
      stage: "Personal data request",
      description: "The caller demanded OTPs, PINs, card or identity details under a verification pretext.",
      signals: ["Requesting personal info (OTP/PIN)"],
      crime: `${stageCrime("data")} — obtaining identity/credentials by deception (IT Act 66C)`,
    });
  }

  if (has([/send money|transfer money|pay now|processing fee|prize money|loan approved|safe account|rupees|refund/i]) ||
      kwHas(["send money", "transfer money", "safe account", "processing fee"])) {
    stages.push({
      stage: "Money demand",
      description: "The caller pushed the victim to transfer money — to a 'safe account', as a fee, or for verification.",
      signals: ["Asking for money / payment"],
      crime: `${stageCrime("money")} — cheating and inducing payment (BNS 318(4), IT Act 66D)`,
    });
    escalation = "The scam escalated from the initial pretext to a direct request for money or payment.";
  }

  if (has([/arrest|jail|police will|blocked|non-bailable|at your home|immediately|within|in the next/i])) {
    stages.push({
      stage: "Threat / time pressure",
      description: "The caller used threats (arrest, blocked account) or deadlines to force a quick decision.",
      signals: ["Threats / urgency pressure"],
      crime: `${stageCrime("threat")} — criminal intimidation (BNS 351)`,
    });
    if (!escalation) {
      escalation = "The scam escalated with threats and urgency to pressure the victim into complying fast.";
    }
  }

  if (stages.length === 0) {
    return {
      stages: [],
      pattern: "No clear progression",
      escalation: "The transcript did not match known scam stages.",
      unavailable: true,
    };
  }

  return {
    stages,
    pattern,
    escalation: escalation || "The conversation followed a scripted scam sequence but no explicit money demand was detected.",
    applicableCrimes: mapCrimes("", pattern),
    unavailable: false,
  };
}
