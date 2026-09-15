/**
 * Keyword Engine — scans transcript for known scam phrases.
 * Returns matched phrases, a keyword score (0–100), and per-match detail
 * (category, context, approximate timestamp) for the evidence package.
 */

import { FlaggedContent, TranscriptSegment } from "../types";

interface ScamCategory {
  category: string;
  phrases: string[];
}

const SCAM_CATEGORIES: ScamCategory[] = [
  {
    category: "Digital arrest / law-enforcement impersonation",
    phrases: [
      "digital arrest",
      "digital arrest warrant",
      "arrest warrant",
      "non-bailable warrant",
      "money laundering",
      "money laundering case",
      "aadhaar",
      "aadhaar misused",
      "aadhaar card",
      "rbi safe account",
      "safe account",
      "transfer to safe account",
      "do not disconnect",
      "do not disconnect this call",
      "police case",
      "police will come",
      "police will be at your home",
      "cbi",
      "cbi officer",
      "fbi",
      "court summons",
      "court notice",
      "government notice",
      "income tax notice",
      "customs clearance",
      "customs parcel",
      "courier parcel",
      "drug parcel",
      "ed",
      "enforcement directorate",
    ],
  },
  {
    category: "Financial urgency",
    phrases: [
      "send money",
      "send money fast",
      "transfer money",
      "send immediately",
      "transfer immediately",
      "pay now",
      "urgent transfer",
      "registration fee",
      "processing fee",
      "clearance fee",
      "pay processing fee",
      "pay gst",
      "government refund",
      "tax refund",
      "electricity bill overdue",
      "disconnection notice",
    ],
  },
  {
    category: "Secrecy tactics",
    phrases: [
      "do not tell anyone",
      "do not tell your family",
      "do not tell your wife",
      "do not tell your husband",
      "do not tell papa",
      "do not tell mom",
      "do not tell mummy",
      "keep this secret",
      "keep this between us",
      "between us only",
      "do not call back",
      "don't tell anyone",
    ],
  },
  {
    category: "OTP / data requests",
    phrases: [
      "otp",
      "one time password",
      "share otp",
      "share the otp",
      "share your otp",
      "share the six digit otp",
      "six digit otp",
      "cvv",
      "cvv number",
      "atm pin",
      "upi pin",
      "card number",
      "debit card",
      "verify your identity",
      "account verification",
      "verify now",
      "update your account",
      "confirm your details",
      "click this link",
      "click the link",
      "forward this sms",
      "one rupee verification",
      "last four digits",
      "mother maiden name",
    ],
  },
  {
    category: "KYC / bank impersonation",
    phrases: [
      "kyc",
      "kyc expiring today",
      "kyc expire",
      "kyc update",
      "bank manager",
      "account will be blocked",
      "account blocked",
      "account suspended",
      "account closed",
      "sim will be blocked",
      "sim block",
      "sim card will be blocked",
      "trai",
      "from the income tax department",
    ],
  },
  {
    category: "Family emergency manipulation",
    phrases: [
      "i am in danger",
      "i am in trouble",
      "help me",
      "accident happened",
      "i had an accident",
      "kidnapped",
      "emergency",
      "hospital",
      "he is in jail",
      "she is in jail",
      "police custody",
      "i am in police custody",
      "my phone is broken",
      "calling from this number",
      "i was in an accident",
      "take me to the station",
      "pay for damages",
      "bail this out",
    ],
  },
  {
    category: "Prize / lottery",
    phrases: [
      "prize money",
      "lottery",
      "you have won",
      "lucky draw",
      "claim your prize",
      "kbc",
      "kbc lottery",
      "congratulations you have won",
      "loan approved",
      "zero interest",
      "credit card free",
      "work from home",
      "easy money",
      "part time job",
      "make money fast",
      "double your money",
    ],
  },
  {
    category: "Remote access apps",
    phrases: [
      "anydesk",
      "install anydesk",
      "teamviewer",
      "install teamviewer",
      "screen sharing",
      "share screen",
    ],
  },
];

export interface KeywordEngineResult {
  detectedKeywords: string[];
  keywordScore: number;
  hitCount: number;
  /** Per-match detail for the evidence package. */
  matches: FlaggedContent[];
}

const CONTEXT_RADIUS = 80;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Find the approximate start time (seconds) of a character offset in the
 * transcript using word/utterance segments. Returns null when no segments
 * exist — timestamps are never guessed.
 */
function timestampForOffset(
  transcript: string,
  offset: number,
  segments: TranscriptSegment[]
): number | null {
  if (!segments || segments.length === 0) return null;
  // Reconstruct the transcript from segments; segments have the same text as
  // the transcript (punctuation included), so the char offset maps directly.
  let cursor = 0;
  for (const seg of segments) {
    const segText = seg.text ?? "";
    const segEnd = cursor + segText.length;
    if (offset >= cursor && offset <= segEnd) return seg.start;
    cursor = segEnd + 1; // +1 for the joining space
  }
  return null;
}

/**
 * Scan the transcript for every known scam phrase. For each hit, record the
 * phrase, its category, the surrounding context and an approximate timestamp
 * (when transcript segments are available). Multi-word phrases match as whole
 * tokens so "otp" inside "google otp app" is not flagged incorrectly.
 */
export function runKeywordEngine(
  transcript: string,
  segments?: TranscriptSegment[] | null
): KeywordEngineResult {
  const empty: KeywordEngineResult = {
    detectedKeywords: [],
    keywordScore: 0,
    hitCount: 0,
    matches: [],
  };
  if (!transcript || transcript.trim().length === 0) {
    return empty;
  }

  const lower = transcript.toLowerCase();
  const detectedKeywords: string[] = [];
  const matches: FlaggedContent[] = [];
  let hitCount = 0;

  for (const { category, phrases } of SCAM_CATEGORIES) {
    for (const phrase of phrases) {
      const regex = new RegExp(`\\b${escapeRegex(phrase)}\\b`, "i");
      const found = lower.match(regex);
      if (!found || found.index === undefined) continue;
      detectedKeywords.push(phrase);
      hitCount++;

      const startIndex = found.index;
      const context = transcript.slice(
        Math.max(0, startIndex - CONTEXT_RADIUS),
        Math.min(transcript.length, startIndex + phrase.length + CONTEXT_RADIUS),
      );
      matches.push({
        phrase,
        category,
        startIndex,
        context,
        timestamp: timestampForOffset(transcript, startIndex, segments ?? []),
        confidence: null, // keyword engine has no confidence measure — never fabricated
      });
    }
  }

  // Score: each hit adds 20 points, capped at 100
  const keywordScore = Math.min(100, hitCount * 20);

  return { detectedKeywords, keywordScore, hitCount, matches };
}