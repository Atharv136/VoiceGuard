import { apiCall } from "./_base";
import type { SignalBreakdown } from "./analyzeService";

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
