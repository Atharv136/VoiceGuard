/**
 * Scam Analysis helpers — scam categorization, recommended actions,
 * and the 5-signal detailed risk score (spec §10):
 *   voice (25) + keywords (25) + intent (20) + reputation (15) + pattern (15)
 */

export interface IntentAnalysis {
  score: number; // 0–20
  flags: string[];
  summary: string;
  unavailable: boolean;
}

export interface SignalBreakdown {
  voice: number; // /25
  keywords: number; // /25
  intent: number; // /20
  reputation: number; // /15
  pattern: number; // /15
}

export interface DetailedScore {
  combinedScore: number; // 0–100
  band: "Low" | "Suspicious" | "High" | "Dangerous";
  signals: SignalBreakdown;
}

const CATEGORY_RULES: { category: string; patterns: RegExp[] }[] = [
  {
    category: "Digital Arrest / Govt Impersonation",
    patterns: [/digital arrest/, /arrest warrant/, /non-bailable/, /money laundering/, /cbi/, /fbi/, /police/, /income tax/, /enforcement directorate/, /court summons/, /court notice/, /government notice/, /customs/, /ed\b/, /rbi safe account/, /trai/],
  },
  {
    category: "Banking / KYC Fraud",
    patterns: [/kyc/, /bank manager/, /account will be blocked/, /account blocked/, /account suspended/, /sim (card )?will be blocked/, /sim block/],
  },
  {
    category: "OTP / Credential Theft",
    patterns: [/otp/, /one time password/, /cvv/, /atm pin/, /upi pin/, /card number/, /debit card/, /verify your identity/, /account verification/, /last four digits/, /mother maiden name/, /share the six digit/],
  },
  {
    category: "Family Emergency / Voice Clone",
    patterns: [/i am in danger/, /i am in trouble/, /i was in an accident/, /take me to the station/, /pay for damages/, /bail this out/, /accident happened/, /i had an accident/, /kidnapped/, /police custody/, /my phone is broken/, /calling from this number/, /do not tell papa/, /do not tell mom/, /do not tell mummy/, /don't tell anyone/],
  },
  {
    category: "Lottery / Prize Scam",
    patterns: [/prize money/, /lottery/, /you have won/, /lucky draw/, /claim your prize/, /kbc/, /congratulations you have won/],
  },
  {
    category: "Remote Access / Screen Sharing",
    patterns: [/anydesk/, /teamviewer/, /screen sharing/, /share screen/],
  },
  {
    category: "Financial / Payment Fraud",
    patterns: [/send money/, /send money right now/, /transfer money/, /send immediately/, /transfer immediately/, /pay now/, /urgent transfer/, /processing fee/, /clearance fee/, /pay gst/, /refund/, /loan approved/, /double your money/, /work from home/, /easy money/],
  },
];

export function categorizeScam(keywords: string[], transcript?: string): string {
  const haystack = `${(keywords || []).join(" ")} ${transcript || ""}`.toLowerCase();
  if (!haystack.trim()) return "Unknown / No indicators";
  for (const rule of CATEGORY_RULES) {
    if (rule.patterns.some((p) => p.test(haystack))) return rule.category;
  }
  return "General Scam";
}

export function recommendedActions(
  riskLevel: "Safe" | "Suspicious" | "Dangerous",
  category: string,
): string[] {
  const base: Record<string, string[]> = {
    Dangerous: [
      "Hang up immediately and do not call the number back.",
      "Do not share OTPs, PINs, card details or money — even for 'verification'.",
      `Scam pattern: ${category}`,
      "Report on the National Cyber Crime helpline 1930 (available 24x7).",
      "If you shared bank details, contact your bank right away to freeze the account.",
      "Tell a trusted family member about this call.",
    ],
    Suspicious: [
      `Possible pattern: ${category}`,
      "Do not share OTPs, PINs or money during the call.",
      "Hang up and call the organisation back on their official number (from their website / your card).",
      "Note down the caller number and keep the recording as evidence.",
    ],
    Safe: [
      "No scam indicators found — this call looks legitimate.",
      "Stay alert: scammers often follow up with a second call.",
    ],
  };
  return base[riskLevel];
}

/** Voice anti-spoof signal (spec: 0–30 → 0, 31–50 → 10, 51–70 → 20, 71–100 → 25) */
export function voiceSignal(auriginScore: number): number {
  if (auriginScore <= 30) return 0;
  if (auriginScore <= 50) return 10;
  if (auriginScore <= 70) return 20;
  return 25;
}

/** Keyword signal: 5 pts per unique matched keyword, capped at 25 */
export function keywordSignal(detectedKeywords: string[]): number {
  return Math.min(25, (detectedKeywords?.length || 0) * 5);
}

/** Caller reputation signal: min(15, reports_count × 1.25) */
export function reputationSignal(reportCount: number): number {
  return Math.min(15, Math.round(reportCount * 1.25));
}

export interface PatternInput {
  callerNumber?: string;
  transcript?: string;
  hour?: number;
}

/** Pattern signal: unknown number at odd hour (+5), authority claim (+5), money escalation (+5) */
export function patternSignal({ callerNumber, transcript, hour }: PatternInput): number {
  let pts = 0;
  const t = (transcript || "").toLowerCase();
  const h = hour ?? new Date().getHours();
  const oddHour = h >= 22 || h < 6;
  const hasNumber = callerNumber && callerNumber.replace(/\D/g, "").length >= 10;
  if (oddHour && !hasNumber) pts += 5;
  const authorityClaim = /cbi|arrest warrant|digital arrest|police|income tax|customs|court|enforcement directorate|rbi|take me to the station|bail this out/i.test(t);
  if (authorityClaim) pts += 5;
  const wantsMoney = /send money|transfer money|pay now|processing fee|prize money|loan approved|pay for damages|send money right now|bail this out/i.test(t);
  const pressure = /otp|cvv|atm pin|upi pin|do not disconnect|do not tell|blocked|arrest|don't tell anyone|bail/i.test(t);
  if (wantsMoney && pressure) pts += 5;
  return Math.min(15, pts);
}

export function computeDetailedScore(input: {
  auriginScore: number;
  detectedKeywords: string[];
  intentScore: number;
  reputationReports: number;
  callerNumber?: string;
  transcript?: string;
  hour?: number;
}): DetailedScore {
  const signals: SignalBreakdown = {
    voice: voiceSignal(input.auriginScore),
    keywords: keywordSignal(input.detectedKeywords),
    intent: Math.max(0, Math.min(20, input.intentScore || 0)),
    reputation: reputationSignal(input.reputationReports || 0),
    pattern: patternSignal({ callerNumber: input.callerNumber, transcript: input.transcript, hour: input.hour }),
  };
  const combinedScore = signals.voice + signals.keywords + signals.intent + signals.reputation + signals.pattern;
  const band: DetailedScore["band"] =
    combinedScore <= 20 ? "Low"
      : combinedScore <= 45 ? "Suspicious"
        : combinedScore <= 70 ? "High"
          : "Dangerous";
  return { combinedScore, band, signals };
}

const INTENT_WEIGHTS = {
  money: 8,
  threat: 7,
  personalInfo: 5,
  authority: 8,
} as const;

export const INTENT_FLAG_LABELS: Record<keyof typeof INTENT_WEIGHTS, string> = {
  money: "Asking for money / payment",
  threat: "Threats / urgency pressure",
  personalInfo: "Requesting personal info (OTP/PIN)",
  authority: "Impersonating authority",
};

/** Heuristic fallback intent analysis — used when Gemini is unavailable */
export function heuristicIntent(transcript: string): IntentAnalysis {
  const t = (transcript || "").toLowerCase();
  const flags: (keyof typeof INTENT_WEIGHTS)[] = [];
  if (/send money|send money right now|transfer money|pay now|processing fee|prize money|loan approved|double your money|refund|pay for damages|bail this out/i.test(t)) flags.push("money");
  if (/do not disconnect|do not tell|don't tell anyone|arrest|jail|police custody|blocked|non-bailable|will be at your home|i was in an accident|take me to the station|bail/i.test(t)) flags.push("threat");
  if (/otp|cvv|atm pin|upi pin|card number|aadhaar|kyc|verify your identity|share the otp|last four digits|mother maiden name/i.test(t)) flags.push("personalInfo");
  if (/cbi|fbi|police|income tax|customs|court|rbi|trai|enforcement directorate/i.test(t)) flags.push("authority");
  const score = Math.min(20, flags.reduce((s, f) => s + INTENT_WEIGHTS[f], 0));
  return {
    score,
    flags: flags.map((f) => INTENT_FLAG_LABELS[f]),
    summary: flags.length
      ? `Transcript shows ${flags.length} intent signal${flags.length > 1 ? "s" : ""}: ${flags.map((f) => INTENT_FLAG_LABELS[f]).join(", ")}.`
      : "No obvious scam intent detected in the conversation.",
    unavailable: false,
  };
}