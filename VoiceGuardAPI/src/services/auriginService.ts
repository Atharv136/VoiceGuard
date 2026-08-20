import axios from "axios";
import FormData from "form-data";

export interface AuriginSegment {
  start: number;
  end: number;
  result: string;
  confidence: number;
}

export interface AuriginResult {
  score: number;         // 0–100 raw global deepfake risk (higher = more likely deepfake)
  probability: number;   // 0–100 robust deepfake probability (verdict + segments combined)
  verdict: string;       // "bonafide" | "partially_spoofed" | "spoofed"
  confidence: number;    // 0–100, how confident Aurigin is in the verdict
  segments: AuriginSegment[];
  model: string;
  audioDuration: number;
  processingTime: number;
  warnings: string[];
  predictionId: string;
  unavailable: boolean;
  error?: string;        // human-readable reason when unavailable
}

function extractErrorMessage(err: any): string {
  const data = err?.response?.data;
  if (!data) return err?.message || "Unknown error";
  if (typeof data === "string") return data;
  if (typeof data.detail === "string") return data.detail;
  if (typeof data.message === "string") return data.message;
  if (typeof data.error === "string") {
    try {
      const parsed = JSON.parse(data.error);
      if (parsed.detail) return parsed.detail;
    } catch {
      /* not JSON */
    }
    return data.error;
  }
  return JSON.stringify(data);
}

/**
 * Derive a robust deepfake probability (0–100) from whatever Aurigin gives us.
 * - Prefers the raw global.score when present (0 = human, 1 = AI).
 * - Falls back to verdict + confidence when score is absent.
 * - Aggregates per-segment results (Aurigin scores 5s segments).
 * The final value is the cautious max of the global signal and the segment
 * signal, so a single spoofed segment still surfaces as AI risk.
 */
function deriveProbability(
  global: Record<string, unknown>,
  segments: AuriginSegment[]
): number {
  const rawScore = typeof global.score === "number" ? global.score : null;
  const result = typeof global.result === "string" ? global.result : "";
  const confidence = typeof global.confidence === "number"
    ? Math.round(global.confidence * 100)
    : 0;

  let globalProb = 50;
  if (rawScore !== null) {
    globalProb = rawScore * 100;
  } else if (result === "spoofed") {
    globalProb = confidence;
  } else if (result === "bonafide") {
    globalProb = 100 - confidence;
  }

  let segmentProb = 50;
  if (segments.length > 0) {
    const totalConf = segments.reduce((sum, seg) => sum + seg.confidence, 0);
    const spoofedConf = segments
      .filter((seg) => seg.result === "spoofed")
      .reduce((sum, seg) => sum + seg.confidence, 0);
    segmentProb = totalConf > 0 ? (spoofedConf / totalConf) * 100 : 50;
  }

  return Math.max(0, Math.min(100, Math.max(globalProb, segmentProb)));
}

/**
 * Send audio buffer to Aurigin's /predict endpoint.
 * Aurigin returns { global: { score, result, confidence }, segments: [...] }
 * global.score is 0–1 (higher = more deepfake risk).
 */
export async function getAuriginScore(
  audioBuffer: Buffer,
  mimeType: string,
  originalName: string
): Promise<AuriginResult> {
  const AURIGIN_URL = process.env.AURIGIN_API_URL ?? "https://api.aurigin.ai/v1";
  const AURIGIN_KEY = process.env.AURIGIN_API_KEY ?? "";

  const defaultFallback = (reason: string): AuriginResult => ({
    score: 50, probability: 50, verdict: "unknown", confidence: 0, segments: [],
    model: "unknown", audioDuration: 0, processingTime: 0, warnings: [], predictionId: "unknown",
    unavailable: true, error: reason,
  });

  if (!AURIGIN_KEY) {
    console.warn("[Aurigin] API key not configured — returning neutral score 50");
    return defaultFallback("Voice detection engine API key not configured on the server.");
  }

  try {
    const form = new FormData();
    form.append("file", audioBuffer, {
      filename: originalName || "audio.mp3",
      contentType: mimeType || "audio/mpeg",
    });

    const response = await axios.post(`${AURIGIN_URL}/predict`, form, {
      headers: {
        ...form.getHeaders(),
        "x-api-key": AURIGIN_KEY,
      },
      timeout: 30_000,
    });

    const data = response.data as Record<string, unknown>;
    // Score is nested: data.global.score (0–1 float)
    const global = (data.global ?? {}) as Record<string, unknown>;
    const segmentsRaw = Array.isArray(data.segments) ? data.segments : [];

    // Guard against unexpected/error-shaped responses so we never report a
    // bogus "human" reading (or burn confidence on noise).
    if (typeof data.prediction_id !== "string" && Object.keys(global).length === 0 && segmentsRaw.length === 0) {
      console.warn("[Aurigin] Unexpected response shape — marking unavailable:", JSON.stringify(data).slice(0, 300));
      return defaultFallback("Unexpected response from the AI detection engine.");
    }

    const verdict = typeof global.result === "string" ? global.result : "unknown";

    // Aurigin returns global.result = null with score 0 when it could NOT
    // analyze the audio (too short, too poor quality, no speech). That is
    // NOT a "human" verdict — mark it unavailable so the UI never reports a
    // bogus 0% / "100% human" reading.
    if (verdict === "unknown" && segmentsRaw.length === 0) {
      const reason = typeof global.reason === "string" ? global.reason : "";
      const warnings = Array.isArray(data.warnings) ? data.warnings : [];
      const why = reason || (warnings.length > 0 ? warnings.join("; ") : "audio too short or too poor quality");
      console.warn(`[Aurigin] No verdict (${why}) — marking unavailable`);
      return defaultFallback(`The voice engine could not analyze this audio — ${why}.`);
    }

    const confidence = typeof global.confidence === "number"
      ? Math.round(global.confidence * 100)
      : 0;
    // global.score is 0–1 (higher = more deepfake risk) → convert to 0–100
    const rawScore = typeof global.score === "number" ? global.score : null;
    const segments: AuriginSegment[] = segmentsRaw.map((seg: any) => ({
      start: typeof seg.start === "number" ? seg.start : 0,
      end: typeof seg.end === "number" ? seg.end : 0,
      result: typeof seg.result === "string" ? seg.result : "unknown",
      confidence: typeof seg.confidence === "number" ? Math.round(seg.confidence * 100) : 0,
    }));
    const probability = deriveProbability(global, segments);
    const score = rawScore !== null ? Math.round(rawScore * 100) : probability;

    console.log(`[Aurigin] verdict=${verdict} score=${score}% prob=${probability}% confidence=${confidence}% segments=${segments.length}`);

    return {
      score: Math.max(0, Math.min(100, score)),
      probability,
      verdict,
      confidence,
      segments,
      model: typeof data.model === "string" ? data.model : "unknown",
      audioDuration: typeof data.audio_duration === "number" ? data.audio_duration : 0,
      processingTime: typeof data.processing_time === "number" ? data.processing_time : 0,
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
      predictionId: typeof data.prediction_id === "string" ? data.prediction_id : "unknown",
      unavailable: false,
    };
  } catch (err: any) {
    console.error("[Aurigin] API error:", err.message);
    if (err.response) {
      console.error("[Aurigin] Details:", JSON.stringify(err.response.data, null, 2));
    }
    return defaultFallback(extractErrorMessage(err));
  }
}
