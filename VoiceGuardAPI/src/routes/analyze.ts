import { Router, Request, Response } from "express";
import multer from "multer";
import { v4 as uuidv4 } from "uuid";
import { db, storage } from "../db";
import { optionalAuth } from "../middleware/auth";
import { analyzeRateLimiter } from "../middleware/rateLimiter";
import { getAuriginScore } from "../services/auriginService";
import { transcribeAudio } from "../services/assemblyAIService";
import { analyzeIntent, analyzeScamProgression } from "../services/geminiService";
import { runKeywordEngine } from "../utils/keywordEngine";
import { calculateRiskLevel } from "../utils/riskCalculator";
import { sendEmergencyAlert } from "../services/emailService";
import { lookupScamNumber } from "../utils/callerReputation";
import {
  categorizeScam,
  recommendedActions,
  computeDetailedScore,
  IntentAnalysis,
} from "../utils/scamAnalysis";
import { draftComplaintFor } from "../utils/complaint";
import { AnalysisResult, ChunkResult, ScamProgression, TranscriptSegment } from "../types";
import { appendCustodyEvent, sha256Hex, Actors, EventTypes } from "../utils/custody";

const router = Router();

// Multer config: memory storage only, 5MB limit (Aurigin max upload)
const AURIGIN_MAX_BYTES = 5 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: AURIGIN_MAX_BYTES },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      "audio/mpeg",
      "audio/mp3",
      "audio/wav",
      "audio/mp4",
      "video/mp4",
      "audio/ogg",
      "audio/x-m4a",
      "audio/webm",
      "application/octet-stream",
    ];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Invalid file type (${file.mimetype}). Supported: MP3, WAV, M4A, OGG`));
    }
  },
});

// Multer config for live-session uploads — full call recordings (up to ~10
// minutes of 16-bit mono WAV). No Aurigin re-scoring happens here, so the
// 5MB Aurigin cap does not apply.
const SESSION_MAX_BYTES = 64 * 1024 * 1024;
const sessionUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: SESSION_MAX_BYTES },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      "audio/mpeg",
      "audio/mp3",
      "audio/wav",
      "audio/mp4",
      "video/mp4",
      "audio/ogg",
      "audio/x-m4a",
      "audio/webm",
      "application/octet-stream",
    ];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Invalid file type (${file.mimetype}). Supported: MP3, WAV, M4A, OGG`));
    }
  },
});

/** Read sampleRate/channels/duration from a WAV header (16-bit PCM assumed) */
function wavInfo(audioBuffer: Buffer): { sampleRate: number; channels: number; duration: number } {
  try {
    if (audioBuffer.length < 44 || audioBuffer.toString("latin1", 0, 4) !== "RIFF") {
      return { sampleRate: 44100, channels: 1, duration: 0 };
    }
    const sampleRate = audioBuffer.readUInt32LE(24);
    const channels = audioBuffer.readUInt16LE(22);
    const dataBytes = audioBuffer.readUInt32LE(40) || audioBuffer.length - 44;
    const bytesPerSec = sampleRate * channels * 2;
    return { sampleRate, channels, duration: bytesPerSec > 0 ? dataBytes / bytesPerSec : 0 };
  } catch {
    return { sampleRate: 44100, channels: 1, duration: 0 };
  }
}

// Columns that may not exist yet in older DB schemas (added over time).
// On PGRST204 we retry the insert without them, preserving the existing
// graceful-degradation behaviour.
const OPTIONAL_COLUMNS = [
  "aurigin_verdict",
  "aurigin_segments",
  "combined_score",
  "scam_category",
  "signal_breakdown",
  "intent_flags",
  "scam_progression",
  "caller_number",
  "audio_url",
  "complaint_text",
  "original_filename",
  "original_sha256",
  "original_metadata",
  "aurigin_confidence",
  "aurigin_model",
  "transcript_segments",
  "transcript_model",
  "transcript_language",
];

function withoutOptionalColumns(insert: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...insert };
  for (const col of OPTIONAL_COLUMNS) delete copy[col];
  return copy;
}

const EVIDENCE_BUCKET = "voiceguard-evidence";

/**
 * Persist the raw recording to Supabase Storage so it can be attached to the
 * evidence package (§6.2/§6.4). Graceful — analysis never fails because
 * storage is unavailable.
 */
async function persistRecording(
  analysisId: string,
  audioBuffer: Buffer,
  mimeType: string,
  originalName: string,
): Promise<string | null> {
  try {
    const { error: bucketError } = await storage.createBucket(EVIDENCE_BUCKET, { public: true });
    if (bucketError && !/already exists/i.test(bucketError.message)) {
      console.warn("[Analyze] Could not create evidence bucket:", bucketError.message);
    }

    const ext = (originalName.split(".").pop() || "wav").toLowerCase();
    const path = `analyses/${analysisId}/recording.${ext}`;

    const { error: uploadError } = await storage
      .from(EVIDENCE_BUCKET)
      .upload(path, audioBuffer, { contentType: mimeType || "audio/wav", upsert: false });
    if (uploadError) {
      console.error("[Analyze] Evidence upload skipped:", JSON.stringify(uploadError));
      return null;
    }

    const { data: urlData } = storage.from(EVIDENCE_BUCKET).getPublicUrl(path);
    return urlData?.publicUrl ?? null;
  } catch (err) {
    console.error("[Analyze] Evidence persistence failed:", (err as Error).message);
    return null;
  }
}

/**
 * POST /api/analyze
 * Full audio analysis endpoint.
 */
router.post(
  "/",
  analyzeRateLimiter,
  optionalAuth,
  upload.single("audio"),
  async (req: Request, res: Response): Promise<void> => {
    try {
      if (!req.file) {
        res.status(400).json({ message: "No audio file provided" });
        return;
      }

      const audioBuffer = req.file.buffer;
      const mimeType = req.file.mimetype;
      const originalName = req.file.originalname;
      const callerNumber = ((req.body.callerNumber as string) || "").replace(/\D/g, "");

      if (audioBuffer.length > AURIGIN_MAX_BYTES) {
        res.status(413).json({
          message:
            "Audio file exceeds the 5 MB limit (Aurigin API max). Please use a shorter recording or compress it.",
        });
        return;
      }

      // 0. Hash the original audio immediately on upload (evidence integrity).
      //    The uploaded bytes are never modified; this digest is stored with
      //    the analysis so the evidence package can verify the original file.
      const originalSha256 = sha256Hex(audioBuffer);

      // 1. Run Aurigin and AssemblyAI in parallel
      console.log(
        "[Analyze] Starting external API calls for file:",
        originalName,
        "Size:",
        audioBuffer.length,
      );
      const [auriginData, assemblyData] = await Promise.all([
        getAuriginScore(audioBuffer, mimeType, originalName).catch((err) => {
          console.error("[Analyze] Uncaught Aurigin Error:", err);
          return {
            score: 50,
            verdict: "unknown",
            confidence: 0,
            segments: [],
            model: "unknown",
            audioDuration: 0,
            processingTime: 0,
            warnings: [],
            predictionId: "unknown",
            unavailable: true,
          };
        }),
        transcribeAudio(audioBuffer).catch((err) => {
          console.error("[Analyze] Uncaught AssemblyAI Error:", err);
          return {
            transcript: "",
            segments: null,
            model: "unknown",
            unavailable: true,
            language: undefined,
          };
        }),
      ]);
      console.log(
        `[Analyze] Done. Aurigin score=${auriginData.score}% verdict=${(auriginData as any).verdict} | Assembly=${assemblyData.transcript ? "Got Transcript" : "No Transcript"}`,
      );

      // 2. Run Keyword Engine on transcript (with timestamps when available)
      const transcriptSegments: TranscriptSegment[] | null = assemblyData.segments ?? null;
      const {
        detectedKeywords,
        keywordScore,
        matches: keywordMatches,
      } = runKeywordEngine(assemblyData.transcript, transcriptSegments);

      // 3. Multi-signal scoring (§4.5 / §10): voice + keywords + intent + reputation + pattern
      //    Gemini handles intent flagging AND scam-progression stage analysis (§4.10).
      let intent: IntentAnalysis | null = null;
      let progression: ScamProgression | null = null;
      try {
        [intent, progression] = await Promise.all([
          analyzeIntent(assemblyData.transcript),
          analyzeScamProgression(assemblyData.transcript, detectedKeywords),
        ]);
      } catch (err) {
        console.error("[Analyze] Gemini analysis skipped:", (err as Error).message);
      }

      const reputation = callerNumber.length >= 10 ? lookupScamNumber(callerNumber) : null;

      const detailed = computeDetailedScore({
        auriginScore: auriginData.score,
        detectedKeywords,
        intentScore: intent?.score ?? 0,
        reputationReports: reputation?.reports ?? 0,
        callerNumber,
        transcript: assemblyData.transcript,
      });

      // 4. Final Risk Assessment — existing 3-level logic unchanged (backward compatible)
      const riskLevel = calculateRiskLevel(auriginData.score, keywordScore);
      const slug = uuidv4();

      // 5. Report contents (§4.13): scam category + recommended actions
      const scamCategory = categorizeScam(detectedKeywords, assemblyData.transcript);
      const recommended = recommendedActions(riskLevel, scamCategory);

      const result: AnalysisResult = {
        riskLevel,
        auriginScore: auriginData.score,
        auriginVerdict: auriginData.verdict,
        auriginConfidence: auriginData.confidence,
        auriginSegments: auriginData.segments,
        auriginModel: auriginData.model,
        audioDuration: auriginData.audioDuration,
        processingTime: auriginData.processingTime,
        auriginWarnings: auriginData.warnings,
        auriginPredictionId: auriginData.predictionId,
        keywordScore,
        detectedKeywords,
        transcript: assemblyData.transcript,
        sharedReportSlug: slug,
        auriginUnavailable: auriginData.unavailable,
        transcriptUnavailable: assemblyData.unavailable,
        // Multi-signal results
        combinedScore: detailed.combinedScore,
        riskBand: detailed.band,
        signalBreakdown: detailed.signals,
        scamCategory,
        recommendedActions: recommended,
        intentAnalysis: intent
          ? {
              score: intent.score,
              flags: intent.flags,
              summary: intent.summary,
              unavailable: intent.unavailable,
            }
          : { score: 0, flags: [], summary: "Intent analysis unavailable.", unavailable: true },
        callerReputation: reputation
          ? {
              reported: reputation.reported,
              reports: reputation.reports,
              scamType: reputation.type,
            }
          : undefined,
        // Scam progression timeline (§4.10)
        scamProgression: progression
          ? {
              stages: progression.stages,
              pattern: progression.pattern,
              escalation: progression.escalation,
              unavailable: progression.unavailable,
            }
          : {
              stages: [],
              pattern: "Unknown",
              escalation: "Scam progression analysis unavailable.",
              unavailable: true,
            },
        callerNumber: callerNumber || undefined,
        // Evidence package fields (§6/§7): integrity + provenance
        detectedKeywordMatches: keywordMatches,
        originalSha256,
      };

      // 6. Save to Database (Always save so the result page can fetch it)
      const auriginVerdict = (auriginData as any).verdict ?? "unknown";
      const auriginSegments = (auriginData as any).segments ?? [];
      const ext = (originalName.split(".").pop() || "wav").toLowerCase();
      const insertData: Record<string, unknown> = {
        risk_level: riskLevel,
        aurigin_score: auriginData.score,
        aurigin_verdict: auriginVerdict,
        aurigin_segments: auriginSegments,
        keyword_score: keywordScore,
        detected_keywords: detectedKeywords,
        transcript: assemblyData.transcript,
        shared_report_slug: slug,
        caller_number: callerNumber || null,
        // Multi-signal results (optional columns — stripped on PGRST204)
        combined_score: detailed.combinedScore,
        scam_category: scamCategory,
        signal_breakdown: detailed.signals,
        intent_flags: intent?.flags ?? [],
        scam_progression: progression ?? null,
        // Evidence package provenance (§6/§7)
        original_filename: originalName,
        original_sha256: originalSha256,
        original_metadata: {
          size_bytes: audioBuffer.length,
          mime_type: mimeType,
          extension: ext,
          duration_seconds: auriginData.audioDuration > 0 ? auriginData.audioDuration : null,
        },
        aurigin_confidence: auriginData.confidence,
        aurigin_model: auriginData.model,
        transcript_segments: transcriptSegments,
        transcript_model: assemblyData.model,
        transcript_language: assemblyData.language ?? null,
      };

      // Attach to user profile if they are logged in via Supabase
      if (req.user) {
        insertData.user_id = req.user.id;
      }

      const { data: analysis, error: aError } = await db
        .from("analyses")
        .insert(insertData)
        .select()
        .single();

      let savedAnalysisId: string | null = null;

      // Fallback: if the DB schema predates optional columns (PGRST204),
      // retry the insert with only the base columns so reports still get saved.
      if (aError && aError.code === "PGRST204") {
        console.warn("[Analyze] Schema missing optional columns — retrying insert without them");
        const fallbackInsert = withoutOptionalColumns(insertData);
        const retry = await db.from("analyses").insert(fallbackInsert).select().single();
        if (!retry.error && retry.data) {
          savedAnalysisId = retry.data.id;
          await db.from("shared_reports").insert({
            analysis_id: retry.data.id,
            slug: slug,
          });
        } else {
          console.error("[Analyze] Failed to save report to DB (fallback):", retry.error);
        }
      } else if (aError && aError.code === "23503" && req.user) {
        // FK violation — user profile row is missing. Retry without user_id so the
        // report still saves. Keep every other column (incl. audio_url) intact.
        console.warn("[Analyze] User profile missing (23503) — retrying insert without user_id");
        const orphanInsert = { ...insertData };
        delete orphanInsert.user_id;
        const retry = await db.from("analyses").insert(orphanInsert).select().single();
        if (!retry.error && retry.data) {
          savedAnalysisId = retry.data.id;
          await db.from("shared_reports").insert({
            analysis_id: retry.data.id,
            slug: slug,
          });
        } else {
          console.error("[Analyze] Failed to save report to DB (23503 retry):", retry.error);
        }
      } else if (!aError && analysis) {
        savedAnalysisId = analysis.id;
        await db.from("shared_reports").insert({
          analysis_id: analysis.id,
          slug: slug,
        });

        // 7. Emergency Notification — any flagged call (Suspicious or Dangerous)
        // alerts the emergency contact immediately (fire-and-forget so it never
        // delays the response). Email goes out even if the analysis was saved
        // via the orphan retry, as long as the user is logged in.
        if (req.user && riskLevel !== "Safe") {
          const { data: profile } = await db
            .from("profiles")
            .select("full_name, emergency_contact_email")
            .eq("id", req.user.id)
            .single();
          if (profile?.emergency_contact_email) {
            sendEmergencyAlert({
              userName: profile.full_name || "a VoiceGuard user",
              emergencyEmail: profile.emergency_contact_email,
              riskLevel,
              detectedKeywords,
              reportUrl: `${process.env.FRONTEND_URL || "http://localhost:8080"}/result/${slug}`,
            }).catch(() => {});
          }
        }
      } else {
        console.error("[Analyze] Failed to save report to DB:", aError);
      }

      // 8. Persist the recording for the evidence package (§6.2/§6.4)
      if (savedAnalysisId) {
        const audioUrl = await persistRecording(
          savedAnalysisId,
          audioBuffer,
          mimeType,
          originalName,
        );
        if (audioUrl) {
          result.audioUrl = audioUrl;
          result.audioRetained = true;
          await db.from("analyses").update({ audio_url: audioUrl }).eq("id", savedAnalysisId);
        } else {
          result.audioRetained = false;
          result.audioRetentionError = "Recording upload to storage failed — see server logs.";
        }
      } else {
        result.audioRetained = false;
        result.audioRetentionError =
          "Analysis could not be saved to the database, so the recording was not retained.";
      }

      // 8b. Chain of custody — record the evidence lifecycle (§7)
      if (savedAnalysisId) {
        const custodyActor = req.user ? `user:${req.user.id}` : Actors.analyzeFlow;
        await appendCustodyEvent({
          analysisId: savedAnalysisId,
          eventType: EventTypes.audioUploaded,
          action: "Original audio uploaded",
          actor: custodyActor,
          details: { filename: originalName, sizeBytes: audioBuffer.length, mimeType },
        });
        await appendCustodyEvent({
          analysisId: savedAnalysisId,
          eventType: EventTypes.hashGenerated,
          action: "SHA-256 hash generated from original audio",
          actor: Actors.analyzeFlow,
          details: { sha256: originalSha256 },
        });
        await appendCustodyEvent({
          analysisId: savedAnalysisId,
          eventType: EventTypes.analysisPerformed,
          action: "Fake-voice detection performed",
          actor: Actors.analyzeFlow,
          details: { verdict: auriginVerdict, score: auriginData.score, model: auriginData.model },
        });
        await appendCustodyEvent({
          analysisId: savedAnalysisId,
          eventType: EventTypes.transcriptGenerated,
          action: "Transcript generated",
          actor: Actors.analyzeFlow,
          details: { model: assemblyData.model, segments: transcriptSegments?.length ?? 0 },
        });
      }

      res.json(result);

      // 9. Auto-draft the cybercrime complaint (fire-and-forget, §6.6) — saved to
      //    the row so the report page has it ready without a second API call.
      if (savedAnalysisId && (riskLevel !== "Safe" || (detailed.combinedScore ?? 0) > 20)) {
        const { data: profile } = req.user
          ? await db
              .from("profiles")
              .select("full_name, address, contact_number")
              .eq("id", req.user.id)
              .single()
          : { data: null };
        draftComplaintFor(
          {
            scam_category: scamCategory,
            caller_number: callerNumber || null,
            created_at: new Date().toISOString(),
            transcript: assemblyData.transcript,
          },
          progression,
          undefined,
          {
            name: profile?.full_name ?? null,
            address: profile?.address ?? null,
            contactNumber: profile?.contact_number ?? null,
          },
        )
          .then((text) =>
            db.from("analyses").update({ complaint_text: text }).eq("id", savedAnalysisId),
          )
          .catch((err) =>
            console.warn("[Analyze] Complaint draft failed:", (err as Error).message),
          );
      }
    } catch (err) {
      console.error("[Analyze] Error:", err);
      res.status(500).json({ message: (err as Error).message });
    }
  },
);

/**
 * Speech-energy gate for live chunks.
 * Aurigin credits are precious — never spend one on silence or background
 * noise. WAV chunks from the Live Guard are 16-bit PCM; anything with
 * negligible RMS gets rejected here before the API call. Non-WAV files are
 * not gated (we can't parse their samples reliably).
 */
function hasSpeech(audioBuffer: Buffer): boolean {
  if (audioBuffer.length < 44 || audioBuffer.toString("latin1", 0, 4) !== "RIFF") {
    return true; // unknown container — don't gate, let Aurigin decide
  }
  let sumSquares = 0;
  let n = 0;
  for (let i = 44; i + 1 < audioBuffer.length; i += 2) {
    const sample = audioBuffer.readInt16LE(i) / 32768;
    sumSquares += sample * sample;
    n++;
  }
  if (n === 0) return false;
  const rms = Math.sqrt(sumSquares / n);
  // Quiet-room noise sits around RMS 0.001–0.003; speech is 0.02+.
  return rms >= 0.004;
}

/**
 * POST /api/analyze/chunk
 * For live call analysis (10s chunks).
 * Live chunks prioritize speed — Aurigin deepfake score only.
 * AssemblyAI is intentionally skipped: its polling is too slow for live
 * analysis and scam-keyword detection is unrelated to "is this voice AI?".
 * aiProbability: 0 = human, 100 = full AI. It is the raw, unmodified
 * deepfake probability from Aurigin — no smoothing, no jitter.
 */
router.post(
  "/chunk",
  analyzeRateLimiter,
  upload.single("audio"),
  async (req: Request, res: Response): Promise<void> => {
    try {
      if (!req.file) {
        res.status(400).json({ message: "No audio chunk provided" });
        return;
      }

      const audioBuffer = req.file.buffer;
      const chunkIndex = parseInt(req.body.chunkIndex || "0");

      // Reject silent chunks before spending an Aurigin credit.
      if (!hasSpeech(audioBuffer)) {
        const silentResult: ChunkResult = {
          riskLevel: "Safe",
          auriginScore: 0,
          aiProbability: 0,
          auriginUnavailable: false,
          noSpeech: true,
          auriginError: "No speech detected in this chunk — mic may be muted or too quiet.",
          keywordScore: 0,
          detectedKeywords: [],
          chunkIndex,
        };
        res.json(silentResult);
        return;
      }

      const auriginData = await getAuriginScore(
        audioBuffer,
        req.file.mimetype,
        req.file.originalname,
      );

      // Engine down (no credits / API error) — report it honestly, never a fake 50%.
      if (auriginData.unavailable) {
        const unavailableResult: ChunkResult = {
          riskLevel: "Safe",
          auriginScore: 0,
          aiProbability: 0,
          auriginVerdict: auriginData.verdict,
          auriginConfidence: 0,
          auriginUnavailable: true,
          auriginError: auriginData.error,
          keywordScore: 0,
          detectedKeywords: [],
          chunkIndex,
        };
        res.json(unavailableResult);
        return;
      }

      const aiProbability = Math.max(
        0,
        Math.min(100, auriginData.probability ?? auriginData.score),
      );
      const riskLevel = calculateRiskLevel(aiProbability, 0);

      const chunkResult: ChunkResult = {
        riskLevel,
        auriginScore: aiProbability,
        aiProbability,
        auriginVerdict: auriginData.verdict,
        auriginConfidence: auriginData.confidence,
        auriginUnavailable: false,
        keywordScore: 0,
        detectedKeywords: [],
        chunkIndex,
      };

      res.json(chunkResult);
    } catch (err) {
      res.status(500).json({ message: (err as Error).message });
    }
  },
);

/**
 * POST /api/analyze/session
 * Full report for a completed Live Guard session. Chunks were already scored
 * live by /chunk (deepfake only — Aurigin credits spent there). This builds
 * the complete report: persists the recording for the evidence package,
 * transcribes it (AssemblyAI), runs keyword/intent/progression analysis
 * (Gemini), saves the analysis and auto-drafts the complaint (§4.13/§6).
 */
router.post(
  "/session",
  analyzeRateLimiter,
  optionalAuth,
  sessionUpload.single("audio"),
  async (req: Request, res: Response): Promise<void> => {
    try {
      if (!req.file) {
        res.status(400).json({ message: "No session audio provided" });
        return;
      }

      const audioBuffer = req.file.buffer;
      const mimeType = req.file.mimetype;
      const originalName = req.file.originalname;
      const callerNumber = ((req.body.callerNumber as string) || "").replace(/\D/g, "");
      const avgAiProbability = Math.max(0, Math.min(100, Number(req.body.avgAiProbability) || 0));
      const chunksAnalyzed = parseInt(req.body.chunksAnalyzed || "0");

      // 0. Hash the original audio immediately on upload (evidence integrity).
      const originalSha256 = sha256Hex(audioBuffer);

      // 1. Persist the recording FIRST — the evidence package must always have a
      //    downloadable audio link, even if a later step fails.
      const analysisId = uuidv4();
      const audioUrl = await persistRecording(analysisId, audioBuffer, mimeType, originalName);

      // 2. Transcribe (AssemblyAI) — the only external call here; Aurigin was
      //    already scored live per-chunk, so no extra Aurigin credits are spent.
      const assemblyData = await transcribeAudio(audioBuffer);
      const transcript = assemblyData.transcript;
      const transcriptUnavailable = assemblyData.unavailable;
      const transcriptSegments: TranscriptSegment[] | null = assemblyData.segments ?? null;

      // 3. Keyword engine + Gemini analyses in parallel
      const {
        detectedKeywords,
        keywordScore,
        matches: keywordMatches,
      } = runKeywordEngine(transcript, transcriptSegments);
      let intent: IntentAnalysis | null = null;
      let progression: ScamProgression | null = null;
      try {
        [intent, progression] = await Promise.all([
          analyzeIntent(transcript),
          analyzeScamProgression(transcript, detectedKeywords),
        ]);
      } catch (err) {
        console.error("[Analyze/session] Gemini analysis skipped:", (err as Error).message);
      }

      const reputation = callerNumber.length >= 10 ? lookupScamNumber(callerNumber) : null;
      const detailed = computeDetailedScore({
        auriginScore: avgAiProbability,
        detectedKeywords,
        intentScore: intent?.score ?? 0,
        reputationReports: reputation?.reports ?? 0,
        callerNumber,
        transcript,
      });

      const riskLevel = calculateRiskLevel(avgAiProbability, keywordScore);
      const scamCategory = categorizeScam(detectedKeywords, transcript);
      const recommended = recommendedActions(riskLevel, scamCategory);
      const slug = uuidv4();
      const { duration } = wavInfo(audioBuffer);
      const verdict =
        avgAiProbability >= 70
          ? "spoofed"
          : avgAiProbability >= 40
            ? "partially_spoofed"
            : "bonafide";

      const result: AnalysisResult = {
        id: analysisId,
        riskLevel,
        auriginScore: Math.round(avgAiProbability),
        auriginVerdict: verdict,
        auriginConfidence: chunksAnalyzed > 0 ? 100 : 0,
        auriginSegments: [],
        auriginModel: "live-guard-session",
        audioDuration: duration,
        processingTime: 0,
        auriginWarnings: [],
        auriginPredictionId: "live-session",
        keywordScore,
        detectedKeywords,
        transcript,
        sharedReportSlug: slug,
        auriginUnavailable: false,
        transcriptUnavailable,
        combinedScore: detailed.combinedScore,
        riskBand: detailed.band,
        signalBreakdown: detailed.signals,
        scamCategory,
        recommendedActions: recommended,
        intentAnalysis: intent
          ? {
              score: intent.score,
              flags: intent.flags,
              summary: intent.summary,
              unavailable: intent.unavailable,
            }
          : { score: 0, flags: [], summary: "Intent analysis unavailable.", unavailable: true },
        callerReputation: reputation
          ? {
              reported: reputation.reported,
              reports: reputation.reports,
              scamType: reputation.type,
            }
          : undefined,
        scamProgression: progression
          ? {
              stages: progression.stages,
              pattern: progression.pattern,
              escalation: progression.escalation,
              applicableCrimes: progression.applicableCrimes,
              unavailable: progression.unavailable,
            }
          : {
              stages: [],
              pattern: "Unknown",
              escalation: "Scam progression analysis unavailable.",
              unavailable: true,
            },
        callerNumber: callerNumber || undefined,
        audioUrl: audioUrl ?? undefined,
        // Evidence package fields (§6/§7)
        detectedKeywordMatches: keywordMatches,
        originalSha256,
      };

      // 4. Save to Database (same graceful fallbacks as the full analysis)
      const ext = (originalName.split(".").pop() || "wav").toLowerCase();
      const insertData: Record<string, unknown> = {
        risk_level: riskLevel,
        aurigin_score: Math.round(avgAiProbability),
        aurigin_verdict: verdict,
        aurigin_segments: [],
        keyword_score: keywordScore,
        detected_keywords: detectedKeywords,
        transcript,
        shared_report_slug: slug,
        caller_number: callerNumber || null,
        audio_url: audioUrl,
        combined_score: detailed.combinedScore,
        scam_category: scamCategory,
        signal_breakdown: detailed.signals,
        intent_flags: intent?.flags ?? [],
        scam_progression: progression ?? null,
        // Evidence package provenance (§6/§7)
        original_filename: originalName,
        original_sha256: originalSha256,
        original_metadata: {
          size_bytes: audioBuffer.length,
          mime_type: mimeType,
          extension: ext,
          duration_seconds: duration > 0 ? duration : null,
        },
        aurigin_confidence: chunksAnalyzed > 0 ? 100 : 0,
        aurigin_model: "live-guard-session",
        transcript_segments: transcriptSegments,
        transcript_model: assemblyData.model,
        transcript_language: assemblyData.language ?? null,
      };
      if (req.user) insertData.user_id = req.user.id;

      const { data: analysis, error: aError } = await db
        .from("analyses")
        .insert(insertData)
        .select()
        .single();
      let savedAnalysisId: string | null = analysis?.id ?? null;

      if (aError && aError.code === "PGRST204") {
        console.warn(
          "[Analyze/session] Schema missing optional columns — retrying insert without them",
        );
        const fallbackInsert = { ...insertData };
        for (const col of OPTIONAL_COLUMNS) delete fallbackInsert[col];
        const retry = await db.from("analyses").insert(fallbackInsert).select().single();
        if (!retry.error && retry.data) {
          savedAnalysisId = retry.data.id;
          await db.from("shared_reports").insert({ analysis_id: retry.data.id, slug });
        } else {
          console.error("[Analyze/session] Failed to save report to DB (fallback):", retry.error);
        }
      } else if (aError && aError.code === "23503" && req.user) {
        console.warn(
          "[Analyze/session] User profile missing (23503) — retrying insert without user_id",
        );
        const orphanInsert = { ...insertData };
        delete orphanInsert.user_id;
        const retry = await db.from("analyses").insert(orphanInsert).select().single();
        if (!retry.error && retry.data) {
          savedAnalysisId = retry.data.id;
          await db.from("shared_reports").insert({ analysis_id: retry.data.id, slug });
        } else {
          console.error(
            "[Analyze/session] Failed to save report to DB (23503 retry):",
            retry.error,
          );
        }
      } else if (aError) {
        console.error("[Analyze/session] Failed to save report to DB:", aError);
      } else if (analysis) {
        await db.from("shared_reports").insert({ analysis_id: analysis.id, slug });
      }

      if (savedAnalysisId) result.id = savedAnalysisId;

      result.audioRetained = !!audioUrl;
      if (!audioUrl) {
        result.audioRetentionError = "Recording upload to storage failed — see server logs.";
      }

      // 4a. Chain of custody — record the evidence lifecycle (§7)
      if (savedAnalysisId) {
        const custodyActor = req.user ? `user:${req.user.id}` : Actors.sessionFlow;
        await appendCustodyEvent({
          analysisId: savedAnalysisId,
          eventType: EventTypes.audioUploaded,
          action: "Original session audio uploaded",
          actor: custodyActor,
          details: { filename: originalName, sizeBytes: audioBuffer.length, mimeType },
        });
        await appendCustodyEvent({
          analysisId: savedAnalysisId,
          eventType: EventTypes.hashGenerated,
          action: "SHA-256 hash generated from original audio",
          actor: Actors.sessionFlow,
          details: { sha256: originalSha256 },
        });
        await appendCustodyEvent({
          analysisId: savedAnalysisId,
          eventType: EventTypes.analysisPerformed,
          action: "Fake-voice detection performed (live chunks)",
          actor: Actors.sessionFlow,
          details: { verdict, score: Math.round(avgAiProbability), model: "live-guard-session" },
        });
        await appendCustodyEvent({
          analysisId: savedAnalysisId,
          eventType: EventTypes.transcriptGenerated,
          action: "Transcript generated",
          actor: Actors.sessionFlow,
          details: { model: assemblyData.model, segments: transcriptSegments?.length ?? 0 },
        });
      }

      res.json(result);

      // 4b. Emergency Notification — email the emergency contact (like the
      // full upload flow) when a Live Guard session was flagged (Suspicious
      // or Dangerous). Fire-and-forget so the session response isn't delayed.
      if (savedAnalysisId && req.user && riskLevel !== "Safe") {
        const { data: profile } = await db
          .from("profiles")
          .select("full_name, emergency_contact_email")
          .eq("id", req.user.id)
          .single();
        if (profile?.emergency_contact_email) {
          sendEmergencyAlert({
            userName: profile.full_name || "a VoiceGuard user",
            emergencyEmail: profile.emergency_contact_email,
            riskLevel,
            detectedKeywords,
            reportUrl: `${process.env.FRONTEND_URL || "http://localhost:8080"}/result/${slug}`,
          }).catch(() => {});
        }
      }

      // 5. Auto-draft the cybercrime complaint (fire-and-forget, §6.6)
      if (savedAnalysisId && (riskLevel !== "Safe" || detailed.combinedScore > 20)) {
        const { data: profile } = req.user
          ? await db
              .from("profiles")
              .select("full_name, address, contact_number")
              .eq("id", req.user.id)
              .single()
          : { data: null };
        draftComplaintFor(
          {
            scam_category: scamCategory,
            caller_number: callerNumber || null,
            created_at: new Date().toISOString(),
            transcript,
          },
          progression,
          undefined,
          {
            name: profile?.full_name ?? null,
            address: profile?.address ?? null,
            contactNumber: profile?.contact_number ?? null,
          },
        )
          .then((text) =>
            db.from("analyses").update({ complaint_text: text }).eq("id", savedAnalysisId),
          )
          .catch((err) =>
            console.warn("[Analyze/session] Complaint draft failed:", (err as Error).message),
          );
      }
    } catch (err) {
      console.error("[Analyze/session] Error:", err);
      res.status(500).json({ message: (err as Error).message });
    }
  },
);

export default router;
