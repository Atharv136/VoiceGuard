import { createClient } from "@supabase/supabase-js";
import { StorageClient } from "@supabase/storage-js";
import dotenv from "dotenv";
dotenv.config();

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseServiceKey) {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env");
}

export const db = createClient(supabaseUrl, supabaseServiceKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

// Dedicated storage client with the service key pinned via the apikey header.
// Unlike `db.storage`, this never depends on the GoTrue session machinery
// (which can go stale in long-running processes when autoRefreshToken is
// disabled), so evidence uploads keep working for the life of the server.
export const storage = new StorageClient(`${supabaseUrl}/storage/v1`, {
  apikey: supabaseServiceKey,
});
