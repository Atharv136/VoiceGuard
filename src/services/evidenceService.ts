import { apiCall } from "./_base";
import type { CrimeSection, SignalBreakdown, ScamProgression } from "./analyzeService";

export interface RiskAnalysis {
  riskLevel: string;
  combinedScore: number | null;
  riskBand: string | null;
  signalBreakdown: SignalBreakdown | null;
  keywordScore: number;
  auriginScore: number;
  auriginVerdict: string | null;
  detectedKeywords: string[];
  scamCategory: string;
  recommendedActions: string[];
}

export interface EvidencePackage {
  transcription: string;
  summary: string;
  riskAnalysis: RiskAnalysis;
  scamProgression: ScamProgression;
  crimeSections: CrimeSection[];
  audioUrl: string | null;
  timestamp: string;
  callerNumber: string | null;
}

export interface EvidenceResponse {
  analysisId: string;
  complaintText: string | null;
  evidence: EvidencePackage;
}

/** A user-provided supporting attachment (screenshot, chat log, document…). */
export interface EvidenceAttachment {
  id: string;
  analysis_id: string;
  filename: string;
  mime_type: string | null;
  size_bytes: number;
  sha256: string;
  created_at: string;
  storage_path: string;
}

/** Incident information supplied by the user — never system-generated. */
export interface IncidentInfo {
  incidentDate?: string;
  incidentTime?: string;
  description?: string;
  complaintCategory?: string;
  suspectInfo?: string;
  callerNumber?: string;
}

/** Flagged phrase with context/timestamps (from the keyword engine). */
export interface FlaggedContent {
  phrase: string;
  category: string;
  startIndex: number | null;
  context: string | null;
  timestamp: number | null;
  confidence: number | null;
}

/** Transcript segment with timestamps / speaker. */
export interface TranscriptSegment {
  text: string;
  start: number;
  end: number;
  speaker?: string | null;
}

/** Chain-of-custody event. */
export interface CustodyEvent {
  event_type: string;
  action: string;
  actor: string;
  occurred_at: string;
  details?: Record<string, unknown> | null;
}

/** Everything the DOCX evidence package renders. */
export interface EvidenceSummary {
  analysisId: string;
  incidentInfo: IncidentInfo;
  detectedAt: string | null;
  detection: {
    verdict: string | null;
    verdictLabel: string;
    score: number | null;
    confidence: number | null;
    model: string | null;
    unavailable: boolean;
    warnings: string[];
  };
  keywordScore: number | null;
  scamCategory: string | null;
  callerNumber: string | null;
  transcript: string;
  transcriptSegments: TranscriptSegment[] | null;
  transcriptModel: string | null;
  flagged: FlaggedContent[];
  attachments: EvidenceAttachment[];
  custodyEvents: CustodyEvent[];
  originalSha256: string | null;
  audioUrl: string | null;
}

/** Result of generating an evidence package ZIP. */
export interface EvidencePackageDownload {
  blob: Blob;
  zipSha256: string;
  evidenceId: string;
  zipSizeBytes: number;
  filename: string;
}

const API = "http://localhost:3001";

/** Read stored JWT from Zustand persisted state in localStorage */
function getToken(): string | null {
  try {
    const stored = localStorage.getItem("voiceguard-auth");
    if (!stored) return null;
    const parsed = JSON.parse(stored);
    return parsed?.state?.accessToken ?? null;
  } catch {
    return null;
  }
}

export const evidenceService = {
  generate: (idOrSlug: string) => {
    return apiCall<EvidenceResponse>(`/api/reports/${encodeURIComponent(idOrSlug)}/evidence`, {
      method: "POST",
    });
  },

  /** Re-send the emergency alert email to the family/emergency contact. */
  resendAlert: (idOrSlug: string) => {
    return apiCall<{ ok: boolean; sentTo: string }>(
      `/api/reports/${encodeURIComponent(idOrSlug)}/resend-alert`,
      { method: "POST" },
    );
  },

  /** Fetch everything the DOCX evidence package renders. */
  evidenceSummary: (idOrSlug: string) => {
    return apiCall<EvidenceSummary>(
      `/api/reports/${encodeURIComponent(idOrSlug)}/evidence-summary`,
      { method: "GET" },
    );
  },

  /**
   * Download the evidence DOCX built by the server with the call recording
   * EMBEDDED inside it (OLE object). Needs a raw fetch for the binary body.
   */
  async downloadDocx(idOrSlug: string): Promise<Blob> {
    const token = getToken();
    const res = await fetch(`${API}/api/reports/${encodeURIComponent(idOrSlug)}/evidence-docx`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      let message = `API ${res.status}`;
      try {
        const parsed = await res.json();
        message = parsed.message || message;
      } catch {
        /* keep default */
      }
      throw new Error(message);
    }
    return res.blob();
  },

  /** List user-provided attachments for an analysis. */
  listAttachments: (idOrSlug: string) => {
    return apiCall<{ attachments: EvidenceAttachment[] }>(
      `/api/reports/${encodeURIComponent(idOrSlug)}/evidence-attachments`,
      { method: "GET" },
      { attachments: [] },
    );
  },

  /** Upload supporting evidence files (max 5 × 15MB per request). */
  uploadAttachments: (idOrSlug: string, files: File[]) => {
    const form = new FormData();
    for (const file of files) form.append("attachments", file);
    return apiCall<{ attachments: EvidenceAttachment[] }>(
      `/api/reports/${encodeURIComponent(idOrSlug)}/evidence-attachments`,
      { method: "POST", body: form },
    );
  },

  /** Remove a supporting attachment. */
  removeAttachment: (idOrSlug: string, attachmentId: string) => {
    return apiCall<{ ok: boolean }>(
      `/api/reports/${encodeURIComponent(idOrSlug)}/evidence-attachments/${encodeURIComponent(attachmentId)}`,
      { method: "DELETE" },
    );
  },

  /**
   * Generate the full evidence package ZIP and download it.
   * Must use a raw fetch (not apiCall) because we need the response headers
   * (X-Zip-Sha256, X-Evidence-Id) alongside the binary body.
   */
  async generatePackage(
    idOrSlug: string,
    incidentInfo: IncidentInfo | null,
  ): Promise<EvidencePackageDownload> {
    const token = getToken();
    const res = await fetch(`${API}/api/reports/${encodeURIComponent(idOrSlug)}/evidence-package`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ incidentInfo }),
    });

    if (!res.ok) {
      let message = `API ${res.status}`;
      try {
        const parsed = await res.json();
        message = parsed.message || message;
      } catch {
        /* keep default */
      }
      throw new Error(message);
    }

    const blob = await res.blob();
    const zipSha256 = res.headers.get("X-Zip-Sha256") ?? "";
    const evidenceId = res.headers.get("X-Evidence-Id") ?? "";
    const zipSizeBytes = Number(res.headers.get("X-Zip-Size") ?? blob.size);
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const match = /filename="([^"]+)"/.exec(disposition);
    const filename = match?.[1] ?? `EVIDENCE-${idOrSlug}.zip`;

    return { blob, zipSha256, evidenceId, zipSizeBytes, filename };
  },
};
