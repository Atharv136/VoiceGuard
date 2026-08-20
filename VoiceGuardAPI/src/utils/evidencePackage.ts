/**
 * Evidence Package Generator (§6–§10)
 *
 * Builds a downloadable ZIP containing:
 *   CASE_SUMMARY.pdf, manifest.json, ORIGINAL/, DETECTION/, TRANSCRIPT/,
 *   FLAGGED_CONTENT/, ATTACHMENTS/, CHAIN_OF_CUSTODY/, INTEGRITY/SHA256SUMS.txt
 *
 * Critical rules honoured here:
 *  - The original audio is copied byte-for-byte and never modified.
 *  - Original evidence and derived/generated files live in separate folders.
 *  - Missing metadata is left as null/"not available" — never fabricated.
 *  - Every file is hashed (SHA-256) and the hashes are bundled in the ZIP.
 *  - The final ZIP itself is hashed and that hash is returned to the caller.
 */

import archiver from "archiver";
import PDFDocument from "pdfkit";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { storage } from "../db";
import { sha256Hex, sha256HexStream } from "./custody";
import { runKeywordEngine } from "./keywordEngine";
import {
  ChainOfCustodyEvent,
  EvidenceAttachment,
  EvidencePackageData,
  FlaggedContent,
  IncidentInfo,
  TranscriptSegment,
} from "../types";

const archiverCreate = (): archiver.Archiver => new archiver.ZipArchive();

const EVIDENCE_BUCKET = "voiceguard-evidence";

export interface BuildInput {
  analysisId: string;
  row: any;
  incidentInfo: IncidentInfo | null;
  attachments: EvidenceAttachment[];
  custodyEvents: ChainOfCustodyEvent[];
  custodyActor: string;
}

interface BuiltFile {
  relPath: string; // path inside the ZIP
  absPath: string; // path on disk (temp)
  sha256: string;
  sizeBytes: number;
}

/** Strip anything that could break a ZIP path or the filesystem. */
function safeName(name: string): string {
  const base = path.basename(name.replace(/[\\/]/g, "/"));
  return base.replace(/[^\w.\- ]/g, "_") || "file";
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtTs(iso: string): string {
  return new Date(iso).toISOString();
}

async function downloadStorageBytes(storagePath: string): Promise<Buffer | null> {
  try {
    const { data, error } = await storage.from(EVIDENCE_BUCKET).download(storagePath);
    if (error) {
      console.error("[Evidence] Download failed:", error.message);
      return null;
    }
    const buf = Buffer.from(await (data as Blob).arrayBuffer());
    return buf;
  } catch (err) {
    console.error("[Evidence] Download error:", (err as Error).message);
    return null;
  }
}

function detectionResultLabel(result: string | null): string {
  if (result === "spoofed") return "Likely AI-generated";
  if (result === "partially_spoofed") return "Inconclusive (partially spoofed)";
  if (result === "bonafide") return "Likely authentic";
  return "Inconclusive";
}

function buildTimestampedTranscript(
  transcript: string,
  segments: TranscriptSegment[] | null,
): string {
  if (segments && segments.length > 0) {
    const lines = segments.map((s) => {
      const speaker = s.speaker ? ` [${s.speaker}]` : "";
      const ts = `${s.start.toFixed(1)}s – ${s.end.toFixed(1)}s`;
      return `[${ts}]${speaker} ${s.text}`;
    });
    return lines.join("\n");
  }
  return (
    "No timestamped transcript available for this analysis " +
    "(word-level timestamps were not returned by the transcription service).\n\n" +
    transcript
  );
}

function buildFlaggedJson(flagged: FlaggedContent[]): string {
  return JSON.stringify(
    {
      note: "Flagged words/phrases detected by the keyword engine. Confidence is unavailable (the engine has no confidence measure) and is therefore null. Timestamps are approximate, derived from transcript segments when present.",
      count: flagged.length,
      items: flagged,
    },
    null,
    2,
  );
}

function buildDetectionJson(data: EvidencePackageData): string {
  return JSON.stringify(
    {
      note: "Automated, probabilistic assessment. Not definitive proof that the audio is fake. Interpret alongside the original evidence and other investigative findings.",
      engine: data.detection.engine,
      model: data.detection.model,
      result: data.detection.result,
      result_label: detectionResultLabel(data.detection.result),
      score_0_100: data.detection.score,
      confidence_0_100: data.detection.confidence,
      prediction_id: data.detection.predictionId,
      analyzed_at: data.analysisTimestamp,
      unavailable: data.detection.unavailable,
      warnings: data.detection.warnings,
      segments: data.detection.segments,
    },
    null,
    2,
  );
}

function buildManifestJson(data: EvidencePackageData): string {
  return JSON.stringify(
    {
      evidence_id: data.evidenceId,
      analysis_id: data.analysisId,
      package_generated_at: data.packageGeneratedAt,
      original_audio: {
        filename: data.originalAudio.filename,
        format: data.originalAudio.ext,
        size_bytes: data.originalAudio.sizeBytes,
        mime_type: data.originalAudio.mimeType,
        duration_seconds: data.originalAudio.durationSeconds,
        sha256: data.originalAudio.sha256,
        stored_at: data.originalAudio.downloadUrl,
      },
      detection: {
        engine: data.detection.engine,
        model: data.detection.model,
        result: data.detection.result,
        score_0_100: data.detection.score,
        confidence_0_100: data.detection.confidence,
        analyzed_at: data.analysisTimestamp,
        unavailable: data.detection.unavailable,
      },
      transcript: {
        available: !data.transcript.unavailable,
        model: data.transcript.model,
        segments: data.transcript.segments ? data.transcript.segments.length : 0,
      },
      flagged_content: {
        count: data.flagged.length,
        keywords: data.flagged.map((f) => f.phrase),
      },
      keyword_score_0_100: data.keywordScore,
      scam_category: data.scamCategory,
      caller_number: data.callerNumber,
      incident_information: data.incidentInfo,
      attachments: data.attachments.map((a) => ({
        filename: a.filename,
        size_bytes: a.size_bytes,
        mime_type: a.mime_type,
        sha256: a.sha256,
        uploaded_at: a.created_at,
      })),
      chain_of_custody: data.chainOfCustody.map((e) => ({
        event_type: e.event_type,
        action: e.action,
        actor: e.actor,
        occurred_at: e.occurred_at,
      })),
      provenance: {
        user_provided: ["incident_information", "attachments", "caller_number"],
        system_generated: [
          "original_audio",
          "detection",
          "transcript",
          "flagged_content",
          "chain_of_custody",
        ],
      },
    },
    null,
    2,
  );
}

async function buildPdf(data: EvidencePackageData): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margins: { top: 48, bottom: 48, left: 48, right: 48 } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const heading = (t: string) => {
    doc.moveDown(0.6);
    doc.font("Helvetica-Bold").fontSize(13).text(t);
  };
  const kv = (k: string, v: string) => {
    doc.font("Helvetica-Bold").fontSize(10).text(k);
    doc.font("Helvetica").fontSize(10).text(v || "Not available");
    doc.moveDown(0.2);
  };

  doc.font("Helvetica-Bold").fontSize(18).text("VoiceGuard — Evidence Package", { align: "center" });
  doc.moveDown(0.3);
  doc.font("Helvetica").fontSize(10).text(`Evidence ID: ${data.evidenceId}`, { align: "center" });
  doc.text(`Generated: ${new Date(data.packageGeneratedAt).toLocaleString()}`, { align: "center" });
  doc.moveDown();

  doc
    .font("Helvetica-Oblique")
    .fontSize(9)
    .fillColor("#8a0000")
    .text(
      "DISCLAIMER: The fake-voice detection result in this package is an automated, probabilistic assessment produced by a machine-learning model. It is NOT definitive proof that the audio is fake or genuine. It should be considered alongside the original audio, the transcript, and other investigative findings, and verified by qualified personnel where required.",
    );
  doc.fillColor("black");
  doc.moveDown();

  heading("Incident summary");
  kv("Incident date/time", data.incidentInfo?.incidentDate
    ? `${data.incidentInfo.incidentDate}${data.incidentInfo.incidentTime ? " " + data.incidentInfo.incidentTime : ""}`
    : "");
  kv("Complaint / category", data.incidentInfo?.complaintCategory ?? "");
  kv("Caller number", data.callerNumber ?? "");
  kv("Description", data.incidentInfo?.description ?? "");
  kv("Suspect information", data.incidentInfo?.suspectInfo ?? "");

  heading("Original audio");
  kv("Filename", data.originalAudio.filename ?? "");
  kv("Format", data.originalAudio.ext ?? "");
  kv("Size", data.originalAudio.sizeBytes != null ? formatBytes(data.originalAudio.sizeBytes) : "");
  kv("Duration", data.originalAudio.durationSeconds != null ? `${data.originalAudio.durationSeconds}s` : "");
  kv("SHA-256", data.originalAudio.sha256 ?? "");

  heading("Fake voice detection (automated assessment)");
  kv("Result", data.detection.result_label);
  kv("Score (0–100, higher = more likely AI-generated)", data.detection.score != null ? `${data.detection.score}` : "");
  kv("Confidence (0–100)", data.detection.confidence != null ? `${data.detection.confidence}%` : "");
  kv("Detection model", data.detection.model ?? "");
  kv("Detection engine", data.detection.engine);
  kv("Analysis timestamp", data.analysisTimestamp);

  heading("Transcript");
  if (data.transcript.unavailable) {
    kv("Transcript", "No transcript was generated for this analysis.");
  } else {
    doc.font("Helvetica").fontSize(9).text(data.transcript.text);
    doc.moveDown(0.4);
  }
  kv("Transcription model", data.transcript.model ?? "");
  kv("Timestamped transcript", data.transcript.segments ? `Yes (${data.transcript.segments.length} segments)` : "Not available");

  heading("Flagged words / phrases");
  if (data.flagged.length === 0) {
    kv("Flagged content", "None");
  } else {
    data.flagged.forEach((f) => {
      doc.font("Helvetica-Bold").fontSize(10).text(`• ${f.phrase}`);
      doc.font("Helvetica").fontSize(9).text(
        `Category: ${f.category}${f.timestamp != null ? ` | approx. ${f.timestamp.toFixed(1)}s` : ""}`,
      );
      if (f.context) doc.font("Helvetica-Oblique").fontSize(8).fillColor("#444").text(`Context: “…${f.context}…”`);
      doc.fillColor("black");
      doc.moveDown(0.2);
    });
  }

  heading("Supporting evidence (attachments)");
  if (data.attachments.length === 0) {
    kv("Attachments", "None");
  } else {
    data.attachments.forEach((a) => {
      doc.font("Helvetica-Bold").fontSize(10).text(`• ${a.filename}`);
      doc.font("Helvetica").fontSize(9).text(`Size: ${formatBytes(a.size_bytes)} | SHA-256: ${a.sha256}`);
      doc.moveDown(0.2);
    });
  }

  heading("Chain of custody");
  data.chainOfCustody.forEach((e) => {
    doc.font("Helvetica").fontSize(9).text(
      `${new Date(e.occurred_at).toLocaleString()} — ${e.action} (${e.actor})`,
    );
    doc.moveDown(0.15);
  });

  doc.end();
  return done;
}

/**
 * Build the complete evidence package ZIP in a temp directory.
 * Returns paths + integrity data. The caller streams the ZIP to the client.
 */
export async function buildEvidencePackage(input: BuildInput): Promise<{
  zipPath: string;
  evidenceId: string;
  zipSha256: string;
  zipSizeBytes: number;
  fileCount: number;
  packageGeneratedAt: string;
  originalSha256: string | null;
  attachmentHashes: { filename: string; sha256: string }[];
}> {
  const { analysisId, row, incidentInfo, attachments, custodyEvents, custodyActor } = input;

  const packageGeneratedAt = new Date().toISOString();
  const evidenceId = `EV-${analysisId.slice(0, 8).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;

  const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "vg-evidence-"));
  const zipAbsPath = path.join(tmpRoot, `EVIDENCE-${analysisId.slice(0, 8).toUpperCase()}.zip`);
  const files: BuiltFile[] = [];

  const ext = (row.original_metadata?.extension as string) || path.extname(row.original_filename || "").replace(".", "") || "wav";
  const origPath = row.audio_url ? decodeStoragePath(row.audio_url) : null;

  try {
    // ---- 1. ORIGINAL audio (byte-for-byte, never modified) ----
    let originalSha256: string | null = null;
    if (origPath) {
      const buf = await downloadStorageBytes(origPath);
      if (buf) {
        originalSha256 = sha256Hex(buf);
        const dir = path.join(tmpRoot, "ORIGINAL");
        await fs.promises.mkdir(dir, { recursive: true });
        const abs = path.join(dir, `original_audio.${safeName(ext)}`);
        await fs.promises.writeFile(abs, buf);
        files.push({ relPath: `ORIGINAL/original_audio.${safeName(ext)}`, absPath: abs, sha256: originalSha256, sizeBytes: buf.length });
      }
    }
    if (!originalSha256) {
      throw new Error("Original audio is not available for this analysis — it cannot be included in an evidence package.");
    }

    // ---- 2. ATTACHMENTS (user-provided, byte-for-byte) ----
    for (const att of attachments) {
      const buf = await downloadStorageBytes(att.storage_path);
      if (!buf) {
        console.warn(`[Evidence] Attachment ${att.filename} could not be downloaded — skipped`);
        continue;
      }
      const dir = path.join(tmpRoot, "ATTACHMENTS");
      await fs.promises.mkdir(dir, { recursive: true });
      const abs = path.join(dir, safeName(att.filename));
      await fs.promises.writeFile(abs, buf);
      files.push({ relPath: `ATTACHMENTS/${safeName(att.filename)}`, absPath: abs, sha256: att.sha256, sizeBytes: buf.length });
    }

    // ---- 3. DERIVED JSON/text files ----
    const segments: TranscriptSegment[] | null = Array.isArray(row.transcript_segments) ? row.transcript_segments : null;

    // Flagged matches: prefer stored structured matches (flagged_matches); fall
    // back to re-running the keyword engine over the stored transcript so old
    // rows still get context/timestamps (or plain keyword strings as a last
    // resort when no transcript was saved).
    const storedMatches = Array.isArray(row.flagged_matches) ? row.flagged_matches : null;
    let flagged: FlaggedContent[];
    if (storedMatches) {
      flagged = storedMatches;
    } else if (row.transcript) {
      const rerun = await runKeywordEngine(String(row.transcript), segments);
      flagged = rerun.matches;
    } else {
      flagged = (Array.isArray(row.detected_keywords) ? row.detected_keywords : []).map((kw: string) => ({
        phrase: String(kw),
        category: "detected",
        startIndex: null,
        context: null,
        timestamp: null,
        confidence: null,
      }));
    }

    const data: EvidencePackageData = {
      analysisId,
      evidenceId,
      analysisTimestamp: row.created_at ? fmtTs(row.created_at) : packageGeneratedAt,
      originalAudio: {
        filename: row.original_filename ?? null,
        ext,
        sizeBytes: row.original_metadata?.size_bytes ?? null,
        mimeType: row.original_metadata?.mime_type ?? null,
        durationSeconds: row.original_metadata?.duration_seconds ?? null,
        sha256: row.original_sha256 ?? originalSha256,
        downloadUrl: row.audio_url ?? null,
      },
      detection: {
        engine: "VoiceGuard Engine (Aurigin)",
        model: row.aurigin_model ?? null,
        result: row.aurigin_verdict ?? null,
        result_label: detectionResultLabel(row.aurigin_verdict ?? null),
        score: row.aurigin_score ?? null,
        confidence: row.aurigin_confidence ?? null,
        segments: Array.isArray(row.aurigin_segments) ? row.aurigin_segments : [],
        unavailable: !row.aurigin_verdict,
        warnings: [],
        predictionId: null,
      },
      transcript: {
        text: row.transcript ?? "",
        segments,
        model: row.transcript_model ?? null,
        unavailable: !row.transcript,
      },
      flagged,
      keywordScore: row.keyword_score ?? null,
      scamCategory: row.scam_category ?? null,
      callerNumber: row.caller_number ?? null,
      attachments,
      chainOfCustody: custodyEvents,
      incidentInfo,
      packageGeneratedAt,
    };

    const jsonFiles: Array<{ rel: string; content: string }> = [
      { rel: "manifest.json", content: buildManifestJson(data) },
      { rel: "DETECTION/detection_results.json", content: buildDetectionJson(data) },
      { rel: "TRANSCRIPT/transcript.txt", content: data.transcript.text || "No transcript available." },
      { rel: "TRANSCRIPT/transcript_timestamped.txt", content: buildTimestampedTranscript(data.transcript.text, segments) },
      { rel: "FLAGGED_CONTENT/flagged_content.json", content: buildFlaggedJson(flagged) },
      { rel: "CHAIN_OF_CUSTODY/chain_of_custody.json", content: JSON.stringify(custodyEvents, null, 2) },
    ];
    for (const f of jsonFiles) {
      const dir = path.join(tmpRoot, path.dirname(f.rel));
      await fs.promises.mkdir(dir, { recursive: true });
      const abs = path.join(tmpRoot, f.rel);
      await fs.promises.writeFile(abs, f.content, "utf8");
      const buf = Buffer.from(f.content, "utf8");
      files.push({ relPath: f.rel, absPath: abs, sha256: sha256Hex(buf), sizeBytes: buf.length });
    }

    // ---- 4. PDF report ----
    const pdfBuf = await buildPdf(data);
    const pdfDir = path.join(tmpRoot);
    const pdfAbs = path.join(pdfDir, "CASE_SUMMARY.pdf");
    await fs.promises.writeFile(pdfAbs, pdfBuf);
    files.push({ relPath: "CASE_SUMMARY.pdf", absPath: pdfAbs, sha256: sha256Hex(pdfBuf), sizeBytes: pdfBuf.length });

    // ---- 5. SHA256SUMS.txt ----
    const sums = files
      .map((f) => `${f.sha256}  ${f.relPath}`)
      .sort()
      .join("\n") + "\n";
    const sumsAbs = path.join(tmpRoot, "INTEGRITY", "SHA256SUMS.txt");
    await fs.promises.mkdir(path.dirname(sumsAbs), { recursive: true });
    await fs.promises.writeFile(sumsAbs, sums, "utf8");
    files.push({ relPath: "INTEGRITY/SHA256SUMS.txt", absPath: sumsAbs, sha256: sha256Hex(Buffer.from(sums)), sizeBytes: Buffer.byteLength(sums) });

    // ---- 6. ZIP everything ----
    const zipSha256 = sha256HexStream();
    const archive = archiverCreate();
    const output = fs.createWriteStream(zipAbsPath);
    archive.on("data", (chunk) => zipHashUpdate(zipSha256, chunk));
    archive.pipe(output);
    for (const f of files) {
      archive.file(f.absPath, { name: f.relPath });
    }
    archive.finalize();
    await new Promise<void>((resolve, reject) => {
      output.on("close", () => resolve());
      output.on("error", reject);
      archive.on("error", reject);
    });
    const zipSha256Hex = zipSha256.digest("hex");
    const zipSizeBytes = fs.statSync(zipAbsPath).size;

    // ---- 7. Persist package record + custody event ----
    await appendPackageRecord({
      analysisId,
      evidenceId,
      zipSha256: zipSha256Hex,
      zipSizeBytes,
      incidentInfo,
      custodyActor,
    });

    return {
      zipPath: zipAbsPath,
      evidenceId,
      zipSha256: zipSha256Hex,
      zipSizeBytes,
      fileCount: files.length,
      packageGeneratedAt,
      originalSha256,
      attachmentHashes: attachments.map((a) => ({ filename: a.filename, sha256: a.sha256 })),
    };
  } catch (err) {
    await fs.promises.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

function zipHashUpdate(hash: crypto.Hash, chunk: Buffer) {
  hash.update(chunk);
}

async function appendPackageRecord(input: {
  analysisId: string;
  evidenceId: string;
  zipSha256: string;
  zipSizeBytes: number;
  incidentInfo: IncidentInfo | null;
  custodyActor: string;
}) {
  try {
    const { db } = await import("../db");
    await db.from("evidence_packages").insert({
      analysis_id: input.analysisId,
      evidence_id: input.evidenceId,
      zip_sha256: input.zipSha256,
      zip_size_bytes: input.zipSizeBytes,
      incident_info: input.incidentInfo ?? null,
    });
  } catch (err) {
    console.warn("[Evidence] Could not persist package record:", (err as Error).message);
  }
  try {
    const { appendCustodyEvent, EventTypes } = await import("./custody");
    await appendCustodyEvent({
      analysisId: input.analysisId,
      eventType: EventTypes.packageGenerated,
      action: "Evidence package ZIP generated",
      actor: input.custodyActor,
      details: {
        evidence_id: input.evidenceId,
        zip_sha256: input.zipSha256,
        zip_size_bytes: input.zipSizeBytes,
      },
    });
  } catch (err) {
    console.warn("[Evidence] Could not persist package custody event:", (err as Error).message);
  }
}

/** Recover the storage object path from a public URL. */
export function decodeStoragePath(publicUrl: string): string | null {
  try {
    const marker = "/storage/v1/object/public/";
    const idx = publicUrl.indexOf(marker);
    if (idx === -1) return null;
    const after = publicUrl.slice(idx + marker.length);
    const slash = after.indexOf("/");
    if (slash === -1) return null;
    return after.slice(slash + 1);
  } catch {
    return null;
  }
}