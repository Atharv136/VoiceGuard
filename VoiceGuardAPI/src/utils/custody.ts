/**
 * Chain of custody + integrity helpers for the evidence package (§7).
 * Events are append-only: once written, they are never modified or deleted.
 */

import crypto from "crypto";
import { db } from "../db";

export interface CustodyEventInput {
  analysisId: string;
  eventType: string;
  action: string;
  actor: string;
  details?: Record<string, unknown> | null;
}

export function sha256Hex(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export function sha256HexStream(): crypto.Hash {
  return crypto.createHash("sha256");
}

/** Persist an immutable audit event. Fails open (logged, never throws). */
export async function appendCustodyEvent(input: CustodyEventInput): Promise<void> {
  try {
    await db.from("evidence_chain_of_custody").insert({
      analysis_id: input.analysisId,
      event_type: input.eventType,
      action: input.action,
      actor: input.actor,
      details: input.details ?? null,
    });
  } catch (err) {
    console.warn("[Custody] Could not persist event:", (err as Error).message);
  }
}

/** Load all custody events for an analysis, oldest first. */
export async function loadCustodyEvents(analysisId: string): Promise<any[]> {
  try {
    const { data, error } = await db
      .from("evidence_chain_of_custody")
      .select("*")
      .eq("analysis_id", analysisId)
      .order("occurred_at", { ascending: true });
    if (error) throw error;
    return data ?? [];
  } catch (err) {
    console.warn("[Custody] Could not load events:", (err as Error).message);
    return [];
  }
}

/** System component names used as custody actors. */
export const Actors = {
  analyzeFlow: "system:analysis-pipeline",
  sessionFlow: "system:live-guard-session",
  attachmentService: "system:attachment-service",
  packageGenerator: "system:evidence-package-generator",
  user: "user",
} as const;

/** Event types used across the evidence lifecycle. */
export const EventTypes = {
  audioUploaded: "audio_uploaded",
  hashGenerated: "hash_generated",
  analysisPerformed: "analysis_performed",
  transcriptGenerated: "transcript_generated",
  attachmentAdded: "attachment_added",
  attachmentRemoved: "attachment_removed",
  packageGenerated: "evidence_package_generated",
} as const;