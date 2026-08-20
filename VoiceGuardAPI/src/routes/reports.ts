import { Router, Request, Response } from "express";
import multer from "multer";
import { v4 as uuidv4 } from "uuid";
import path from "path";
import fs from "fs";
import { db, storage } from "../db";
import { requireAuth, optionalAuth } from "../middleware/auth";
import { defaultRateLimiter } from "../middleware/rateLimiter";
import { categorizeScam, recommendedActions, SignalBreakdown } from "../utils/scamAnalysis";
import { analyzeScamProgression } from "../services/geminiService";
import {
  buildComplaintDescription,
  draftComplaintFor,
  fillComplainantPlaceholders,
} from "../utils/complaint";
import { mapCrimes } from "../utils/crimeMapper";
import {
  CrimeSection,
  EvidenceAttachment,
  IncidentInfo,
  ScamProgression,
  TranscriptSegment,
} from "../types";
import {
  appendCustodyEvent,
  loadCustodyEvents,
  sha256Hex,
  Actors,
  EventTypes,
} from "../utils/custody";
import { buildEvidencePackage, decodeStoragePath } from "../utils/evidencePackage";
import { buildEvidenceDocxWithAudio, buildEvidenceDocxData } from "../utils/evidenceDocx";
import { runKeywordEngine } from "../utils/keywordEngine";
import { sendEmergencyAlert } from "../services/emailService";

const router = Router();

const EVIDENCE_BUCKET = "voiceguard-evidence";

const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 5 },
});

function parseStoredJson<T>(value: unknown, fallback: T): T {
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return (value as T) ?? fallback;
}

/** Pull a caller-stated name from the transcript ("my name is X" / "I am X"). */
function callerNameFromTranscript(transcript: string | null | undefined): string | null {
  if (!transcript) return null;
  const m = transcript.match(
    /(?:my name is|this is|i am|it's|im)\s+([A-Za-z][A-Za-z.\- ]{1,30}?)(?:[.,!?;]|$)/i,
  );
  if (!m) return null;
  const name = m[1].trim().replace(/\s+/g, " ");
  if (!name || name.split(" ").length > 4) return null;
  return `${name} (as stated by the caller in the call)`;
}

/** Pre-fill incident info from the stored analysis; user values override. */
function deriveIncidentInfo(row: any, bodyIncident: Record<string, any>): IncidentInfo {
  const ts = row.created_at ? new Date(row.created_at) : new Date();
  const iso = ts.toISOString();
  return {
    incidentDate: bodyIncident.incidentDate || iso.slice(0, 10),
    incidentTime: bodyIncident.incidentTime || iso.slice(11, 16),
    description: bodyIncident.description || undefined,
    complaintCategory: bodyIncident.complaintCategory || row.scam_category || undefined,
    suspectInfo: bodyIncident.suspectInfo || callerNameFromTranscript(row.transcript) || undefined,
    callerNumber: bodyIncident.callerNumber || row.caller_number || undefined,
  };
}

/**
 * GET /api/reports/:id/evidence-summary
 * Everything the downloadable DOCX evidence package needs (text + integrity):
 * incident info (pre-filled from the analysis), detection details, flagged
 * content with context/timestamps, transcript + segments, attachments with
 * hashes, chain of custody, and the original audio SHA-256.
 */
router.get("/:id/evidence-summary", defaultRateLimiter, optionalAuth, async (req, res) => {
  try {
    const row = await loadAnalysis(String(req.params.id));
    if (!row) return res.status(404).json({ message: "Report not found" });

    const { data: attData, error: attErr } = await db
      .from("evidence_attachments")
      .select("*")
      .eq("analysis_id", row.id)
      .order("created_at", { ascending: true });
    if (attErr) throw attErr;

    const custodyEvents = await loadCustodyEvents(row.id);

    const segments: TranscriptSegment[] | null = Array.isArray(row.transcript_segments)
      ? row.transcript_segments
      : null;
    const storedMatches = Array.isArray(row.flagged_matches) ? row.flagged_matches : null;
    const flagged = storedMatches
      ? storedMatches
      : row.transcript
        ? runKeywordEngine(String(row.transcript), segments).matches
        : [];

    const verdict = row.aurigin_verdict ?? null;
    const verdictLabel =
      verdict === "spoofed"
        ? "Likely AI-generated"
        : verdict === "partially_spoofed"
          ? "Inconclusive (partially spoofed)"
          : verdict === "bonafide"
            ? "Likely authentic"
            : "Inconclusive";

    res.json({
      analysisId: row.id,
      incidentInfo: deriveIncidentInfo(row, {}),
      detectedAt: row.created_at ? new Date(row.created_at).toISOString() : null,
      detection: {
        verdict,
        verdictLabel,
        score: row.aurigin_score ?? null,
        confidence: row.aurigin_confidence ?? null,
        model: row.aurigin_model ?? null,
        unavailable: !verdict,
        warnings: [],
      },
      keywordScore: row.keyword_score ?? null,
      scamCategory: row.scam_category ?? null,
      callerNumber: row.caller_number ?? null,
      transcript: row.transcript ?? "",
      transcriptSegments: segments,
      transcriptModel: row.transcript_model ?? null,
      flagged,
      attachments: attData ?? [],
      custodyEvents,
      originalSha256: row.original_sha256 ?? null,
      audioUrl: row.audio_url ?? null,
    });
  } catch (err) {
    console.error("[Reports] Evidence summary failed:", (err as Error).message);
    res.status(500).json({ message: (err as Error).message });
  }
});

/** Enrich a stored analysis row with derived report contents (§4.13) */
function enrichAnalysis(row: any): any {
  if (!row) return row;
  const keywords: string[] = Array.isArray(row.detected_keywords) ? row.detected_keywords : [];
  const category = row.scam_category || categorizeScam(keywords, row.transcript);
  let signals: SignalBreakdown | null = null;
  if (typeof row.signal_breakdown === "string") {
    try {
      signals = JSON.parse(row.signal_breakdown) as SignalBreakdown;
    } catch {
      signals = null;
    }
  } else if (row.signal_breakdown && typeof row.signal_breakdown === "object") {
    signals = row.signal_breakdown as SignalBreakdown;
  }
  return {
    ...row,
    scamCategory: category,
    recommendedActions: recommendedActions(row.risk_level, category),
    signalBreakdown: signals,
  };
}

/**
 * GET /api/reports/history
 * Fetches current user's analysis history.
 */
router.get("/history", defaultRateLimiter, requireAuth, async (req: Request, res: Response) => {
  try {
    const { data, error } = await db
      .from("analyses")
      .select("*")
      .eq("user_id", req.user!.id)
      .order("created_at", { ascending: false });

    if (error) throw error;
    res.json(data.map(enrichAnalysis));
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * GET /api/reports/:id_or_slug
 * Fetches a specific report (handles both UUID and shared slug).
 */
router.get("/:id", defaultRateLimiter, async (req: Request, res: Response) => {
  try {
    const id = req.params.id;

    // First try shared reports via slug
    const { data: shared } = await db
      .from("shared_reports")
      .select("analysis_id, expires_at")
      .eq("slug", id)
      .single();

    if (shared) {
      if (new Date(shared.expires_at) < new Date()) {
        return res.status(410).json({ message: "Shared report has expired" });
      }
      const { data: analysis } = await db
        .from("analyses")
        .select("*")
        .eq("id", shared.analysis_id)
        .single();
      return res.json(enrichAnalysis(analysis));
    }

    // Otherwise try direct analysis ID (requires auth)
    // For this build, we allow public view if ID is known, or you can add auth check here.
    const { data: analysis, error } = await db.from("analyses").select("*").eq("id", id).single();
    if (error || !analysis) {
      return res.status(404).json({ message: "Report not found" });
    }

    res.json(enrichAnalysis(analysis));
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

/** Shared loader: resolve an analysis row by shared slug or raw UUID */
async function loadAnalysis(idOrSlug: string): Promise<any | null> {
  const { data: shared } = await db
    .from("shared_reports")
    .select("analysis_id, expires_at")
    .eq("slug", idOrSlug)
    .single();
  if (shared) {
    if (new Date(shared.expires_at) < new Date()) return null;
    const { data: analysis } = await db
      .from("analyses")
      .select("*")
      .eq("id", shared.analysis_id)
      .single();
    return analysis ?? null;
  }
  const { data: analysis, error } = await db
    .from("analyses")
    .select("*")
    .eq("id", idOrSlug)
    .single();
  return error || !analysis ? null : analysis;
}

/**
 * POST /api/reports/:id/evidence
 * Builds the full report for an analysis (§6.2/§6.3/§6.4/§6.6):
 *   complaintText — auto-drafted complaint (stored at analysis time, or
 *                   regenerated on demand; null when no scam was flagged)
 *   evidence     — transcription, summary, risk analysis, crime sections,
 *                  scam progression, audio file URL, caller number, timestamp
 */
router.post("/:id/evidence", defaultRateLimiter, optionalAuth, async (req, res) => {
  try {
    const row = await loadAnalysis(String(req.params.id));
    if (!row) {
      return res.status(404).json({ message: "Report not found" });
    }

    const transcript: string = row.transcript || "";
    const category = row.scam_category || categorizeScam(row.detected_keywords || [], transcript);

    const progression =
      parseStoredJson<ScamProgression | null>(row.scam_progression, null) ??
      (await analyzeScamProgression(transcript, row.detected_keywords || []));

    // A complaint is only meaningful when a scam was actually flagged
    const scamFlagged = row.risk_level !== "Safe" || (row.combined_score ?? 0) > 20;

    // Applicable offences under Indian law — Gemini's mapping if available,
    // otherwise the deterministic category/pattern map. Empty when no scam.
    const crimeSections: CrimeSection[] = scamFlagged
      ? progression?.applicableCrimes && progression.applicableCrimes.length > 0
        ? progression.applicableCrimes
        : mapCrimes(category, progression?.pattern)
      : [];

    let complaintText: string | null = null;
    if (scamFlagged) {
      // Complainant identity from the report owner's profile (Settings tab) so
      // the draft is fully filled — never placeholders once the user saved
      // their details.
      const { data: profile } = row.user_id
        ? await db.from("profiles").select("*").eq("id", row.user_id).single()
        : { data: null };
      const complainant = {
        name: profile?.full_name ?? null,
        address: profile?.address ?? null,
        contactNumber: profile?.contact_number ?? null,
      };

      const stored =
        typeof row.complaint_text === "string" && row.complaint_text.trim()
          ? row.complaint_text
          : null;
      const generated =
        stored ?? (await draftComplaintFor(row, progression, category, complainant));
      complaintText = fillComplainantPlaceholders(generated, complainant);

      // Persist the filled draft so later visits never regenerate it.
      if (complaintText && complaintText !== stored) {
        await Promise.resolve(
          db.from("analyses").update({ complaint_text: complaintText }).eq("id", row.id),
        ).catch(() => {});
      }
    }

    const createdAt = row.created_at ? new Date(row.created_at) : new Date();

    const summaryParts: string[] = [];
    if (row.intent_flags && row.intent_flags.length > 0) {
      summaryParts.push(`Intent signals: ${row.intent_flags.join(", ")}.`);
    }
    summaryParts.push(`Detected pattern: ${category}.`);
    if (progression && !progression.unavailable) {
      summaryParts.push(`Escalation: ${progression.escalation}`);
    }

    const signals: SignalBreakdown | null = parseStoredJson(row.signal_breakdown, null);

    const riskAnalysis = {
      riskLevel: row.risk_level,
      combinedScore: row.combined_score ?? null,
      riskBand: signals
        ? row.combined_score <= 20
          ? "Low"
          : row.combined_score <= 45
            ? "Suspicious"
            : row.combined_score <= 70
              ? "High"
              : "Dangerous"
        : null,
      signalBreakdown: signals,
      keywordScore: row.keyword_score,
      auriginScore: row.aurigin_score,
      auriginVerdict: row.aurigin_verdict ?? null,
      detectedKeywords: row.detected_keywords || [],
      scamCategory: category,
      recommendedActions: recommendedActions(row.risk_level, category),
    };

    res.json({
      analysisId: row.id,
      complaintText,
      evidence: {
        transcription: transcript,
        summary: summaryParts.join(" ") || "No summary available.",
        riskAnalysis,
        scamProgression: progression,
        crimeSections,
        audioUrl: row.audio_url ?? null,
        timestamp: createdAt.toISOString(),
        callerNumber: row.caller_number ?? null,
      },
    });
  } catch (err) {
    console.error("[Reports] Evidence generation failed:", (err as Error).message);
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * GET /api/reports/:id/evidence-attachments
 * Lists the user-provided supporting attachments for an analysis.
 */
router.get("/:id/evidence-attachments", defaultRateLimiter, optionalAuth, async (req, res) => {
  try {
    const row = await loadAnalysis(String(req.params.id));
    if (!row) return res.status(404).json({ message: "Report not found" });

    const { data, error } = await db
      .from("evidence_attachments")
      .select("*")
      .eq("analysis_id", row.id)
      .order("created_at", { ascending: false });
    if (error) throw error;
    res.json({ attachments: data ?? [] });
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * POST /api/reports/:id/evidence-attachments
 * Uploads user-provided supporting evidence (screenshots, chats, docs…).
 * Every file is SHA-256 hashed and logged to the chain of custody.
 */
router.post(
  "/:id/evidence-attachments",
  defaultRateLimiter,
  optionalAuth,
  attachmentUpload.array("attachments"),
  async (req, res) => {
    try {
      const row = await loadAnalysis(String(req.params.id));
      if (!row) return res.status(404).json({ message: "Report not found" });
      const files = (req.files as Express.Multer.File[]) ?? [];
      if (files.length === 0) return res.status(400).json({ message: "No attachments provided" });

      const actor = req.user ? `user:${req.user.id}` : Actors.user;
      const stored: EvidenceAttachment[] = [];

      for (const file of files) {
        const safeName = path.basename(file.originalname).replace(/[^\w.\- ]/g, "_") || "file";
        const storagePath = `analyses/${row.id}/attachments/${uuidv4()}-${safeName}`;
        const { error: upErr } = await storage
          .from(EVIDENCE_BUCKET)
          .upload(storagePath, file.buffer, {
            contentType: file.mimetype || "application/octet-stream",
            upsert: false,
          });
        if (upErr) throw new Error(`Storage upload failed: ${upErr.message}`);

        const sha = sha256Hex(file.buffer);
        const { data: inserted, error: dbErr } = await db
          .from("evidence_attachments")
          .insert({
            analysis_id: row.id,
            filename: file.originalname,
            mime_type: file.mimetype || null,
            size_bytes: file.size,
            sha256: sha,
            storage_path: storagePath,
          })
          .select()
          .single();
        if (dbErr) {
          console.error("[Reports] Attachment row insert failed:", dbErr.message);
          await storage
            .from(EVIDENCE_BUCKET)
            .remove([storagePath])
            .catch(() => {});
          throw new Error(`Database insert failed: ${dbErr.message}`);
        }

        await appendCustodyEvent({
          analysisId: row.id,
          eventType: EventTypes.attachmentAdded,
          action: "User-provided attachment added",
          actor,
          details: {
            filename: file.originalname,
            size_bytes: file.size,
            sha256: sha,
            storage_path: storagePath,
          },
        });

        stored.push(inserted);
      }

      res.status(201).json({ attachments: stored });
    } catch (err) {
      console.error("[Reports] Attachment upload failed:", (err as Error).message);
      res.status(500).json({ message: (err as Error).message });
    }
  },
);

/**
 * DELETE /api/reports/:id/evidence-attachments/:attachmentId
 * Removes a supporting attachment (file + row + custody event).
 */
router.delete(
  "/:id/evidence-attachments/:attachmentId",
  defaultRateLimiter,
  optionalAuth,
  async (req, res) => {
    try {
      const row = await loadAnalysis(String(req.params.id));
      if (!row) return res.status(404).json({ message: "Report not found" });

      const { data: att, error } = await db
        .from("evidence_attachments")
        .select("*")
        .eq("id", String(req.params.attachmentId))
        .eq("analysis_id", row.id)
        .single();
      if (error || !att) return res.status(404).json({ message: "Attachment not found" });

      await storage
        .from(EVIDENCE_BUCKET)
        .remove([att.storage_path])
        .catch(() => {});
      await db.from("evidence_attachments").delete().eq("id", att.id);

      await appendCustodyEvent({
        analysisId: row.id,
        eventType: EventTypes.attachmentRemoved,
        action: "User-provided attachment removed",
        actor: req.user ? `user:${req.user.id}` : Actors.user,
        details: { filename: att.filename, sha256: att.sha256 },
      });

      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ message: (err as Error).message });
    }
  },
);

/**
 * POST /api/reports/:id/evidence-docx
 * Builds the evidence DOCX with the call recording EMBEDDED inside it as an
 * OLE Packager object — the audio travels with the document itself.
 */
router.post("/:id/evidence-docx", defaultRateLimiter, optionalAuth, async (req, res) => {
  try {
    const row = await loadAnalysis(String(req.params.id));
    if (!row) return res.status(404).json({ message: "Report not found" });

    const { data: attData } = await db
      .from("evidence_attachments")
      .select("*")
      .eq("analysis_id", row.id)
      .order("created_at", { ascending: true });
    const attachments = (attData ?? []).map((a) => ({
      filename: a.filename,
      size_bytes: a.size_bytes,
      sha256: a.sha256,
    }));

    const baseData = await buildEvidenceDocxData(row);
    const data = { ...baseData, attachments };

    let audioBuffer: Buffer | null = null;
    let audioExt = "wav";
    let audioMime = "audio/x-wav";
    if (row.audio_url) {
      const path = decodeStoragePath(row.audio_url);
      if (path) {
        const { data: blob } = await storage.from(EVIDENCE_BUCKET).download(path);
        if (blob) {
          audioBuffer = Buffer.from(await (blob as Blob).arrayBuffer());
          const extMatch = row.original_filename
            ? /\.([a-zA-Z0-9]+)$/.exec(row.original_filename)
            : null;
          audioExt = extMatch ? extMatch[1].toLowerCase() : "wav";
          audioMime = row.original_metadata?.mime_type || `audio/${audioExt}`;
        }
      }
    }

    if (!audioBuffer) {
      return res.status(409).json({
        message: "The call recording is not available, so it cannot be embedded in the document.",
      });
    }

    const docxBuffer = await buildEvidenceDocxWithAudio({
      ...data,
      audioBuffer,
      audioExt,
      audioMime,
    });

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="voiceguard-evidence-${row.id}.docx"`,
    );
    res.setHeader("Content-Length", docxBuffer.length);
    res.send(docxBuffer);
  } catch (err) {
    console.error("[Reports] Evidence DOCX generation failed:", (err as Error).message);
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * POST /api/reports/:id/evidence-package
 * Generates the full evidence package ZIP (§6–§10):
 * original audio, detection results, transcript, flagged content,
 * user attachments, chain of custody, manifest, PDF summary, SHA-256 sums.
 *
 * Body (JSON): { incidentInfo?: { incidentDate, incidentTime, description,
 * complaintCategory, suspectInfo, callerNumber } }
 * Missing incident fields are pre-filled from the stored analysis
 * (call date/time, scam category, caller number, caller-stated name), so the
 * package always carries the known facts — user input only overrides them.
 * Headers on response: X-Evidence-Id, X-Zip-Sha256, X-Zip-Size.
 */
router.post("/:id/evidence-package", defaultRateLimiter, optionalAuth, async (req, res) => {
  try {
    const row = await loadAnalysis(String(req.params.id));
    if (!row) return res.status(404).json({ message: "Report not found" });

    const bodyIncident =
      req.body && typeof req.body.incidentInfo === "object" && req.body.incidentInfo !== null
        ? req.body.incidentInfo
        : {};

    // Pre-fill from the stored analysis; user-provided values win.
    const incidentInfo: IncidentInfo | null = deriveIncidentInfo(row, bodyIncident);

    const { data: attData, error: attErr } = await db
      .from("evidence_attachments")
      .select("*")
      .eq("analysis_id", row.id)
      .order("created_at", { ascending: true });
    if (attErr) throw attErr;

    const custodyEvents = await loadCustodyEvents(row.id);

    const built = await buildEvidencePackage({
      analysisId: row.id,
      row,
      incidentInfo,
      attachments: attData ?? [],
      custodyEvents,
      custodyActor: req.user ? `user:${req.user.id}` : Actors.user,
    });

    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${built.zipPath.split(/[\\/]/).pop()}"`,
    );
    res.setHeader("Content-Length", built.zipSizeBytes);
    res.setHeader("X-Evidence-Id", built.evidenceId);
    res.setHeader("X-Zip-Sha256", built.zipSha256);
    res.setHeader("X-Zip-Size", built.zipSizeBytes);

    const stream = fs.createReadStream(built.zipPath);
    stream.on("close", () => {
      fs.promises.rm(path.dirname(built.zipPath), { recursive: true, force: true }).catch(() => {});
    });
    stream.pipe(res);
  } catch (err) {
    console.error("[Reports] Evidence package generation failed:", (err as Error).message);
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * POST /api/reports/:id/resend-alert
 * Re-sends the emergency alert email for an analysis to the owner's
 * emergency contact (used from the report page banner).
 */
router.post(
  "/:id/resend-alert",
  defaultRateLimiter,
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const analysis = await loadAnalysis(String(req.params.id));
      if (!analysis) {
        return res.status(404).json({ message: "Report not found" });
      }

      const userId = analysis.user_id;
      const { data: profile } = userId
        ? await db
            .from("profiles")
            .select("full_name, emergency_contact_email")
            .eq("id", userId)
            .single()
        : { data: null };

      const emergencyEmail = profile?.emergency_contact_email;
      if (!emergencyEmail) {
        return res
          .status(400)
          .json({ message: "No emergency contact email is set on this account" });
      }

      await sendEmergencyAlert({
        userName: profile.full_name || "a VoiceGuard user",
        emergencyEmail,
        riskLevel: analysis.risk_level,
        detectedKeywords: Array.isArray(analysis.detected_keywords)
          ? analysis.detected_keywords
          : [],
        reportUrl: `${process.env.FRONTEND_URL || "http://localhost:8080"}/result/${analysis.shared_report_slug || analysis.id}`,
      });

      res.json({ ok: true, sentTo: emergencyEmail });
    } catch (err) {
      console.error("[Reports] Resend alert failed:", (err as Error).message);
      res.status(500).json({ message: (err as Error).message });
    }
  },
);

export default router;
