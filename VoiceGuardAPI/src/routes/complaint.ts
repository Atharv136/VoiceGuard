import { Router, Request, Response } from "express";
import { optionalAuth } from "../middleware/auth";
import { defaultRateLimiter } from "../middleware/rateLimiter";
import { generateComplaint } from "../services/geminiService";
import { db } from "../db";
import { ComplaintPayload } from "../types";

const router = Router();

/**
 * POST /api/complaints/generate
 * Generates a formal cybercrime complaint using Gemini AI.
 */
router.post("/generate", defaultRateLimiter, optionalAuth, async (req: Request, res: Response) => {
  try {
    const payload = req.body as ComplaintPayload;
    
    // 1. Generate text via Gemini
    const complaintText = await generateComplaint(payload);

    // 2. Save draft if authenticated
    if (req.user) {
      await db.from("complaint_drafts").insert({
        user_id: req.user.id,
        incident_type: payload.incidentType,
        details: payload,
        generated_complaint: complaintText
      });
    }

    res.json({ id: "complaint-" + Date.now(), complaintText });
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * GET /api/complaints/history
 * Fetches user's previous complaint drafts.
 */
router.get("/history", defaultRateLimiter, async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const { data, error } = await db
      .from("complaint_drafts")
      .select("*")
      .eq("user_id", req.user.id)
      .order("created_at", { ascending: false });

    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

export default router;
