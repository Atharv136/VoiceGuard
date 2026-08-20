import { apiCall } from "./_base";

export interface AuriginSegment {
  start: number;
  end: number;
  scores: number[];
  confidence: number;
  result: "bonafide" | "spoofed";
}

export interface SignalBreakdown {
  voice: number;
  keywords: number;
  intent: number;
  reputation: number;
  pattern: number;
}

export interface ScamProgressionStage {
  stage: string;
  description: string;
  timestamp?: string;
  signals: string[];
  crime?: string;
}

export interface CrimeSection {
  section: string;
  law: string;
  description: string;
}

export interface ScamProgression {
  stages: ScamProgressionStage[];
  pattern: string;
  escalation: string;
  unavailable: boolean;
  applicableCrimes?: CrimeSection[];
}

export interface AnalysisResponse {
  riskLevel: "Safe" | "Suspicious" | "Dangerous";
  auriginScore: number;
  auriginVerdict: string;
  auriginConfidence: number;
  auriginSegments: AuriginSegment[];
  auriginModel: string;
  audioDuration: number;
  processingTime: number;
  auriginWarnings: string[];
  auriginPredictionId: string;
  keywordScore: number;
  detectedKeywords: string[];
  transcript: string;
  sharedReportSlug: string;
  auriginUnavailable?: boolean;
  transcriptUnavailable?: boolean;
  // Multi-signal scoring (§4.5)
  combinedScore?: number;
  riskBand?: "Low" | "Suspicious" | "High" | "Dangerous";
  signalBreakdown?: SignalBreakdown;
  // Report contents (§4.13)
  scamCategory?: string;
  recommendedActions?: string[];
  intentAnalysis?: {
    score: number;
    flags: string[];
    summary: string;
    unavailable: boolean;
  };
  callerReputation?: {
    reported: boolean;
    reports: number;
    scamType?: string;
  };
  // Scam progression timeline (§4.10)
  scamProgression?: ScamProgression;
  // Persisted audio (evidence package §6.4)
  audioUrl?: string;
  callerNumber?: string;
  /** Saved analysis row id (returned by the live-session endpoint) */
  id?: string;
}

export interface ChunkResponse {
  riskLevel: "Safe" | "Suspicious" | "Dangerous";
  auriginScore: number;
  aiProbability: number;
  auriginVerdict?: string;
  auriginConfidence?: number;
  auriginUnavailable?: boolean;
  noSpeech?: boolean;
  auriginError?: string;
  keywordScore: number;
  detectedKeywords: string[];
}

export const analyzeService = {
  // Full audio upload
  analyze: (audioBlob: Blob, callerNumber?: string) => {
    const formData = new FormData();
    formData.append("audio", audioBlob, "recording.wav");
    if (callerNumber?.trim()) formData.append("callerNumber", callerNumber.trim());

    return apiCall<AnalysisResponse>("/api/analyze", {
      method: "POST",
      body: formData,
    });
  },

  // Live chunk analysis
  analyzeChunk: (audioBlob: Blob, index: number) => {
    const formData = new FormData();
    formData.append("audio", audioBlob, `chunk-${index}.wav`);
    formData.append("chunkIndex", index.toString());

    return apiCall<ChunkResponse>("/api/analyze/chunk", {
      method: "POST",
      body: formData,
    });
  },

  // Live Guard full-session report (full recording → transcript + report)
  analyzeSession: (audioBlob: Blob, callerNumber: string, avgAiProbability: number, chunksAnalyzed: number) => {
    const formData = new FormData();
    formData.append("audio", audioBlob, "live-session.wav");
    if (callerNumber?.trim()) formData.append("callerNumber", callerNumber.trim());
    formData.append("avgAiProbability", avgAiProbability.toString());
    formData.append("chunksAnalyzed", chunksAnalyzed.toString());

    return apiCall<AnalysisResponse>("/api/analyze/session", {
      method: "POST",
      body: formData,
    });
  },
};
