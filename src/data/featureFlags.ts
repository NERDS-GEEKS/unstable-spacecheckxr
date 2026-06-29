// ═══════════════════════════════════════════════════════════════
// FEATURE FLAGS
// Set each flag to "Y" to enable, "N" to disable
// ═══════════════════════════════════════════════════════════════

export const FEATURES = {
  /** Destination search FAB + spatial panel */
  DESTINATION_SEARCH: "N" as "Y" | "N",

  /** Complaint / Report Issue UI */
  COMPLAINT_UI: "N" as "Y" | "N",

  /** Camera snapshot FAB */
  SNAPSHOT_UI: "N" as "Y" | "N",

  /** Main FAB menu (hamburger) */
  FAB_MENU: "N" as "Y" | "N",

  /** AI chatbot */
  CHATBOT: "N" as "Y" | "N",

  /** WebSocket connection for real-time position broadcast */
  WEBSOCKET: "N" as "Y" | "N",

  /** Capture initial coordinates to ar_ropin_navnode */
  INITIAL_COORDS_CAPTURE: "N" as "Y" | "N",

  /** POIs Journey progressive tour */
  POIS_JOURNEY: "Y" as "Y" | "N",

  /** AR scene custom media billboards (pj_media table) */
  CUSTOM_MEDIA: "Y" as "Y" | "N",

  /**
   * Multi-tenant owner key for all `pj_*` rows.
   * Use a unique value per client/deployment.
   */
  PJ_OWNER: "clubhouse",

  /**
   * Default display timezone for all user-facing times in reports and AR UI.
   * Keep EST by default for now.
   */
  TIME_ZONE: "EST",
};

/** Default recipient for auto-sent PDF journey report emails. */
export const DEFAULT_ADMIN_EMAIL = "accounts@metadigilabs.com";

/** Y/N toggles only (excludes non Y/N settings). */
export type FeatureFlagKey = Exclude<keyof typeof FEATURES, "PJ_OWNER" | "TIME_ZONE">;

export function isEnabled(flag: FeatureFlagKey): boolean {
  return FEATURES[flag] === "Y";
}

/** Current PJ tenant owner key used for DB read/write filters. */
export function getPjOwner(): string {
  const value = String(FEATURES.PJ_OWNER ?? "").trim();
  return value.length > 0 ? value : "default";
}

/** Timezone feature flag used for all display timestamps. */
export function getDisplayTimeZone(): string {
  const value = String(FEATURES.TIME_ZONE ?? "").trim().toUpperCase();
  return value || "EST";
}
