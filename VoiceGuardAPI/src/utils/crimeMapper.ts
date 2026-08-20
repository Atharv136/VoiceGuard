/**
 * Crime mapping — maps a detected scam pattern to the offences it
 * constitutes under Indian law (IT Act, 2000 + Bharatiya Nyaya Sanhita, 2023),
 * so the report can say "which crime" each scam stage amounts to.
 */

import { CrimeSection } from "../types";

const IT_66C: CrimeSection = {
  section: "Section 66C",
  law: "Information Technology Act, 2000",
  description: "Identity theft — dishonestly using another person's identity/credential — up to 3 years imprisonment and fine.",
};

const IT_66D: CrimeSection = {
  section: "Section 66D",
  law: "Information Technology Act, 2000",
  description: "Cheating by personation using computer resources — up to 3 years imprisonment and fine.",
};

const BNS_172: CrimeSection = {
  section: "Section 172",
  law: "Bharatiya Nyaya Sanhita, 2023",
  description: "Personating a public servant — up to 2 years imprisonment or fine or both.",
};

const BNS_318_4: CrimeSection = {
  section: "Section 318(4)",
  law: "Bharatiya Nyaya Sanhita, 2023",
  description: "Cheating and dishonestly inducing delivery of property — up to 7 years imprisonment and fine.",
};

const BNS_319: CrimeSection = {
  section: "Section 319",
  law: "Bharatiya Nyaya Sanhita, 2023",
  description: "Cheating by personation — up to 5 years imprisonment and fine.",
};

const BNS_308: CrimeSection = {
  section: "Section 308",
  law: "Bharatiya Nyaya Sanhita, 2023",
  description: "Extortion — putting a person in fear of injury and dishonestly inducing delivery of property — up to 7 years imprisonment and fine.",
};

const BNS_351: CrimeSection = {
  section: "Section 351",
  law: "Bharatiya Nyaya Sanhita, 2023",
  description: "Criminal intimidation — threatening injury to person, reputation or property — up to 2 years imprisonment or fine or both.",
};

const CRIME_MAP: Record<string, CrimeSection[]> = {
  "Digital Arrest / Govt Impersonation": [IT_66D, BNS_318_4, BNS_172, BNS_351],
  "Banking / KYC Fraud": [IT_66D, BNS_318_4, IT_66C],
  "OTP / Credential Theft": [IT_66C, IT_66D, BNS_318_4],
  "Family Emergency / Voice Clone": [IT_66C, BNS_319, BNS_318_4],
  "Lottery / Prize Scam": [BNS_318_4, IT_66D],
  "Remote Access / Screen Sharing": [IT_66C, IT_66D, BNS_318_4],
  "Financial / Payment Fraud": [BNS_318_4, IT_66D, BNS_308],
  "General Scam": [BNS_318_4, IT_66D],
};

/** Stage-level crime hints used by the heuristic progression fallback */
const STAGE_CRIMES: Record<string, CrimeSection> = {
  authority: { ...IT_66D, description: "Personating an official/authority using electronic means — Section 66D, IT Act / Section 172, BNS." },
  banking: { ...IT_66D, description: "Posing as a bank or telecom official to extract money or credentials — Section 66D, IT Act / Section 318(4), BNS." },
  prize: { ...BNS_318_4, description: "Inducing delivery of money on false promise of a prize — Section 318(4), BNS / Section 66D, IT Act." },
  family: { ...IT_66C, description: "Cloning a family member's voice/identity to demand money — Section 66C, IT Act / Section 319, BNS." },
  isolation: { ...BNS_351, description: "Criminal intimidation by isolation and secrecy pressure — Section 351, BNS." },
  data: { ...IT_66C, description: "Obtaining OTPs, PINs or identity details under false pretense — Section 66C, IT Act." },
  money: { ...BNS_318_4, description: "Cheating and inducing transfer of money — Section 318(4), BNS / Section 66D, IT Act." },
  threat: { ...BNS_351, description: "Criminal intimidation via threats of arrest/blocking — Section 351, BNS." },
};

const DEFAULT_CRIMES: CrimeSection[] = [IT_66D, BNS_318_4];

/**
 * Deterministic mapping of a scam category/pattern to the offences it
 * constitutes. Gemini may provide its own richer mapping; this is the
 * always-available fallback so reports never lack the crime information.
 */
export function mapCrimes(category?: string, pattern?: string): CrimeSection[] {
  const haystack = `${category || ""} ${pattern || ""}`.toLowerCase();

  if (haystack.includes("digital arrest") || haystack.includes("government") ||
      haystack.includes("impersonation") || haystack.includes("authority") ||
      haystack.includes("cbi") || haystack.includes("police") || haystack.includes("income tax") ||
      haystack.includes("customs") || haystack.includes("enforcement directorate")) {
    return CRIME_MAP["Digital Arrest / Govt Impersonation"];
  }
  if (haystack.includes("kyc") || haystack.includes("banking") || haystack.includes("sim will be blocked")) {
    return CRIME_MAP["Banking / KYC Fraud"];
  }
  if (haystack.includes("otp") || haystack.includes("credential") || haystack.includes("cvv") ||
      haystack.includes("pin") || haystack.includes("identity")) {
    return CRIME_MAP["OTP / Credential Theft"];
  }
  if (haystack.includes("family") || haystack.includes("voice clone") || haystack.includes("emergency") ||
      haystack.includes("kidnapped") || haystack.includes("accident")) {
    return CRIME_MAP["Family Emergency / Voice Clone"];
  }
  if (haystack.includes("lottery") || haystack.includes("prize") || haystack.includes("won")) {
    return CRIME_MAP["Lottery / Prize Scam"];
  }
  if (haystack.includes("remote access") || haystack.includes("screen sharing") ||
      haystack.includes("anydesk") || haystack.includes("teamviewer")) {
    return CRIME_MAP["Remote Access / Screen Sharing"];
  }
  if (haystack.includes("financial") || haystack.includes("payment") || haystack.includes("fraud") ||
      haystack.includes("money") || haystack.includes("transfer") || haystack.includes("refund") ||
      haystack.includes("loan")) {
    return CRIME_MAP["Financial / Payment Fraud"];
  }

  const known = Object.keys(CRIME_MAP).find((k) => haystack.includes(k.toLowerCase()));
  return known ? CRIME_MAP[known] : DEFAULT_CRIMES;
}

/** Crime hint for a specific heuristic stage (authority / isolation / data / money / threat …) */
export function crimeForStage(kind: string): CrimeSection | undefined {
  return STAGE_CRIMES[kind];
}