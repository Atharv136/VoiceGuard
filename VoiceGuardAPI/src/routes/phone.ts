import { Router, Request, Response } from "express";
import { defaultRateLimiter } from "../middleware/rateLimiter";
import { getPhoneDetails } from "../services/numverifyService";
import {
  lookupScamNumber,
  reportScamNumber,
  blockScamNumber,
  isBlockedByUser,
  getBlockedNumbers,
} from "../utils/callerReputation";

const router = Router();

/**
 * GET /api/phone/check
 * Validates a number, checks scam database, and gets carrier info.
 */
router.get("/check", defaultRateLimiter, async (req: Request, res: Response) => {
  try {
    const rawNumber = req.query.n as string;
    if (!rawNumber || rawNumber.length < 10) {
      return res.status(400).json({ message: "Invalid phone number" });
    }

    const cleanNumber = rawNumber.replace(/\D/g, "");

    // 1. Check shared scam database (seed + community reports)
    const scamMatch = lookupScamNumber(cleanNumber);

    // 2. Get carrier info via NumVerify
    const details = await getPhoneDetails(cleanNumber);

    res.json({
      reported: !!scamMatch?.reported,
      scamType: scamMatch?.type,
      reportCount: scamMatch?.reports || 0,
      lastReported: scamMatch?.reported ? "2 hours ago" : undefined,
      blockedByYou: isBlockedByUser(cleanNumber),
      carrier: details.carrier,
      lineType: details.lineType,
      circle: details.circle,
      disclaimer: "Data provided by community reports and public telecom databases."
    });
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * POST /api/phone/report
 * Community scam reporting — adds the number to the shared scam database.
 */
router.post("/report", defaultRateLimiter, async (req: Request, res: Response) => {
  try {
    const { number, scamType } = req.body as { number?: string; scamType?: string };
    if (!number || number.replace(/\D/g, "").length < 10) {
      return res.status(400).json({ message: "A valid phone number is required" });
    }
    const result = reportScamNumber(number, scamType);
    res.json({ success: true, ...result, message: "Number reported. Thank you for helping the community." });
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * POST /api/phone/block
 * Blocks a caller number for the current session (shows up in phone checks).
 */
router.post("/block", defaultRateLimiter, async (req: Request, res: Response) => {
  try {
    const { number } = req.body as { number?: string };
    if (!number || number.replace(/\D/g, "").length < 10) {
      return res.status(400).json({ message: "A valid phone number is required" });
    }
    const result = blockScamNumber(number);
    res.json({ success: true, ...result, message: "Number blocked for this session." });
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * GET /api/phone/blocked
 * Lists numbers blocked by the user this session.
 */
router.get("/blocked", defaultRateLimiter, async (_req: Request, res: Response) => {
  res.json({ blocked: getBlockedNumbers() });
});

export default router;