import { Request, Response, NextFunction } from "express";
import { db } from "../db";
import { AuthUser } from "../types";

/**
 * Optional auth middleware — attaches req.user if a valid Supabase JWT
 * is present. Does NOT block the request if token is missing/invalid.
 */
export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next();
  }

  const token = authHeader.slice(7);
  try {
    const { data, error } = await db.auth.getUser(token);
    if (!error && data.user) {
      req.user = { id: data.user.id, email: data.user.email ?? "" } as AuthUser;
    }
  } catch {
    // Silently continue without user — non-blocking
  }
  next();
}

/**
 * Required auth middleware — returns 401 if not authenticated.
 */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ message: "Unauthorized — missing token" });
    return;
  }

  const token = authHeader.slice(7);
  try {
    const { data, error } = await db.auth.getUser(token);
    if (error || !data.user) {
      res.status(401).json({ message: "Unauthorized — invalid token" });
      return;
    }
    req.user = { id: data.user.id, email: data.user.email ?? "" } as AuthUser;
    next();
  } catch {
    res.status(401).json({ message: "Unauthorized" });
  }
}
