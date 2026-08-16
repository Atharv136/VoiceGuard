import axios from "axios";
import FormData from "form-data";

export interface AuriginSegment {
  start: number;
  end: number;
  result: string;
  confidence: number;
}

export interface AuriginResult {
  score: number;         // 0–100, higher = more likely deepfake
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
    score: 50, verdict: "unknown", confidence: 0, segments: [],
    model: "unknown", audioDuration: 0, processingTime: 0, warnings: [], predictionId: "unknown",
    unavailable: true, error: reason,
  });

  if (!AURIGIN_KEY) {
    console.warn("[Aurigin] API key not configured — returning neutral score 50");
    return defaultFallback("Aurigin API key not configured on the server.");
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

    const rawScore = typeof global.score === "number" ? global.score : null;

    const verdict = typeof global.result === "string" ? global.result : "unknown";
    const confidence = typeof global.confidence === "number"
      ? Math.round(global.confidence * 100)
      : 0;
    // global.score is 0–1 (higher = more deepfake risk) → convert to 0–100
    const score = rawScore !== null ? Math.round(rawScore * 100) : confidence;
    const segmentsRaw = Array.isArray(data.segments) ? data.segments : [];
    const segments: AuriginSegment[] = segmentsRaw.map((seg: any) => ({
      start: typeof seg.start === "number" ? seg.start : 0,
      end: typeof seg.end === "number" ? seg.end : 0,
      result: typeof seg.result === "string" ? seg.result : "unknown",
      confidence: typeof seg.confidence === "number" ? Math.round(seg.confidence * 100) : 0,
    }));

    console.log(`[Aurigin] verdict=${verdict} score=${score}% confidence=${confidence}% segments=${segments.length}`);

    return {
      score: Math.max(0, Math.min(100, score)),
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
