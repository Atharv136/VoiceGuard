/**
 * Keyword Engine — scans transcript for known scam phrases.
 * Returns matched phrases and a keyword score (0–100).
 */

const SCAM_PHRASES = [
  // Digital arrest / CBI (India's #1 scam)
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

  // Financial urgency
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

  // Secrecy tactics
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

  // OTP / Data requests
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

  // KYC / Bank impersonation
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

  // Family emergency manipulation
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

  // Prize / lottery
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

  // Remote access apps
  "anydesk",
  "install anydesk",
  "teamviewer",
  "install teamviewer",
  "screen sharing",
  "share screen",
];

export interface KeywordEngineResult {
  detectedKeywords: string[];
  keywordScore: number;
  hitCount: number;
}

export function runKeywordEngine(transcript: string): KeywordEngineResult {
  if (!transcript || transcript.trim().length === 0) {
    return { detectedKeywords: [], keywordScore: 0, hitCount: 0 };
  }

  const lower = transcript.toLowerCase();
  const detectedKeywords: string[] = [];
  let hitCount = 0;

  for (const phrase of SCAM_PHRASES) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`\\b${escaped}\\b`, "i");
    if (regex.test(lower)) {
      detectedKeywords.push(phrase);
      hitCount++;
    }
  }

  // Score: each hit adds 20 points, capped at 100
  const keywordScore = Math.min(100, hitCount * 20);

  return { detectedKeywords, keywordScore, hitCount };
}