export interface ScamProgressionStage {
  stage: string;
  description: string;
  timestamp?: string;
  signals: string[];
  /** Which crime/section under Indian law this stage constitutes (e.g. "Section 66D, IT Act / Section 319, BNS") */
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
  /** Offences the scam constitutes under Indian law (IT Act / BNS) */
  applicableCrimes?: CrimeSection[];
}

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
  // Scam progression timeline (§4.10)
  scamProgression?: ScamProgression;
  // Persisted audio (evidence package §6.4)
  audioUrl?: string;
  /** Whether the raw recording was successfully retained in storage */
  audioRetained?: boolean;
  /** Human-readable reason when the recording could not be retained */
  audioRetentionError?: string;
  callerNumber?: string;
  /** Saved DB row id (returned by the live-session endpoint) */
  id?: string;
  /** Auto-drafted cybercrime complaint (may be generated asynchronously) */
  complaintText?: string;
  /** Structured keyword matches with context/timestamps (evidence §9) */
  detectedKeywordMatches?: FlaggedContent[];
  /** SHA-256 of the original audio as received (evidence §6) */
  originalSha256?: string;
}

export interface ChunkResult {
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
  chunkIndex: number;
}

export interface KeywordMatch {
  keyword: string;
  count: number;
}

/** One transcribed word/utterance with timestamps (from AssemblyAI). */
export interface TranscriptSegment {
  text: string;
  start: number;
  end: number;
  /** Speaker label when speaker diarization was available (e.g. "A"). */
  speaker?: string | null;
}

/** A flagged phrase found in the transcript, with context and provenance. */
export interface FlaggedContent {
  phrase: string;
  category: string;
  /** Character offset of the phrase within the full transcript. */
  startIndex: number | null;
  /** Surrounding transcript context (±80 chars) when available. */
  context: string | null;
  /** Approximate start time in seconds when transcript segments exist. */
  timestamp: number | null;
  /** Always null today — the keyword engine has no confidence measure. */
  confidence: number | null;
}

/** Immutable chain-of-custody event. */
export interface ChainOfCustodyEvent {
  event_type: string;
  action: string;
  actor: string;
  occurred_at: string;
  details?: Record<string, unknown> | null;
}

/** A user-provided supporting attachment. */
export interface EvidenceAttachment {
  id: string;
  analysis_id: string;
  filename: string;
  mime_type: string | null;
  size_bytes: number;
  sha256: string;
  created_at: string;
  /** Storage path inside the evidence bucket (e.g. analyses/<id>/attachments/x). */
  storage_path: string;
}

/** Incident information supplied by the user (never system-generated). */
export interface IncidentInfo {
  incidentDate?: string;
  incidentTime?: string;
  description?: string;
  complaintCategory?: string;
  suspectInfo?: string;
  callerNumber?: string;
}

/** Everything the evidence package generator needs from an analysis. */
export interface EvidencePackageData {
  analysisId: string;
  evidenceId: string;
  analysisTimestamp: string;
  originalAudio: {
    filename: string | null;
    ext: string;
    sizeBytes: number | null;
    mimeType: string | null;
    durationSeconds: number | null;
    sha256: string | null;
    downloadUrl: string | null;
  };
  detection: {
    engine: string;
    model: string | null;
    result: string | null;
    result_label: string;
    score: number | null;
    confidence: number | null;
    segments: any[];
    unavailable: boolean;
    warnings: string[];
    predictionId: string | null;
  };
  transcript: {
    text: string;
    segments: TranscriptSegment[] | null;
    model: string | null;
    unavailable: boolean;
  };
  flagged: FlaggedContent[];
  keywordScore: number | null;
  scamCategory: string | null;
  callerNumber: string | null;
  attachments: EvidenceAttachment[];
  chainOfCustody: ChainOfCustodyEvent[];
  incidentInfo: IncidentInfo | null;
  packageGeneratedAt: string;
}

export interface EvidencePackageResult {
  evidenceId: string;
  zipSha256: string;
  zipSizeBytes: number;
  zipFilename: string;
  fileCount: number;
  packageGeneratedAt: string;
  attachmentHashes: { filename: string; sha256: string }[];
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
  /** Applicable law sections, e.g. ["Section 66D, Information Technology Act, 2000"] */
  crimeSections?: string[];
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
