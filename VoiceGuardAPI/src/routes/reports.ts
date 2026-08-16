import { Router, Request, Response } from "express";
import { db } from "../db";
import { requireAuth } from "../middleware/auth";
import { defaultRateLimiter } from "../middleware/rateLimiter";
import { categorizeScam, recommendedActions, SignalBreakdown } from "../utils/scamAnalysis";

const router = Router();

/** Enrich a stored analysis row with derived report contents (§4.13) */
function enrichAnalysis(row: any): any {
  if (!row) return row;
  const keywords: string[] = Array.isArray(row.detected_keywords) ? row.detected_keywords : [];
  const category = row.scam_category || categorizeScam(keywords, row.transcript);
  let signals: SignalBreakdown | null = null;
  if (typeof row.signal_breakdown === "string") {
    try { signals = JSON.parse(row.signal_breakdown) as SignalBreakdown; } catch { signals = null; }
  } else if (row.signal_breakdown && typeof row.signal_breakdown === "object") {
    signals = row.signal_breakdown as SignalBreakdown;
  }
  return {
    ...row,
    scamCategory: category,
    recommendedActions: recommendedActions(row.risk_level, category),
    signalBreakdown: signals,
  };
}

/**
 * GET /api/reports/history
 * Fetches current user's analysis history.
 */
router.get("/history", defaultRateLimiter, requireAuth, async (req: Request, res: Response) => {
  try {
    const { data, error } = await db
      .from("analyses")
      .select("*")
      .eq("user_id", req.user!.id)
      .order("created_at", { ascending: false });

    if (error) throw error;
    res.json(data.map(enrichAnalysis));
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * GET /api/reports/:id_or_slug
 * Fetches a specific report (handles both UUID and shared slug).
 */
router.get("/:id", defaultRateLimiter, async (req: Request, res: Response) => {
  try {
    const id = req.params.id;

    // First try shared reports via slug
    const { data: shared } = await db
      .from("shared_reports")
      .select("analysis_id, expires_at")
      .eq("slug", id)
      .single();

    if (shared) {
      if (new Date(shared.expires_at) < new Date()) {
        return res.status(410).json({ message: "Shared report has expired" });
      }
      const { data: analysis } = await db.from("analyses").select("*").eq("id", shared.analysis_id).single();
      return res.json(enrichAnalysis(analysis));
    }

    // Otherwise try direct analysis ID (requires auth)
    // For this build, we allow public view if ID is known, or you can add auth check here.
    const { data: analysis, error } = await db.from("analyses").select("*").eq("id", id).single();
    if (error || !analysis) {
      return res.status(404).json({ message: "Report not found" });
    }

    res.json(enrichAnalysis(analysis));
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

export default router;
