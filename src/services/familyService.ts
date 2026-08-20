import { apiCall } from "./_base";

export interface FamilySummary {
  member: {
    id: string;
    name: string;
    lastRiskLevel: "Safe" | "Suspicious" | "Dangerous" | null;
    lastAnalyzedAt: string | null;
  };
  contact: {
    email: string | null;
    phone: string | null;
  };
  totals: { total: number; dangerous: number; suspicious: number; safe: number };
  riskTrend: { date: string; total: number; dangerous: number }[];
  recentAlerts: {
    id: string;
    createdAt: string;
    riskLevel: string;
    combinedScore: number | null;
    keywords: string[];
    transcript: string;
    slug: string;
  }[];
  blockedNumbers: string[];
  lastBlocked: string | null;
}

export const familyService = {
  getSummary: () => {
    return apiCall<FamilySummary>("/api/family/summary", {
      method: "GET",
    });
  },
};