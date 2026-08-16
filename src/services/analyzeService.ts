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
}

export interface ChunkResponse {
  riskLevel: "Safe" | "Suspicious" | "Dangerous";
  auriginScore: number;
  aiProbability: number;
  auriginVerdict?: string;
  auriginConfidence?: number;
  auriginUnavailable?: boolean;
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
};
