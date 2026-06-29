// ═══════════════════════════════════════════════════════════════
// SHARED CONSTANTS
// All configuration values and API endpoints
// ═══════════════════════════════════════════════════════════════

// ────────────────────────────────────────────────
// GOOGLE OAUTH
// ────────────────────────────────────────────────
export const GOOGLE_CLIENT_ID = "893827240166-a9ki7nr15oa293t7ddm5df1b4l177qi2.apps.googleusercontent.com";

// ────────────────────────────────────────────────
// AUTH STORAGE
// ────────────────────────────────────────────────
export const STORAGE_KEY = "navme_auth_data";
export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

// ────────────────────────────────────────────────
// ICON POSITION STORAGE
// ────────────────────────────────────────────────
export const ICON_POSITION_STORAGE_KEY = "mattercraft-search-icon-position";

// ────────────────────────────────────────────────
// SUPABASE (replaces Oracle ORDS)
// ────────────────────────────────────────────────
export { supabase } from "./supabaseClient";

// ────────────────────────────────────────────────
// WEBSOCKET SERVER
// ────────────────────────────────────────────────
// Update this URL after deploying to Render
export const WS_SERVER_URL = "wss://navme-ws.onrender.com";

// ────────────────────────────────────────────────
// UI CONSTANTS
// ────────────────────────────────────────────────
export const LONG_PRESS_DURATION_MS = 600;
export const DISTANCE_UPDATE_FREQUENCY = 60;

// ────────────────────────────────────────────────
// DEPRECATED: Polling intervals (replaced by WebSocket)
// Kept for reference only - no longer used
// ────────────────────────────────────────────────
// export const POLL_INTERVAL_MS = 4000;
// export const SELECTED_POSITION_POLL_MS = 5000;
