/**
 * Complaint drafting helpers — shared by the analyze pipeline (auto-draft
 * after analysis) and the evidence endpoint (regenerate on demand).
 */

import { generateComplaint } from "../services/geminiService";
import { ComplaintPayload, ScamProgression } from "../types";
import { mapCrimes } from "./crimeMapper";

/** Extract a ₹ amount mentioned in the transcript (§6.6 pre-fill) */
export function extractAmount(transcript: string): string {
  if (!transcript) return "0";
  const t = transcript.toLowerCase();
  const m =
    t.match(/₹\s?([\d,]+(?:\.\d{1,2})?)/) || t.match(/([\d,]+(?:\.\d{1,2})?)\s*(?:rupees|rs\.?)/);
  if (!m) return "0";
  const digits = m[1]?.replace(/,/g, "");
  return /^\d+$/.test(digits || "") ? digits : "0";
}

export interface ComplaintSource {
  scam_category?: string;
  caller_number?: string | null;
  created_at?: string;
  transcript?: string;
}

/** Complainant identity taken from the user's profile (Settings tab). */
export interface ComplainantInfo {
  name?: string | null;
  address?: string | null;
  contactNumber?: string | null;
}

const NAME_PLACEHOLDER = "[your name]";
const ADDRESS_PLACEHOLDER = "[your address]";
const CONTACT_PLACEHOLDER = "[your contact number]";

/**
 * Replace complainant placeholders inside an existing complaint draft with
 * the user's profile details, so stored drafts never ship placeholders once
 * the user has entered their details in Settings.
 */
export function fillComplainantPlaceholders(
  text: string | null | undefined,
  complainant: ComplainantInfo | null | undefined,
): string {
  if (!text) return text ?? "";
  const name = complainant?.name?.trim() || NAME_PLACEHOLDER;
  const address = complainant?.address?.trim() || ADDRESS_PLACEHOLDER;
  const contact = complainant?.contactNumber?.trim() || CONTACT_PLACEHOLDER;
  return text
    .replace(/\[your name\]/gi, name)
    .replace(/\[your address\]/gi, address)
    .replace(/\[your contact(?: number)?\]/gi, contact);
}

/** Build the pre-filled complaint description from the analysis (§6.6) */
export function buildComplaintDescription(
  row: ComplaintSource,
  progression: ScamProgression | null,
): string {
  const parts: string[] = [];
  if (row.scam_category) parts.push(`Detected scam pattern: ${row.scam_category}.`);
  if (progression && !progression.unavailable && progression.stages.length > 0) {
    parts.push(
      "How the scam unfolded: " +
        progression.stages
          .map(
            (s, i) =>
              `${i + 1}. ${s.stage}${s.timestamp ? ` (around ${s.timestamp})` : ""} — ${s.description}${s.crime ? ` (Crime: ${s.crime})` : ""}`,
          )
          .join(" "),
    );
  }
  if (row.transcript) {
    parts.push(`Transcript of the analyzed call:\n${(row.transcript as string).slice(0, 3000)}`);
  }
  return parts.join("\n\n") || "Scam call detected by VoiceGuard. No transcript was available.";
}

/** Draft the complaint text for an analysis row (§6.6) — Gemini with fallback */
export async function draftComplaintFor(
  row: ComplaintSource,
  progression: ScamProgression | null,
  category?: string,
  complainant?: ComplainantInfo | null,
): Promise<string> {
  const createdAt = row.created_at ? new Date(row.created_at) : new Date();
  const resolvedCategory = category || row.scam_category || "Cyber fraud";
  const applicableCrimes =
    (progression?.applicableCrimes && progression.applicableCrimes.length > 0
      ? progression.applicableCrimes
      : mapCrimes(resolvedCategory, progression?.pattern)) ?? [];

  const payload: ComplaintPayload = {
    incidentType: resolvedCategory,
    callerNumber: row.caller_number || "[caller number]",
    date: createdAt.toLocaleDateString("en-IN"),
    time: createdAt.toLocaleTimeString("en-IN"),
    amountLost: extractAmount(row.transcript || ""),
    description: buildComplaintDescription(row, progression),
    name: complainant?.name?.trim() || "[your name]",
    address: complainant?.address?.trim() || "[your address]",
    contactNumber: complainant?.contactNumber?.trim() || "[your contact number]",
    crimeSections: applicableCrimes.map((c) => `${c.section}, ${c.law}`),
  };

  return generateComplaint(payload);
}
