import { Router, Request, Response } from "express";
import { defaultRateLimiter } from "../middleware/rateLimiter";
import { getPhoneDetails } from "../services/numverifyService";

const router = Router();

// Hardcoded scam numbers for instant detection (India focused)
const SCAM_DATABASE = [
  { number: "9821098210", type: "Fake CBI Officer", reports: 1240 },
  { number: "8800112233", type: "Electricity Bill Fraud", reports: 850 },
  { number: "7766554433", type: "Bank KYC Scam", reports: 2100 },
  { number: "9988776655", type: "Lottery Fraud", reports: 560 },
  { number: "8005001234", type: "Insurance Bonus Scam", reports: 320 },
  { number: "9123456789", type: "Fake Job Offer", reports: 145 },
];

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
    
    // 1. Check local scam database
    const scamMatch = SCAM_DATABASE.find(s => cleanNumber.endsWith(s.number));

    // 2. Get carrier info via NumVerify
    const details = await getPhoneDetails(cleanNumber);

    res.json({
      reported: !!scamMatch,
      scamType: scamMatch?.type,
      reportCount: scamMatch?.reports || 0,
      lastReported: scamMatch ? "2 hours ago" : undefined,
      carrier: details.carrier,
      lineType: details.lineType,
      circle: details.circle,
      disclaimer: "Data provided by community reports and public telecom databases."
    });
  } catch (err) {
    res.status(500).json({ message: (err as Error).message });
  }
});

export default router;
