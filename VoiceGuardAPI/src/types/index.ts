export interface AnalysisResult {
  riskLevel: "Safe" | "Suspicious" | "Dangerous";
  auriginScore: number;
  auriginVerdict?: string;
  auriginConfidence?: number;
  auriginSegments?: any[];
  auriginModel?: string;
  audioDuration?: number;
  processingTime?: number;
  auriginWarnings?: string[];
  auriginPredictionId?: string;
  keywordScore: number;
  detectedKeywords: string[];
  transcript: string;
  sharedReportSlug: string;
  auriginUnavailable?: boolean;
  transcriptUnavailable?: boolean;
  // Multi-signal risk scoring (§4.5 / §10)
  combinedScore?: number;
  riskBand?: "Low" | "Suspicious" | "High" | "Dangerous";
  signalBreakdown?: {
    voice: number;
    keywords: number;
    intent: number;
    reputation: number;
    pattern: number;
  };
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

export interface ChunkResult {
  riskLevel: "Safe" | "Suspicious" | "Dangerous";
  auriginScore: number;
  aiProbability: number;
  auriginVerdict?: string;
  auriginConfidence?: number;
  auriginUnavailable?: boolean;
  auriginError?: string;
  keywordScore: number;
  detectedKeywords: string[];
  chunkIndex: number;
}

export interface KeywordMatch {
  keyword: string;
  count: number;
}

export interface AuthUser {
  id: string;
  email: string;
}

export interface ComplaintPayload {
  incidentType: string;
  callerNumber: string;
  date: string;
  time: string;
  amountLost: string;
  description: string;
  name: string;
  address: string;
  contactNumber: string;
}

export interface PhoneCheckResult {
  reported: boolean;
  scamType?: string;
  reportCount?: number;
  lastReported?: string;
  carrier: string;
  lineType: string;
  circle?: string;
  disclaimer: string;
}

export interface FeedbackPayload {
  analysisId: string;
  helpful: boolean;
  comment?: string;
}

export interface StatisticsResult {
  totalAnalyzed: number;
  dangerousCount: number;
  suspiciousCount: number;
  safeCount: number;
  topKeywords: { keyword: string; count: number }[];
  weeklyTrend: { date: string; total: number; dangerous: number }[];
  scamTypeBreakdown: { type: string; count: number }[];
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
