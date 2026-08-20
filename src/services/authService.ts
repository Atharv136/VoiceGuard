import { apiCall } from "./_base";

/**
 * POST /api/auth/profile — persists emergency contact (email/phone), name,
 * address and contact number to the profiles table so the emergency alert
 * email can be sent and the complaint draft is fully auto-filled.
 */
export async function updateProfile(patch: {
  emergencyContact?: string;
  emergencyPhone?: string;
  name?: string;
  address?: string;
  contactNumber?: string;
}): Promise<void> {
  await apiCall("/api/auth/profile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}
