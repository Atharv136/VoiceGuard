/**
 * Caller reputation store — shared scam database used by both
 * /api/phone/check and the analyze risk scoring (signal #4).
 *
 * The base database is seeded with known India-focused scam numbers.
 * User reports and blocks are held in memory (session-scoped) so no
 * schema migration is required — they will reset on server restart.
 */

export interface ScamEntry {
  number: string;
  type: string;
  reports: number;
}

const SEED_DATABASE: ScamEntry[] = [
  { number: "9821098210", type: "Fake CBI Officer", reports: 1240 },
  { number: "8800112233", type: "Electricity Bill Fraud", reports: 850 },
  { number: "7766554433", type: "Bank KYC Scam", reports: 2100 },
  { number: "9988776655", type: "Lottery Fraud", reports: 560 },
  { number: "8005001234", type: "Insurance Bonus Scam", reports: 320 },
  { number: "9123456789", type: "Fake Job Offer", reports: 145 },
];

// In-memory community reports & personal blocks (session-scoped)
const userReports = new Map<string, number>();
const blockedNumbers = new Set<string>();

function normalize(n: string): string {
  return (n || "").replace(/\D/g, "");
}

export function lookupScamNumber(rawNumber: string): { reported: boolean; reports: number; type?: string } | null {
  const clean = normalize(rawNumber);
  if (!clean) return null;
  const seed = SEED_DATABASE.find((s) => clean.endsWith(s.number));
  const extra = userReports.get(clean) || 0;
  const totalReports = (seed?.reports ?? 0) + extra;
  return {
    reported: !!seed || userReports.has(clean),
    reports: totalReports,
    type: seed?.type,
  };
}

export function isBlockedByUser(rawNumber: string): boolean {
  return blockedNumbers.has(normalize(rawNumber));
}

export function reportScamNumber(rawNumber: string, scamType?: string): { number: string; reports: number } {
  const clean = normalize(rawNumber);
  const existing = userReports.get(clean) || 0;
  userReports.set(clean, existing + 1);
  if (scamType && !SEED_DATABASE.some((s) => s.number === clean)) {
    SEED_DATABASE.push({ number: clean, type: scamType, reports: 1 });
  }
  return { number: clean, reports: lookupScamNumber(clean)?.reports ?? 1 };
}

export function blockScamNumber(rawNumber: string): { number: string; blocked: boolean } {
  const clean = normalize(rawNumber);
  blockedNumbers.add(clean);
  return { number: clean, blocked: true };
}

export function getBlockedNumbers(): string[] {
  return Array.from(blockedNumbers);
}

/** Most recent scam number blocked by the user (for family dashboard display) */
export function getLastBlocked(): string | null {
  return getBlockedNumbers().length > 0 ? getBlockedNumbers()[getBlockedNumbers().length - 1] : null;
}