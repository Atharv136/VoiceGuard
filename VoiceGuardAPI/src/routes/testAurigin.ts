import { Router, Request, Response } from "express";
import multer from "multer";
import axios from "axios";
import FormData from "form-data";

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024 },
});

/**
 * POST /api/test-aurigin
 * Raw pass-through to Aurigin — returns whatever Aurigin returns.
 * For debugging only.
 */
router.post("/", upload.single("audio"), async (req: Request, res: Response): Promise<void> => {
  const AURIGIN_URL = process.env.AURIGIN_API_URL ?? "https://api.aurigin.ai/v1";
  const AURIGIN_KEY = process.env.AURIGIN_API_KEY ?? "";

  res.json({
    keyLoaded: !!AURIGIN_KEY,
    keyPreview: AURIGIN_KEY ? `${AURIGIN_KEY.slice(0, 6)}...` : "MISSING",
    fileReceived: !!req.file,
    fileSize: req.file?.size,
    fileMime: req.file?.mimetype,
    fileName: req.file?.originalname,
  });

  if (!req.file) return;

  const form = new FormData();
  form.append("file", req.file.buffer, {
    filename: req.file.originalname || "audio.mp3",
    contentType: req.file.mimetype || "audio/mpeg",
  });

  try {
    const auriginRes = await axios.post(`${AURIGIN_URL}/predict`, form, {
      headers: { ...form.getHeaders(), "x-api-key": AURIGIN_KEY },
      timeout: 30_000,
    });
    console.log("[TestAurigin] SUCCESS:", JSON.stringify(auriginRes.data, null, 2));
  } catch (err: any) {
    console.error("[TestAurigin] ERROR status:", err.response?.status);
    console.error("[TestAurigin] ERROR body:", JSON.stringify(err.response?.data, null, 2));
  }
});

export default router;
