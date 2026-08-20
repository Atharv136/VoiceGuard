import { Router, Request, Response } from "express";
import { db } from "../db";
import { defaultRateLimiter } from "../middleware/rateLimiter";
import { requireAuth } from "../middleware/auth";

const router = Router();

/**
 * POST /api/auth/signup
 * Creates a new user via Supabase Admin API — NO email rate limits.
 */
router.post("/signup", defaultRateLimiter, async (req: Request, res: Response) => {
  try {
    const { email, password, name, age, emergencyContact, emergencyPhone, address, contactNumber } =
      req.body;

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

    // Save profile (tolerant of a pre-migration schema missing the phone column)
    const profileFields: Record<string, unknown> = {
      id: userId,
      full_name: name,
      age: Number(age) || 30,
      emergency_contact_email: emergencyContact || null,
      address: typeof address === "string" && address.trim() !== "" ? address.trim() : null,
      contact_number:
        typeof contactNumber === "string" && contactNumber.trim() !== ""
          ? String(contactNumber).replace(/\D/g, "")
          : null,
    };
    const { error: profileError } = await db.from("profiles").upsert({
      ...profileFields,
      emergency_contact_phone: emergencyPhone
        ? String(emergencyPhone).replace(/\D/g, "") || null
        : null,
    });
    if (profileError && profileError.code === "PGRST204") {
      // Column not present yet — retry without it so signup never fails
      const safeFields: Record<string, unknown> = { ...profileFields };
      delete safeFields.address;
      delete safeFields.contact_number;
      await db.from("profiles").upsert(safeFields);
    } else if (profileError) {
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
        address: typeof address === "string" && address.trim() !== "" ? address.trim() : undefined,
        contactNumber:
          typeof contactNumber === "string" && contactNumber.trim() !== ""
            ? String(contactNumber).replace(/\D/g, "")
            : undefined,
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

    // Fetch profile for extra user details (select(*) so a missing column
    // can never invalidate the query)
    const { data: profile } = await db.from("profiles").select("*").eq("id", data.user.id).single();

    // Self-heal: if the profile row is missing (e.g. created before the
    // profiles table existed), recreate it from the auth metadata so family
    // alerts and emergency emails keep working.
    if (!profile) {
      const metaName = data.user.user_metadata?.full_name || data.user.email || email;
      const fields: Record<string, unknown> = {
        id: data.user.id,
        full_name: String(metaName),
        age: 30,
        emergency_contact_email: null,
      };
      const res = await db.from("profiles").upsert({ ...fields, emergency_contact_phone: null });
      if (res.error && res.error.code === "PGRST204") {
        await db.from("profiles").upsert(fields);
      }
    }

    res.json({
      accessToken: data.session.access_token,
      user: {
        id: data.user.id,
        email: data.user.email || email,
        name: profile?.full_name || data.user.user_metadata?.full_name || email.split("@")[0],
        age: 30,
        emergencyContact: profile?.emergency_contact_email || undefined,
        emergencyPhone: profile?.emergency_contact_phone || undefined,
        address: profile?.address || undefined,
        contactNumber: profile?.contact_number || undefined,
      },
    });
  } catch (err) {
    console.error("[Auth/Login] Error:", err);
    res.status(500).json({ message: (err as Error).message });
  }
});

/**
 * POST /api/auth/profile
 * Updates the logged-in user's profile (emergency contact email/phone).
 * Used by Settings so the emergency alert email actually reaches the DB.
 */
router.post("/profile", defaultRateLimiter, requireAuth, async (req: Request, res: Response) => {
  try {
    const { emergencyContact, emergencyPhone, name, address, contactNumber } = req.body;

    const fields: Record<string, unknown> = {};
    if (typeof emergencyContact === "string") {
      const trimmed = emergencyContact.trim();
      if (trimmed !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
        return res.status(400).json({ message: "Emergency contact must be a valid email address" });
      }
      fields.emergency_contact_email = trimmed !== "" ? trimmed : null;
    }
    if (typeof emergencyPhone === "string") {
      const digits = emergencyPhone.replace(/\D/g, "");
      fields.emergency_contact_phone = digits !== "" ? digits : null;
    }
    if (typeof name === "string" && name.trim() !== "") {
      fields.full_name = name.trim();
    }
    if (typeof address === "string") {
      fields.address = address.trim() !== "" ? address.trim() : null;
    }
    if (typeof contactNumber === "string") {
      const digits = contactNumber.replace(/\D/g, "");
      fields.contact_number = digits !== "" ? digits : null;
    }

    if (Object.keys(fields).length === 0) {
      return res.status(400).json({ message: "Nothing to update" });
    }

    // Try update first. If the profile row doesn't exist yet, Supabase
    // silently updates 0 rows — so check and fall back to a full upsert.
    const upd = await db.from("profiles").update(fields).eq("id", req.user!.id).select();
    if (upd.error) {
      if (upd.error.code === "PGRST204") {
        // Pre-migration schema missing a column — drop unknown columns
        const safeFields: Record<string, unknown> = { ...fields };
        delete safeFields.emergency_contact_phone;
        delete safeFields.address;
        delete safeFields.contact_number;
        const retry = await db.from("profiles").update(safeFields).eq("id", req.user!.id).select();
        if (retry.error) {
          return res.status(500).json({ message: retry.error.message });
        }
        return res.json({ message: "Profile updated", profile: safeFields });
      }
      return res.status(500).json({ message: upd.error.message });
    }

    if (upd.data && upd.data.length > 0) {
      return res.json({ message: "Profile updated", profile: fields });
    }

    // Row missing — create it with the required NOT NULL columns.
    const fullRow: Record<string, unknown> = {
      id: req.user!.id,
      full_name: fields.full_name || req.user!.email.split("@")[0] || "VoiceGuard user",
      age: 30,
      ...fields,
    };
    const { error: upsertError } = await db.from("profiles").upsert(fullRow);
    if (upsertError) {
      return res.status(500).json({ message: upsertError.message });
    }
    res.json({ message: "Profile updated", profile: fields });
  } catch (err) {
    console.error("[Auth/Profile] Error:", err);
    res.status(500).json({ message: (err as Error).message });
  }
});

export default router;
