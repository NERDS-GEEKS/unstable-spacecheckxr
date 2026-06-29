// ═══════════════════════════════════════════════════════════════
// PJ NAV NODES — INSERT a new row into `pj_navnodes` every ~1s (position history)
// PJ-only; requires `pj_users` row for FK. Not upsert — one row per sample.
// ═══════════════════════════════════════════════════════════════

import { supabase } from "./supabaseClient";
import { getPjOwner } from "./featureFlags";

/** Minimum milliseconds between inserts (1 sample per second). */
const SAMPLE_INTERVAL_MS = 1000;

let _lastInsertAt = 0;
let _insertInFlight = false;

/**
 * Records the current camera position on a fixed interval (default 1s).
 * Each call inserts a **new** row; same user can have many rows over time.
 */
export function syncPjUserNavNodeThrottled(x: number, y: number, z: number): void {
  const raw = (window as any).APP_USER as { email?: string; name?: string } | undefined;
  const email = typeof raw?.email === "string" ? raw.email.trim() : "";
  if (!email) return;

  const userName =
    typeof raw?.name === "string" && raw.name.trim().length > 0
      ? raw.name.trim()
      : email.split("@")[0] ?? "user";

  const now = Date.now();
  if (now - _lastInsertAt < SAMPLE_INTERVAL_MS) return;
  if (_insertInFlight) return;

  _lastInsertAt = now;

  void (async () => {
    _insertInFlight = true;
    try {
      const ts = new Date().toISOString();
      const { error } = await supabase.from("pj_navnodes").insert({
        owner: getPjOwner(),
        user_email: email,
        user_name: userName,
        pos_x: x,
        pos_y: y,
        pos_z: z,
        created_by: email,
        updated_at: ts,
        created_at: ts,
      });

      if (error) {
        console.warn("[pj_navnodes] insert failed:", error.message);
      }
    } finally {
      _insertInFlight = false;
    }
  })();
}
