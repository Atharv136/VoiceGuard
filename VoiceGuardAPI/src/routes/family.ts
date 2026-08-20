import { Router, Request, Response } from "express";
import { db } from "../db";
import { requireAuth } from "../middleware/auth";
import { defaultRateLimiter } from "../middleware/rateLimiter";
import { getBlockedNumbers, getLastBlocked } from "../utils/callerReputation";

const router = Router();

/**
 * GET /api/family/summary
 * Family alerts dashboard data (§3.6):
 * - Protected member(s): the user and their analysis history + risk trends
 * - Emergency contact: who gets alerted (email / SMS phone)
 * - Recent alerts: dangerous analyses with view/report/block actions
 */
router.get("/summary", defaultRateLimiter, requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;

    // 1. Profile (member identity + emergency contact) — select(*) so a
    // missing column (e.g. emergency_contact_phone pre-migration) can never
    // invalidate the whole query
    const { data: profile } = await db
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .single();

    // 2. Analysis history (risk trends + alerts)
    const { data: analyses, error: analysesError } = await db
      .from("analyses")
      .select("id, risk_level, detected_keywords, transcript, shared_report_slug, combined_score, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(100);

    const list = (analyses ?? []) as any[];

    // 3. Aggregate counts & risk trend (last 7 days)
    const totals = { total: 0, dangerous: 0, suspicious: 0, safe: 0 };
    const trendMap = new Map<string, { date: string; total: number; dangerous: number }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      trendMap.set(d, { date: d, total: 0, dangerous: 0 });
    }
    for (const a of list) {
      totals.total++;
      const r = a.risk_level;
      if (r === "Dangerous") totals.dangerous++;
      else if (r === "Suspicious") totals.suspicious++;
      else totals.safe++;
      const day = (a.created_at || "").slice(0, 10);
      const t = trendMap.get(day);
      if (t) {
        t.total++;
        if (r === "Dangerous") t.dangerous++;
      }
    }
    const riskTrend = Array.from(trendMap.values());

    // 4. Recent alerts = dangerous analyses
    const recentAlerts = list
      .filter((a) => a.risk_level === "Dangerous")
      .slice(0, 10)
      .map((a) => ({
        id: a.id,
        createdAt: a.created_at,
        riskLevel: a.risk_level,
        combinedScore: a.combined_score ?? null,
        keywords: Array.isArray(a.detected_keywords) ? a.detected_keywords : [],
        transcript: a.transcript || "",
        slug: a.shared_report_slug,
      }));

    res.json({
      member: {
        id: userId,
        name: profile?.full_name || "Protected member",
        lastRiskLevel: list[0]?.risk_level ?? null,
        lastAnalyzedAt: list[0]?.created_at ?? null,
      },
      contact: {
        email: profile?.emergency_contact_email || null,
        phone: profile?.emergency_contact_phone || null,
      },
      totals,
      riskTrend,
      recentAlerts,
      blockedNumbers: getBlockedNumbers(),
      lastBlocked: getLastBlocked(),
    });
  } catch (err) {
    console.error("[Family] Summary error:", (err as Error).message);
    res.json({
      member: { id: req.user!.id, name: "Protected member", lastRiskLevel: null, lastAnalyzedAt: null },
      contact: { email: null, phone: null },
      totals: { total: 0, dangerous: 0, suspicious: 0, safe: 0 },
      riskTrend: [],
      recentAlerts: [],
      blockedNumbers: getBlockedNumbers(),
      lastBlocked: getLastBlocked(),
    });
  }
});

export default router;