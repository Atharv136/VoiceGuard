import { Router, Request, Response } from "express";
import { db } from "../db";
import { defaultRateLimiter } from "../middleware/rateLimiter";

const router = Router();

/**
 * POST /api/auth/signup
 * Creates a new user via Supabase Admin API — NO email rate limits.
 */
router.post("/signup", defaultRateLimiter, async (req: Request, res: Response) => {
  try {
    const { email, password, name, age, emergencyContact, emergencyPhone } = req.body;

    if (!email || !password || !name) {
      return res.status(400).json({ message: "email, password, and name are required" });
    }

    // Use admin API — bypasses Supabase's email rate limit entirely
    const { data: createData, error: createError } = await (db.auth as any).admin.createUser({
      email,
      password,
      email_confirm: true, // Auto-confirm — no email verification needed
      user_metadata: { full_name: name },
    });

    if (createError) {
      return res.status(400).json({ message: createError.message });
    }

    const userId = createData.user.id;

    // Save profile
    const { error: profileError } = await db.from("profiles").upsert({
      id: userId,
      full_name: name,
      emergency_contact_email: emergencyContact || null,
      emergency_contact_phone: emergencyPhone ? String(emergencyPhone).replace(/\D/g, "") || null : null,
    });
    if (profileError) {
      // Tolerant: if the column doesn't exist yet in the schema, log and continue
      console.error("[Auth/Signup] Profile save failed:", profileError.message);
    }

    // Sign in immediately to get session token
    const { data: signInData, error: signInError } = await db.auth.signInWithPassword({
      email,
      password,
    });

    if (signInError) {
      return res.status(400).json({ message: signInError.message });
    }

    res.json({
      accessToken: signInData.session!.access_token,
      user: {
        id: userId,
        email,
        name,
        age: Number(age) || 30,
        emergencyContact: emergencyContact || undefined,
        emergencyPhone: emergencyPhone ? String(emergencyPhone).replace(/\D/g, "") : undefined,
      },
    });
  } catch (err) {
    console.error("[Auth/Signup] Error:", err);
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * POST /api/auth/login
 * Validates credentials via Supabase and returns an access token.
 */
router.post("/login", defaultRateLimiter, async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: "email and password are required" });
    }

    const { data, error } = await db.auth.signInWithPassword({ email, password });

    if (error || !data.session) {
      return res.status(401).json({ message: "Invalid email or password" });
    }

    // Fetch profile for extra user details
    const { data: profile } = await db
      .from("profiles")
      .select("full_name, emergency_contact_email, emergency_contact_phone")
      .eq("id", data.user.id)
      .single();

    res.json({
      accessToken: data.session.access_token,
      user: {
        id: data.user.id,
        email: data.user.email || email,
        name: profile?.full_name || data.user.user_metadata?.full_name || email.split("@")[0],
        age: 30,
        emergencyContact: profile?.emergency_contact_email || undefined,
        emergencyPhone: profile?.emergency_contact_phone || undefined,
      },
    });
  } catch (err) {
    console.error("[Auth/Login] Error:", err);
    res.status(500).json({ message: (err as Error).message });
  }
});

export default router;
