import { apiCall } from "./_base";

export type PhoneCheckResult = {
  reported: boolean;
  scamType?: string;
  reportCount?: number;
  lastReported?: string;
  carrier: string;
  lineType: string;
  circle?: string;
  disclaimer: string;
};

export const phoneService = {
  check: (number: string) => {
    return apiCall<PhoneCheckResult>(`/api/phone/check?n=${encodeURIComponent(number)}`, {
      method: "GET"
    }, {
      reported: false,
      carrier: "Unknown",
      lineType: "mobile",
      disclaimer: "Offline mode: Backend unreachable."
    });
  },
  report: (number: string, scamType?: string) => {
    return apiCall<{ success: boolean; number: string; reports: number; message: string }>("/api/phone/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ number, scamType }),
    });
  },
  block: (number: string) => {
    return apiCall<{ success: boolean; number: string; blocked: boolean; message: string }>("/api/phone/block", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ number }),
    });
  },
  blocked: () => {
    return apiCall<{ blocked: string[] }>("/api/phone/blocked", {
      method: "GET"
    }, { blocked: [] });
  },
};
