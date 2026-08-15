import { Router, Request, Response } from "express";
import { db } from "../db";
import { defaultRateLimiter } from "../middleware/rateLimiter";

const router = Router();

/**
 * POST /api/feedback
 * Allows users to report if an analysis was helpful or incorrect.
 */
router.post("/", defaultRateLimiter, async (req: Request, res: Response) => {
  try {
    const { analysisId, helpful, comment } = req.body;

    if (!analysisId) {
      return res.status(400).json({ message: "analysisId is required" });
    }

    const { error } = await db.from("feedback").insert({
      analysis_id: analysisId,
      helpful,
      comment
    });

    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

export default router;
