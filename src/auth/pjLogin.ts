// ═══════════════════════════════════════════════════════════════
// PJ LOGIN UI — Supabase `pj_users` only (does not use ar_* tables)
// Email-first login: lookup existing users, register new profiles
// ═══════════════════════════════════════════════════════════════

import { supabase } from "../data/supabaseClient";
import { getPjOwner } from "../data/featureFlags";
import { formatPdfCapturedAt } from "../utils/timezone";
import {
  EMAIL_VALIDATION_MESSAGE,
  NAME_VALIDATION_MESSAGE,
  scrollToAndFocusField,
  validateEmail,
  validateName,
} from "../utils/utils";

const PJ_STORAGE_KEY = "pj_auth_user";
const PJ_PREFS_KEY = "pj_login_prefs";
const PJ_AVATAR_PREFIX = "pj_profile_avatar_";
const LEGACY_AUTH_KEY = "navme_auth_data";
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const USER_LOCAL_KEYS = new Set([
  PJ_STORAGE_KEY,
  PJ_PREFS_KEY,
  LEGACY_AUTH_KEY,
  "navme-saved-places",
  "navme_feedback_last_shown",
  "navme_feedback_submitted_at",
]);

function resetRuntimeSessionState(): void {
  const w = window as unknown as Record<string, unknown>;
  w.APP_USER = undefined;
  w.APP_USER_DB_ID = undefined;
  w.globalX = 0;
  w.globalY = 0;
  w.globalZ = 0;
  w.globalShopId = "";
  w.globalShopName = "";
  w.globalSavedPointName = "";
  w.navigationActive = false;
  w.__pjSuppressNavSearch = false;
  w.__pjJourneyAwaitingLocalize = false;
  w.__pjCustomMedia = undefined;
  w.ZComponentInstance = undefined;
}

function clearAllAppSessionCaches(): void {
  const keysToRemove: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (USER_LOCAL_KEYS.has(key) || key.startsWith(PJ_AVATAR_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((key) => localStorage.removeItem(key));
  } catch {
    /* ignore */
  }

  try {
    sessionStorage.clear();
  } catch {
    /* ignore */
  }

  resetRuntimeSessionState();
}

export const PJ_APP_VERSION = "1.0.0";

const CONTINUE_ARROW = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`;

// ─────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────
export interface PJUser {
  name: string;
  email: string;
  userId?: string;
  timestamp: number;
  loginAt?: number;
  lastActivityAt?: number;
  isNewProfile?: boolean;
}

export interface PJLoginPrefs {
  rememberMe: boolean;
  lastEmail?: string;
}

export interface PJDbUser {
  id: string;
  user_name: string;
  email: string;
  created_at?: string;
  last_seen_at?: string;
}

export interface PJUserStats {
  dateJoined: string | null;
  reportsCreated: number;
}

type LoginStep = "email" | "welcome-back" | "register";

// ─────────────────────────────────────────────────
// Email helpers
// ─────────────────────────────────────────────────
export function normalizePJEmail(email: string): string {
  return String(email || "").trim().toLowerCase();
}

function avatarStorageKey(email: string): string {
  return `${PJ_AVATAR_PREFIX}${normalizePJEmail(email)}`;
}

export function getPJProfileAvatar(email: string): string | null {
  try {
    return localStorage.getItem(avatarStorageKey(email));
  } catch {
    return null;
  }
}

export function setPJProfileAvatar(email: string, dataUrl: string): void {
  try {
    localStorage.setItem(avatarStorageKey(email), dataUrl);
  } catch {
    /* ignore quota errors */
  }
}

export function clearPJProfileAvatar(email: string): void {
  try {
    localStorage.removeItem(avatarStorageKey(email));
  } catch {
    /* ignore */
  }
}

// ─────────────────────────────────────────────────
// DB lookup / registration
// ─────────────────────────────────────────────────
const PJ_USER_COLUMNS = "id, user_name, email, created_at, last_seen_at";

async function queryPJUserRow(
  email: string,
  scope: "owner" | "any",
): Promise<PJDbUser | null> {
  const normalized = normalizePJEmail(email);
  if (!normalized) return null;

  try {
    let query = supabase
      .from("pj_users")
      .select(PJ_USER_COLUMNS)
      .ilike("email", normalized)
      .limit(1);

    if (scope === "owner") {
      query = query.eq("owner", getPjOwner());
    }

    const { data, error } = await query;
    if (error) {
      if (scope === "owner" && /owner/i.test(error.message)) {
        return queryPJUserRow(email, "any");
      }
      console.warn("[PJLogin] User lookup failed:", error.message);
      return null;
    }

    return Array.isArray(data) && data.length > 0 ? (data[0] as PJDbUser) : null;
  } catch (e) {
    console.error("[PJLogin] User lookup error:", e);
    return null;
  }
}

/** One email = one account; same address works across devices. */
export async function lookupPJUserByEmail(email: string): Promise<PJDbUser | null> {
  const owned = await queryPJUserRow(email, "owner");
  if (owned) return owned;
  return queryPJUserRow(email, "any");
}

function isPJDuplicateEmailError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = String(error.message || "").toLowerCase();
  return error.code === "23505" || msg.includes("duplicate") || msg.includes("unique");
}

async function touchPJUserLastSeen(userId: string): Promise<void> {
  try {
    await supabase
      .from("pj_users")
      .update({ last_seen_at: new Date().toISOString() })
      .eq("id", userId);
  } catch {
    /* non-fatal */
  }
}

function defaultNameFromEmail(email: string): string {
  const local = normalizePJEmail(email).split("@")[0] || "user";
  const letters = local.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 3) {
    return letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase();
  }
  return "User";
}

export async function fetchPJUserStats(email: string): Promise<PJUserStats> {
  const normalized = normalizePJEmail(email);
  const user = await lookupPJUserByEmail(normalized);
  const dateJoined = user?.created_at
    ? (formatPdfCapturedAt(user.created_at) || null)
    : null;

  try {
    const { data, error } = await supabase
      .from("pj_journeys")
      .select("id")
      .eq("owner", getPjOwner())
      .ilike("user_email", normalized)
      .eq("status", "completed");

    if (error) {
      console.warn("[PJLogin] Failed to fetch report count:", error.message);
      return { dateJoined, reportsCreated: 0 };
    }

    return { dateJoined, reportsCreated: Array.isArray(data) ? data.length : 0 };
  } catch {
    return { dateJoined, reportsCreated: 0 };
  }
}

/**
 * Open an existing account by email, or create one if new.
 * If the email already exists (e.g. on another device), signs into that account.
 */
async function resolvePJUserSession(
  email: string,
): Promise<{ id: string; name: string; isNew: boolean } | null> {
  const emailCheck = validateEmail(email);
  if (!emailCheck.valid) return null;

  const normalizedEmail = normalizePJEmail(email);
  const existing = await lookupPJUserByEmail(normalizedEmail);
  if (existing) {
    await touchPJUserLastSeen(existing.id);
    return { id: existing.id, name: existing.user_name, isNew: false };
  }

  const userName = defaultNameFromEmail(normalizedEmail);

  try {
    const { data, error } = await supabase
      .from("pj_users")
      .insert({
        owner: getPjOwner(),
        email: normalizedEmail,
        user_name: userName,
        last_seen_at: new Date().toISOString(),
      })
      .select("id");

    if (!error) {
      const id = data?.[0]?.id ?? null;
      if (id) return { id, name: userName, isNew: true };
    }

    if (isPJDuplicateEmailError(error)) {
      const retry = await lookupPJUserByEmail(normalizedEmail);
      if (retry) {
        await touchPJUserLastSeen(retry.id);
        console.log("[PJLogin] Existing account opened for:", normalizedEmail);
        return { id: retry.id, name: retry.user_name, isNew: false };
      }
    }

    if (error) {
      console.error("[PJLogin] Profile resolution failed:", error.message);
    }
    return null;
  } catch (e) {
    console.error("[PJLogin] Profile resolution error:", e);
    return null;
  }
}

async function registerPJUser(name: string, email: string): Promise<string | null> {
  const nameCheck = validateName(name);
  if (!nameCheck.valid) {
    console.warn("[PJLogin] Server-side name validation failed");
    return null;
  }

  const emailCheck = validateEmail(email);
  if (!emailCheck.valid) {
    console.warn("[PJLogin] Server-side email validation failed");
    return null;
  }

  const normalizedEmail = normalizePJEmail(email);

  try {
    const { data, error } = await supabase
      .from("pj_users")
      .upsert({
        owner: getPjOwner(),
        email: normalizedEmail,
        user_name: name.trim(),
        last_seen_at: new Date().toISOString(),
      }, { onConflict: "email,owner" })
      .select("id");

    if (error) {
      console.error("[PJLogin] DB registration failed:", error.message);
      return null;
    }

    const id = data?.[0]?.id ?? null;
    console.log("[PJLogin] User registered:", { name, email: normalizedEmail, id });
    return id;
  } catch (e) {
    console.error("[PJLogin] Registration error:", e);
    return null;
  }
}

function finishPJLogin(
  name: string,
  email: string,
  userId: string,
  rememberMe: boolean,
  isNewProfile = false,
): PJUser {
  const normalizedEmail = normalizePJEmail(email);
  const now = Date.now();
  const session: PJUser = {
    name: name.trim(),
    email: normalizedEmail,
    userId,
    timestamp: now,
    loginAt: now,
    lastActivityAt: now,
    isNewProfile,
  };

  setGlobalUser(session.name, session.email, userId);
  saveStorage(session);
  setPJLoginPrefs({ rememberMe, lastEmail: rememberMe ? normalizedEmail : getPJLoginPrefs().lastEmail });

  window.dispatchEvent(new CustomEvent("pj-profile-updated", { detail: session }));
  window.dispatchEvent(new CustomEvent("pj-user-login", { detail: session }));
  return session;
}

// ─────────────────────────────────────────────────
// Local storage
// ─────────────────────────────────────────────────
function checkStorage(): PJUser | null {
  try {
    const raw = localStorage.getItem(PJ_STORAGE_KEY);
    if (!raw) return null;

    const data: PJUser = JSON.parse(raw);
    if (Date.now() - data.timestamp > SEVEN_DAYS_MS) {
      localStorage.removeItem(PJ_STORAGE_KEY);
      return null;
    }

    data.email = normalizePJEmail(data.email);
    const nameCheck = validateName(data.name);
    const emailCheck = validateEmail(data.email);
    if (!nameCheck.valid || !emailCheck.valid) {
      localStorage.removeItem(PJ_STORAGE_KEY);
      return null;
    }

    return data;
  } catch {
    localStorage.removeItem(PJ_STORAGE_KEY);
    return null;
  }
}

function saveStorage(user: PJUser): void {
  localStorage.setItem(PJ_STORAGE_KEY, JSON.stringify({
    ...user,
    email: normalizePJEmail(user.email),
  }));
}

export function getPJLoginPrefs(): PJLoginPrefs {
  try {
    const raw = localStorage.getItem(PJ_PREFS_KEY);
    if (!raw) return { rememberMe: false };
    const parsed = JSON.parse(raw) as PJLoginPrefs;
    return {
      rememberMe: Boolean(parsed.rememberMe),
      lastEmail: parsed.lastEmail ? normalizePJEmail(parsed.lastEmail) : undefined,
    };
  } catch {
    return { rememberMe: false };
  }
}

export function setPJLoginPrefs(prefs: PJLoginPrefs): void {
  localStorage.setItem(PJ_PREFS_KEY, JSON.stringify({
    rememberMe: Boolean(prefs.rememberMe),
    lastEmail: prefs.lastEmail ? normalizePJEmail(prefs.lastEmail) : undefined,
  }));
}

export function getPJStoredUser(): PJUser | null {
  return checkStorage();
}

export function clearPJNewProfileFlag(): void {
  const user = checkStorage();
  if (!user?.isNewProfile) return;
  delete user.isNewProfile;
  saveStorage(user);
}

export function touchPJLastActivity(): void {
  const user = checkStorage();
  if (!user) return;
  user.lastActivityAt = Date.now();
  saveStorage(user);
}

let _lastActivityTouchAt = 0;

/** Updates last-activity timestamp at most once every 30 seconds. */
export function touchPJLastActivityThrottled(): void {
  const now = Date.now();
  if (now - _lastActivityTouchAt < 30000) return;
  _lastActivityTouchAt = now;
  touchPJLastActivity();
}

/** Clears PJ session and all user-specific cached session data. */
export function clearPJSession(): void {
  clearAllAppSessionCaches();
  window.dispatchEvent(new CustomEvent("pj-user-logout"));
}

export async function updatePJProfileName(name: string): Promise<boolean> {
  const nameCheck = validateName(name);
  if (!nameCheck.valid) return false;

  const cleanName = name.trim();
  const user = checkStorage();
  const email = user?.email || (window as any).APP_USER?.email;
  if (!email) return false;

  const userId = await registerPJUser(cleanName, email);
  if (!userId) return false;

  const now = Date.now();
  const next: PJUser = {
    name: cleanName,
    email: normalizePJEmail(email),
    userId,
    timestamp: user?.timestamp ?? now,
    loginAt: user?.loginAt ?? now,
    lastActivityAt: now,
    isNewProfile: user?.isNewProfile,
  };
  setGlobalUser(cleanName, next.email, userId);
  saveStorage(next);
  window.dispatchEvent(new CustomEvent("pj-profile-updated", { detail: next }));
  return true;
}

// ─────────────────────────────────────────────────
// Set global APP_USER
// ─────────────────────────────────────────────────
function setGlobalUser(name: string, email: string, userId?: string): void {
  (window as any).APP_USER = {
    name,
    email: normalizePJEmail(email),
    userType: "user",
    role: "user",
    userId,
  };
  (window as any).APP_USER_DB_ID = userId;
}

export function showPJLoginScreen(): Promise<void> {
  return new Promise((resolve) => {
    const existing = document.getElementById("pj-login-overlay");
    if (existing) {
      resolve();
      return;
    }
    showPJLoginOverlay(resolve);
  });
}

// ─────────────────────────────────────────────────
// Main login init
// ─────────────────────────────────────────────────
export async function initPJLogin(): Promise<boolean> {
  const existing = checkStorage();
  if (existing) {
    const dbUser = await lookupPJUserByEmail(existing.email);
    if (!dbUser) {
      console.warn("[PJLogin] Stored session invalid — user not found:", existing.email);
      clearPJSession();
      await showPJLoginScreen();
      return Boolean((window as any).APP_USER?.email);
    }

    const userId = dbUser.id;
    const name = dbUser.user_name;
    setGlobalUser(name, dbUser.email, userId);

    const refreshed: PJUser = {
      ...existing,
      name,
      email: normalizePJEmail(dbUser.email),
      userId,
      lastActivityAt: Date.now(),
    };
    saveStorage(refreshed);
    touchPJLastActivity();

    console.log("[PJLogin] Validated session:", refreshed.email);
    window.dispatchEvent(new CustomEvent("pj-profile-updated", { detail: refreshed }));
    return true;
  }

  await showPJLoginScreen();
  return Boolean((window as any).APP_USER?.email);
}

// ─────────────────────────────────────────────────
// Login overlay — email-first multi-step flow
// ─────────────────────────────────────────────────
function showPJLoginOverlay(resolve: () => void): void {
  const prefs = getPJLoginPrefs();
  let step: LoginStep = "email";
  let pendingEmail = prefs.lastEmail || "";
  let existingUser: PJDbUser | null = null;
  let pendingAvatarDataUrl: string | null = null;

  const overlay = document.createElement("div");
  overlay.id = "pj-login-overlay";
  overlay.innerHTML = `
    <style>
      @keyframes pjLoginIn {
        from { opacity:0; transform:scale(.96) translateY(16px); }
        to   { opacity:1; transform:scale(1) translateY(0); }
      }
      #pj-login-overlay {
        position:fixed;inset:0;z-index:25000;
        display:flex;align-items:center;justify-content:center;
        font-family:'Inter',-apple-system,system-ui,sans-serif;
        background:rgba(250,250,250,.82);
        backdrop-filter:blur(14px);
        -webkit-backdrop-filter:blur(14px);
      }
      .pjl-card {
        width:min(400px,calc(100vw - 32px));
        padding:40px 28px;position:relative;z-index:1;
        background:#ffffff;
        border:1px solid rgba(29,36,43,.1);
        border-radius:24px;
        box-shadow:0 16px 48px rgba(0,0,0,.1);
        animation:pjLoginIn .5s cubic-bezier(.34,1.56,.64,1) forwards;
      }
      .pjl-icon {
        text-align:center;margin-bottom:12px;color:#1d242b;
        display:flex;justify-content:center;
      }
      .pjl-title {
        text-align:center;font-size:24px;font-weight:800;
        color:#1d242b;margin:0 0 6px;letter-spacing:-.5px;
      }
      .pjl-sub {
        text-align:center;font-size:13px;color:rgba(29,36,43,.65);
        margin:0 0 28px;line-height:1.45;
      }
      .pjl-welcome-name {
        text-align:center;font-size:22px;font-weight:800;
        color:#1d242b;margin:0 0 10px;line-height:1.3;
      }
      .pjl-email-display {
        text-align:center;font-size:14px;color:rgba(29,36,43,.7);
        margin:0 0 24px;word-break:break-all;
      }
      .pjl-email-display a {
        color:#2563eb;text-decoration:none;
      }
      .pjl-field { margin-bottom:4px; }
      .pjl-label {
        font-size:11px;font-weight:600;color:rgba(29,36,43,.55);
        text-transform:uppercase;letter-spacing:.8px;
        margin-bottom:8px;display:block;
      }
      .pjl-input {
        width:100%;padding:14px 16px;margin-bottom:4px;
        border-radius:14px;
        border:1px solid rgba(29,36,43,.12);
        background:#fafafa;
        color:#1d242b;font-size:14px;
        font-family:'Inter',system-ui,sans-serif;
        box-sizing:border-box;outline:none;
        transition:border-color .2s,background .2s,box-shadow .2s;
      }
      .pjl-input:focus {
        border-color:rgba(29,36,43,.28);
        background:#ffffff;
        box-shadow:0 0 0 3px rgba(29,36,43,.08);
      }
      .pjl-input.pjl-readonly,
      .pjl-input:read-only {
        background:#f1f5f9;color:rgba(29,36,43,.75);
        cursor:default;
      }
      .pjl-input.pjl-invalid {
        border-color:#b91c1c;
        background:#fff;
        box-shadow:0 0 0 3px rgba(185,28,28,.12);
      }
      .pjl-input::placeholder { color:rgba(29,36,43,.35); }
      .pjl-helper {
        font-size:11px;color:rgba(29,36,43,.45);
        margin:0 0 12px;line-height:1.35;
      }
      .pjl-field-error {
        color:#b91c1c;font-size:12px;
        margin:0 0 12px;min-height:0;line-height:1.35;
      }
      .pjl-field-error:not(:empty) { min-height:18px; }
      .pjl-btn {
        width:100%;padding:16px;margin-top:8px;
        border:none;border-radius:16px;
        background:#1d242b;
        color:#ffffff;font-size:15px;font-weight:700;
        cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;
        box-shadow:0 8px 24px rgba(29,36,43,.18);
        transition:transform .14s,box-shadow .14s,background .14s;
        display:flex;align-items:center;justify-content:center;gap:8px;
      }
      .pjl-btn:hover { background:#2a3540; }
      .pjl-btn:active { transform:scale(.97); }
      .pjl-btn:disabled { opacity:.6;cursor:not-allowed;transform:none; }
      .pjl-back-btn {
        width:100%;padding:12px;margin-top:8px;
        border:none;border-radius:12px;background:transparent;
        color:rgba(29,36,43,.55);font-size:13px;font-weight:600;
        cursor:pointer;font-family:'Inter',system-ui,sans-serif;
      }
      .pjl-back-btn:hover { color:#1d242b; }
      .pjl-error {
        color:#b91c1c;font-size:12px;text-align:center;
        margin-top:12px;min-height:18px;
      }
      .pjl-remember-row {
        display:flex;align-items:flex-start;gap:10px;
        margin:4px 0 16px;cursor:pointer;
      }
      .pjl-remember-row input {
        width:18px;height:18px;margin-top:2px;accent-color:#1d242b;cursor:pointer;
      }
      .pjl-remember-text {
        font-size:12px;color:rgba(29,36,43,.6);line-height:1.4;
      }
      .pjl-remember-text strong {
        display:block;color:rgba(29,36,43,.75);font-weight:600;margin-bottom:2px;
      }
      .pjl-avatar-row {
        display:flex;align-items:center;gap:14px;margin-bottom:16px;
      }
      .pjl-avatar-preview {
        width:56px;height:56px;border-radius:999px;
        background:linear-gradient(145deg,#1d242b,#3d4a56);
        color:#fff;font-size:18px;font-weight:700;
        display:flex;align-items:center;justify-content:center;
        overflow:hidden;flex-shrink:0;
      }
      .pjl-avatar-preview img {
        width:100%;height:100%;object-fit:cover;
      }
      .pjl-avatar-actions {
        display:flex;flex-direction:column;gap:6px;flex:1;
      }
      .pjl-avatar-btn {
        padding:10px 14px;border-radius:12px;
        border:1px solid rgba(29,36,43,.12);background:#fafafa;
        color:#1d242b;font-size:13px;font-weight:600;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pjl-avatar-btn--ghost {
        background:transparent;border-color:transparent;
        color:rgba(29,36,43,.55);padding:6px 0;
      }
    </style>

    <div class="pjl-card" id="pjl-card"></div>
  `;

  document.body.appendChild(overlay);
  const card = overlay.querySelector("#pjl-card") as HTMLDivElement;

  const escapeHtml = (text: string) => String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  const getInitials = (name: string, email: string): string => {
    const source = (name || email || "?").trim();
    const parts = source.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return source.slice(0, 2).toUpperCase();
  };

  const closeOverlay = () => {
    overlay.style.opacity = "0";
    overlay.style.transition = "opacity .35s ease";
    setTimeout(() => overlay.remove(), 400);
    resolve();
  };

  const renderStep = () => {
    if (step === "email") {
      card.innerHTML = `
        <div class="pjl-icon"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#1D242B" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6M9 16h4"/></svg></div>
        <h2 class="pjl-title">Welcome to SpaceCheck XR</h2>
        <p class="pjl-sub">Enter your email to continue</p>
        <div class="pjl-field">
          <label class="pjl-label" for="pjl-email">Email Address</label>
          <input id="pjl-email" class="pjl-input" type="email" placeholder="Enter your email" autocomplete="email" value="${escapeHtml(pendingEmail)}" />
          <p class="pjl-helper">Example: john@gmail.com</p>
          <p class="pjl-field-error" id="pjl-email-error" role="alert"></p>
        </div>
        <label class="pjl-remember-row" for="pjl-remember">
          <input type="checkbox" id="pjl-remember" ${prefs.rememberMe ? "checked" : ""} />
          <span class="pjl-remember-text">
            <strong>Remember me on this device</strong>
            Saves your email for faster sign-in. You will always choose your account after signing out.
          </span>
        </label>
        <button class="pjl-btn" id="pjl-submit" type="button">
          <span id="pjl-btn-label">Continue ${CONTINUE_ARROW}</span>
        </button>
        <div class="pjl-error" id="pjl-error"></div>
      `;
      bindEmailStep();
      return;
    }

    if (step === "welcome-back" && existingUser) {
      const safeEmail = escapeHtml(normalizePJEmail(pendingEmail));
      card.innerHTML = `
        <div class="pjl-icon"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#1D242B" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></div>
        <h2 class="pjl-welcome-name">Welcome Back, ${safeEmail} 👋</h2>
        <button class="pjl-btn" id="pjl-submit" type="button">
          <span id="pjl-btn-label">Continue ${CONTINUE_ARROW}</span>
        </button>
        <button class="pjl-back-btn" id="pjl-back" type="button">Use a different email</button>
        <div class="pjl-error" id="pjl-error"></div>
      `;
      bindWelcomeBackStep();
      return;
    }

  };

  const bindEmailStep = () => {
    const emailEl = card.querySelector("#pjl-email") as HTMLInputElement;
    const btn = card.querySelector("#pjl-submit") as HTMLButtonElement;
    const btnLabel = card.querySelector("#pjl-btn-label") as HTMLSpanElement;
    const errorEl = card.querySelector("#pjl-error") as HTMLDivElement;
    const emailErrorEl = card.querySelector("#pjl-email-error") as HTMLParagraphElement;
    const rememberEl = card.querySelector("#pjl-remember") as HTMLInputElement;

    const setFieldError = (input: HTMLInputElement, errorParagraph: HTMLParagraphElement, message: string) => {
      input.classList.add("pjl-invalid");
      errorParagraph.textContent = message;
    };

    const clearFieldError = (input: HTMLInputElement, errorParagraph: HTMLParagraphElement) => {
      input.classList.remove("pjl-invalid");
      errorParagraph.textContent = "";
    };

    const submit = async () => {
      errorEl.textContent = "";
      const emailCheck = validateEmail(emailEl.value);
      if (!emailCheck.valid) {
        setFieldError(emailEl, emailErrorEl, EMAIL_VALIDATION_MESSAGE);
        scrollToAndFocusField(emailEl);
        return;
      }

      pendingEmail = normalizePJEmail(emailEl.value);
      btn.disabled = true;
      btnLabel.textContent = "Checking…";
      prefs.rememberMe = rememberEl.checked;
      setPJLoginPrefs({ rememberMe: prefs.rememberMe, lastEmail: pendingEmail });

      try {
        btnLabel.textContent = "Signing in…";
        const session = await resolvePJUserSession(pendingEmail);
        if (!session) {
          errorEl.textContent = "Something went wrong. Please try again.";
          btn.disabled = false;
          btnLabel.innerHTML = `Continue ${CONTINUE_ARROW}`;
          return;
        }

        finishPJLogin(session.name, pendingEmail, session.id, prefs.rememberMe, session.isNew);
        console.log(
          session.isNew
            ? "[PJLogin] New account created:"
            : "[PJLogin] Existing account opened:",
          pendingEmail,
        );
        closeOverlay();
      } catch {
        errorEl.textContent = "Something went wrong. Please try again.";
        btn.disabled = false;
        btnLabel.innerHTML = `Continue ${CONTINUE_ARROW}`;
      }
    };

    btn.addEventListener("click", submit);
    emailEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") submit();
    });
    emailEl.addEventListener("blur", () => {
      const result = validateEmail(emailEl.value);
      if (result.valid) clearFieldError(emailEl, emailErrorEl);
      else if (emailEl.value.trim()) setFieldError(emailEl, emailErrorEl, EMAIL_VALIDATION_MESSAGE);
      else clearFieldError(emailEl, emailErrorEl);
    });
  };

  const bindWelcomeBackStep = () => {
    const btn = card.querySelector("#pjl-submit") as HTMLButtonElement;
    const btnLabel = card.querySelector("#pjl-btn-label") as HTMLSpanElement;
    const errorEl = card.querySelector("#pjl-error") as HTMLDivElement;
    const backBtn = card.querySelector("#pjl-back") as HTMLButtonElement;

    backBtn.addEventListener("click", () => {
      step = "email";
      existingUser = null;
      renderStep();
    });

    btn.addEventListener("click", async () => {
      btn.disabled = true;
      btnLabel.textContent = "Signing in…";
      errorEl.textContent = "";

      const session = await resolvePJUserSession(pendingEmail);
      if (!session) {
        errorEl.textContent = "Something went wrong. Please try again.";
        btn.disabled = false;
        btnLabel.innerHTML = `Continue ${CONTINUE_ARROW}`;
        return;
      }

      finishPJLogin(session.name, pendingEmail, session.id, prefs.rememberMe, session.isNew);
      console.log("[PJLogin] Account opened:", pendingEmail);
      closeOverlay();
    });
  };

  renderStep();
}
