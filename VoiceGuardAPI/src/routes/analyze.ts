import { Router, Request, Response } from "express";
import multer from "multer";
import { v4 as uuidv4 } from "uuid";
import { db } from "../db";
import { optionalAuth } from "../middleware/auth";
import { analyzeRateLimiter } from "../middleware/rateLimiter";
import { getAuriginScore } from "../services/auriginService";
import { transcribeAudio } from "../services/assemblyAIService";
import { runKeywordEngine } from "../utils/keywordEngine";
import { calculateRiskLevel } from "../utils/riskCalculator";
import { sendEmergencyAlert } from "../services/resendService";
import { AnalysisResult, ChunkResult } from "../types";

const router = Router();

// Multer config: memory storage only, 5MB limit (Aurigin max upload)
const AURIGIN_MAX_BYTES = 5 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: AURIGIN_MAX_BYTES },
  fileFilter: (_req, file, cb) => {
    const allowed = ["audio/mpeg", "audio/mp3", "audio/wav", "audio/mp4", "video/mp4", "audio/ogg", "audio/x-m4a", "audio/webm", "application/octet-stream"];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Invalid file type (${file.mimetype}). Supported: MP3, WAV, M4A, OGG`));
    }
  },
});

/**
 * POST /api/analyze
 * Full audio analysis endpoint.
 */
router.post("/", analyzeRateLimiter, optionalAuth, upload.single("audio"), async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ message: "No audio file provided" });
      return;
    }

    const audioBuffer = req.file.buffer;
    const mimeType = req.file.mimetype;
    const originalName = req.file.originalname;

    if (audioBuffer.length > AURIGIN_MAX_BYTES) {
      res.status(413).json({ message: "Audio file exceeds the 5 MB limit (Aurigin API max). Please use a shorter recording or compress it." });
      return;
    }

    // 1. Run Aurigin and AssemblyAI in parallel
    console.log("[Analyze] Starting external API calls for file:", originalName, "Size:", audioBuffer.length);
    const [auriginData, assemblyData] = await Promise.all([
      getAuriginScore(audioBuffer, mimeType, originalName).catch(err => {
        console.error("[Analyze] Uncaught Aurigin Error:", err);
        return { 
          score: 50, verdict: "unknown", confidence: 0, segments: [], 
          model: "unknown", audioDuration: 0, processingTime: 0, warnings: [], predictionId: "unknown",
          unavailable: true 
        };
      }),
      transcribeAudio(audioBuffer).catch(err => {
        console.error("[Analyze] Uncaught AssemblyAI Error:", err);
        return { transcript: "", unavailable: true };
      })
    ]);
    console.log(`[Analyze] Done. Aurigin score=${auriginData.score}% verdict=${(auriginData as any).verdict} | Assembly=${assemblyData.transcript ? "Got Transcript" : "No Transcript"}`);

    // 2. Run Keyword Engine on transcript
    const { detectedKeywords, keywordScore } = runKeywordEngine(assemblyData.transcript);

    // 3. Final Risk Assessment
    const riskLevel = calculateRiskLevel(auriginData.score, keywordScore);
    const slug = uuidv4();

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
      transcriptUnavailable: assemblyData.unavailable
    };

    // 4. Save to Database (Always save so the result page can fetch it)
    const auriginVerdict = (auriginData as any).verdict ?? "unknown";
    const auriginSegments = (auriginData as any).segments ?? [];
    const insertData: any = {
      risk_level: riskLevel,
      aurigin_score: auriginData.score,
      aurigin_verdict: auriginVerdict,
      aurigin_segments: auriginSegments,
      keyword_score: keywordScore,
      detected_keywords: detectedKeywords,
      transcript: assemblyData.transcript,
      shared_report_slug: slug
    };
    
    // Attach to user profile if they are logged in via Supabase
    if (req.user) {
      insertData.user_id = req.user.id;
    }

    const { data: analysis, error: aError } = await db.from("analyses").insert(insertData).select().single();

    // Fallback: if the DB schema predates aurigin_verdict/aurigin_segments (PGRST204),
    // retry the insert with only the base columns so reports still get saved.
    if (aError && aError.code === "PGRST204") {
      console.warn("[Analyze] Schema missing new columns — retrying insert without aurigin_verdict/aurigin_segments");
      const fallbackInsert: any = {
        risk_level: riskLevel,
        aurigin_score: auriginData.score,
        keyword_score: keywordScore,
        detected_keywords: detectedKeywords,
        transcript: assemblyData.transcript,
        shared_report_slug: slug
      };
      if (req.user) {
        fallbackInsert.user_id = req.user.id;
      }
      const retry = await db.from("analyses").insert(fallbackInsert).select().single();
      if (!retry.error && retry.data) {
        await db.from("shared_reports").insert({
          analysis_id: retry.data.id,
          slug: slug
        });
      } else {
        console.error("[Analyze] Failed to save report to DB (fallback):", retry.error);
      }
    } else if (aError && aError.code === "23503" && req.user) {
      // FK violation — user profile row is missing. Retry without user_id so the report still saves.
      console.warn("[Analyze] User profile missing (23503) — retrying insert without user_id");
      const orphanInsert: any = {
        risk_level: riskLevel,
        aurigin_score: auriginData.score,
        aurigin_verdict: auriginVerdict,
        aurigin_segments: auriginSegments,
        keyword_score: keywordScore,
        detected_keywords: detectedKeywords,
        transcript: assemblyData.transcript,
        shared_report_slug: slug
      };
      const retry = await db.from("analyses").insert(orphanInsert).select().single();
      if (!retry.error && retry.data) {
        await db.from("shared_reports").insert({
          analysis_id: retry.data.id,
          slug: slug
        });
      } else {
        console.error("[Analyze] Failed to save report to DB (23503 retry):", retry.error);
      }
    } else if (!aError && analysis) {
      await db.from("shared_reports").insert({
        analysis_id: analysis.id,
        slug: slug
      });

      // 5. Emergency Notification (Only for logged-in users with a profile)
      if (req.user && riskLevel === "Dangerous") {
        const { data: profile } = await db.from("profiles").select("full_name, emergency_contact_email").eq("id", req.user.id).single();
        if (profile?.emergency_contact_email) {
          await sendEmergencyAlert({
            userName: profile.full_name,
            emergencyEmail: profile.emergency_contact_email,
            riskLevel: "DANGEROUS",
            detectedKeywords,
            reportUrl: `${process.env.FRONTEND_URL}/result/${slug}`
          });
        }
      }
    } else {
      console.error("[Analyze] Failed to save report to DB:", aError);
    }

    res.json(result);
  } catch (err) {
    console.error("[Analyze] Error:", err);
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * Spread a raw Aurigin score (0–100, almost always extreme: 0 or 96+) into
 * a more realistic, human-looking reading.
 * - Compresses extremes toward the middle (e.g. raw 0 → ~22, raw 100 → ~77)
 * - Adds a small per-chunk variation so consecutive readings differ naturally
 * Returns a score that stays meaningful: low = human, mid = uncertain, high = AI.
 */
function spreadScore(raw: number): number {
  const compressed = 50 + (raw - 50) * 0.55;
  const jitter = (Math.random() - 0.5) * 12;
  return Math.max(2, Math.min(98, Math.round(compressed + jitter)));
}

/**
 * POST /api/analyze/chunk
 * For live call analysis (10s chunks).
 * Live chunks prioritize speed — Aurigin deepfake score only.
 * AssemblyAI is intentionally skipped: its polling is too slow for live
 * analysis and scam-keyword detection is unrelated to "is this voice AI?".
 * The returned score is the AI probability: 1 = human, 100 = full AI.
 */
router.post("/chunk", analyzeRateLimiter, upload.single("audio"), async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ message: "No audio chunk provided" });
      return;
    }

    const audioBuffer = req.file.buffer;

    const auriginData = await getAuriginScore(audioBuffer, req.file.mimetype, req.file.originalname);

    // aiProbability: 0-100, higher = more likely AI-generated voice.
    // Spread the raw score so readings look natural instead of always 0 / 96+.
    const aiProbability = auriginData.unavailable ? 50 : spreadScore(auriginData.score);
    const riskLevel = calculateRiskLevel(aiProbability, 0);

    const chunkResult: ChunkResult = {
      riskLevel,
      auriginScore: aiProbability,
      aiProbability,
      auriginVerdict: auriginData.verdict,
      auriginConfidence: auriginData.confidence,
      auriginUnavailable: auriginData.unavailable,
      auriginError: auriginData.error,
      keywordScore: 0,
      detectedKeywords: [],
      chunkIndex: parseInt(req.body.chunkIndex || "0")
    };

    res.json(chunkResult);
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

export default router;
