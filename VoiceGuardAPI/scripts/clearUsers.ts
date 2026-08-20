/**
 * Dev utility — permanently deletes ALL Supabase users (and their data).
 * Usage: npx tsx scripts/clearUsers.ts
 * WARNING: irreversible. Deletes profiles, analyses, feedback,
 * complaint drafts, shared reports, and auth accounts.
 */
import { db } from "../src/db";

async function main() {
  const { data, error } = await (db.auth as any).admin.listUsers();
  if (error) {
    console.error("[ClearUsers] Failed to list users:", error.message);
    process.exit(1);
  }

  const users = data?.users ?? [];
  console.log(`[ClearUsers] Found ${users.length} user(s).`);

for (const u of users) {
    const id = u.id;
    console.log(`[ClearUsers] Deleting data for ${u.email ?? id} (${id})...`);
    // shared_reports cascade-deletes via analyses (ON DELETE CASCADE)
    await db.from("analyses").delete().eq("user_id", id);
    await db.from("feedback").delete().eq("user_id", id);
    await db.from("complaint_drafts").delete().eq("user_id", id);
    await db.from("profiles").delete().eq("id", id);

    const { error: delErr } = await (db.auth as any).admin.deleteUser(id);
    if (delErr) {
      console.error(`[ClearUsers] Failed to delete user ${id}:`, delErr.message);
    } else {
      console.log(`[ClearUsers] Deleted ${u.email ?? id}`);
    }
  }

  console.log("[ClearUsers] Done.");
}

main();