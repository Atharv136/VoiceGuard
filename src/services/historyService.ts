import { apiCall } from "./_base";
import type { SignalBreakdown, ScamProgression } from "./analyzeService";

export interface AnalysisRecord {
  id: string;
  created_at: string;
  risk_level: "Safe" | "Suspicious" | "Dangerous";
  aurigin_score: number;
  aurigin_verdict?: string;
  aurigin_segments?: any[];
  keyword_score: number;
  detected_keywords: string[];
  transcript: string;
  shared_report_slug: string;
  // Multi-signal scoring (§4.5) + report contents (§4.13)
  combined_score?: number;
  scam_category?: string;
  signal_breakdown?: SignalBreakdown | null;
  recommended_actions?: string[];
  // Scam progression timeline (§4.10) + evidence audio (§6.4)
  scam_progression?: ScamProgression | string | null;
  audio_url?: string | null;
  caller_number?: string | null;
}

export const historyService = {
  getLatest: () => {
    return apiCall<AnalysisRecord[]>("/api/reports/history", {
      method: "GET"
    }, []);
  },
  getOne: (id: string) => {
    return apiCall<AnalysisRecord>(`/api/reports/${id}`, {
      method: "GET"
    });
  }
};
