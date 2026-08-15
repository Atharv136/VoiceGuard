import { Request, Response, NextFunction } from "express";
import multer from "multer";

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({
        message: "Audio file exceeds the 5 MB limit (Aurigin API max). Please use a shorter recording or compress it.",
      });
      return;
    }
    res.status(400).json({ message: `Upload error: ${err.message}` });
    return;
  }

  const isProd = process.env.NODE_ENV === "production";
  console.error("[ERROR]", err.message, isProd ? "" : err.stack);

  res.status(500).json({
    message: isProd ? "Internal server error" : err.message,
  });
}
