// ═══════════════════════════════════════════════════════════════
// PJ PROFILE — account menu, edit name, logout (POIS Journey app)
// Mattercraft entry: /src/Profile.ts
// ═══════════════════════════════════════════════════════════════

import {
  clearPJSession,
  fetchPJUserStats,
  getPJProfileAvatar,
  getPJStoredUser,
  touchPJLastActivity,
  type PJUser,
  type PJUserStats,
} from "./auth/pjLogin";
import { formatPdfCapturedAt } from "./utils/timezone";
import { disposePoisJourneyManager } from "./components/PoisJourneyManager";
import { disposePoisJourneyUI } from "./components/PoisJourneyUI";

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getInitials(email: string): string {
  const source = (email || "?").trim();
  const local = source.split("@")[0] || source;
  return local.slice(0, 2).toUpperCase();
}

function formatTs(ts?: number): string {
  if (!ts) return "—";
  return formatPdfCapturedAt(ts) || "—";
}

export class PJProfileUI {
  private _profileBtn: HTMLButtonElement | null = null;
  private _sheet: HTMLDivElement | null = null;
  private _backdrop: HTMLDivElement | null = null;
  private _sheetOpen = false;
  private _confirmDialog: HTMLDivElement | null = null;
  private _profileStats: PJUserStats | null = null;
  private _statsLoading = false;

  init(): void {
    this._injectStyles();
    this._createProfileButton();
    touchPJLastActivity();

    window.addEventListener("pj-profile-updated", () => {
      this._profileStats = null;
      if (this._sheet) this._renderSheetContent();
    });

    window.addEventListener("pj-user-logout", () => {
      this._closeSheet();
      this._hideButton();
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") touchPJLastActivity();
    });
  }

  private _injectStyles(): void {
    if (document.getElementById("pj-profile-styles")) return;
    const s = document.createElement("style");
    s.id = "pj-profile-styles";
    s.textContent = `
      #pj-profile-btn {
        position:fixed;top:max(12px, env(safe-area-inset-top));
        right:max(12px, env(safe-area-inset-right));
        z-index:11150;
        width:44px;height:44px;min-width:44px;min-height:44px;
        border-radius:999px;border:1px solid rgba(255,255,255,.35);
        background:rgba(15,23,42,.72);color:#fff;
        display:flex;align-items:center;justify-content:center;
        cursor:pointer;backdrop-filter:blur(10px);
        box-shadow:0 4px 16px rgba(0,0,0,.28);
        transition:transform .14s,background .14s;
        font-family:'Inter',system-ui,sans-serif;
      }
      #pj-profile-btn:hover { background:rgba(29,36,43,.88); }
      #pj-profile-btn:active { transform:scale(.94); }
      #pj-profile-btn.pj-hidden { display:none !important; }

      .pj-profile-backdrop {
        position:fixed;inset:0;z-index:24000;
        background:rgba(0,0,0,.45);
        opacity:0;pointer-events:none;
        transition:opacity .28s ease;
      }
      .pj-profile-backdrop.pj-visible {
        opacity:1;pointer-events:auto;
      }

      .pj-profile-sheet {
        position:fixed;left:0;right:0;bottom:0;z-index:24010;
        max-height:min(88vh, 640px);
        background:#fff;
        border-radius:20px 20px 0 0;
        box-shadow:0 -12px 40px rgba(0,0,0,.18);
        transform:translateY(100%);
        transition:transform .32s cubic-bezier(.22,1,.36,1);
        font-family:'Inter',system-ui,sans-serif;
        display:flex;flex-direction:column;
        padding-bottom:max(16px, env(safe-area-inset-bottom));
      }
      .pj-profile-sheet.pj-visible { transform:translateY(0); }

      .pj-profile-handle-row {
        display:flex;align-items:center;justify-content:space-between;
        padding:10px 16px 4px;gap:12px;
      }
      .pj-profile-sheet-title {
        margin:0;font-size:15px;font-weight:700;color:#1d242b;
      }
      .pj-profile-close-btn {
        width:44px;height:44px;min-width:44px;min-height:44px;
        border:none;border-radius:999px;background:#f0f0f0;
        color:#1d242b;font-size:22px;line-height:1;cursor:pointer;
        display:flex;align-items:center;justify-content:center;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-profile-close-btn:active { transform:scale(.94); }
      .pj-profile-handle {
        width:40px;height:4px;border-radius:999px;
        background:rgba(29,36,43,.15);
        position:absolute;left:50%;top:10px;transform:translateX(-50%);
      }

      .pj-profile-sheet-inner {
        overflow-y:auto;padding:8px 20px 20px;
      }

      .pj-profile-hero {
        text-align:center;padding:8px 0 18px;
      }
      .pj-profile-avatar {
        width:64px;height:64px;border-radius:999px;
        margin:0 auto 12px;
        background:linear-gradient(145deg,#1d242b,#3d4a56);
        color:#fff;font-size:22px;font-weight:700;
        display:flex;align-items:center;justify-content:center;
        letter-spacing:.02em;
      }
      .pj-profile-hero-name {
        margin:0 0 4px;font-size:20px;font-weight:800;color:#1d242b;
      }
      .pj-profile-hero-email {
        margin:0;font-size:13px;color:rgba(29,36,43,.55);
        word-break:break-all;
      }
      .pj-profile-hero-email.pj-readonly-note {
        font-size:11px;color:rgba(29,36,43,.45);margin-top:8px;
      }
      .pj-profile-avatar img {
        width:100%;height:100%;object-fit:cover;border-radius:999px;
      }

      .pj-profile-card {
        background:#fafafa;border:1px solid rgba(29,36,43,.08);
        border-radius:16px;padding:14px 16px;margin-bottom:14px;
      }
      .pj-profile-card-title {
        margin:0 0 12px;font-size:11px;font-weight:700;
        text-transform:uppercase;letter-spacing:.7px;
        color:rgba(29,36,43,.45);
      }
      .pj-profile-row {
        display:flex;flex-direction:column;gap:3px;
        margin-bottom:12px;
      }
      .pj-profile-row:last-child { margin-bottom:0; }
      .pj-profile-row-label {
        font-size:11px;font-weight:600;color:rgba(29,36,43,.45);
        text-transform:uppercase;letter-spacing:.5px;
      }
      .pj-profile-row-value {
        font-size:14px;color:#1d242b;line-height:1.35;
      }

      .pj-profile-edit-input {
        width:100%;padding:12px 14px;border-radius:12px;
        border:1px solid rgba(29,36,43,.14);background:#fff;
        font-size:14px;font-family:'Inter',system-ui,sans-serif;
        box-sizing:border-box;margin-top:4px;
      }
      .pj-profile-edit-input.pj-invalid {
        border-color:#b91c1c;
      }
      .pj-profile-edit-error {
        color:#b91c1c;font-size:12px;margin-top:6px;min-height:0;
      }
      .pj-profile-edit-actions {
        display:flex;gap:10px;margin-top:12px;
      }
      .pj-profile-btn-secondary,
      .pj-profile-btn-primary {
        flex:1;min-height:44px;border-radius:12px;
        font-size:14px;font-weight:700;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;border:none;
      }
      .pj-profile-btn-secondary {
        background:#f0f0f0;color:#1d242b;
      }
      .pj-profile-btn-primary {
        background:#1d242b;color:#fff;
      }

      .pj-profile-action-list {
        display:flex;flex-direction:column;gap:10px;
      }
      .pj-profile-action-btn {
        width:100%;min-height:48px;border-radius:14px;
        border:1px solid rgba(29,36,43,.1);
        background:#fff;color:#1d242b;
        font-size:14px;font-weight:600;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;
        display:flex;align-items:center;justify-content:center;gap:8px;
      }
      .pj-profile-action-btn--logout {
        border-color:rgba(239,68,68,.25);
        color:#b91c1c;background:#fef2f2;
      }

      .pj-logout-dialog-backdrop {
        position:fixed;inset:0;z-index:26000;
        background:rgba(0,0,0,.5);
        display:flex;align-items:center;justify-content:center;
        padding:20px;
      }
      .pj-logout-dialog {
        width:min(340px, 100%);
        background:#fff;border-radius:20px;
        padding:24px 20px 18px;
        box-shadow:0 20px 50px rgba(0,0,0,.2);
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-logout-dialog h3 {
        margin:0 0 8px;font-size:18px;font-weight:800;color:#1d242b;
      }
      .pj-logout-dialog p {
        margin:0 0 20px;font-size:14px;line-height:1.45;
        color:rgba(29,36,43,.65);
      }
      .pj-logout-dialog-actions {
        display:flex;gap:10px;
      }
      .pj-logout-dialog-actions button {
        flex:1;min-height:44px;border-radius:12px;
        font-size:14px;font-weight:700;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;border:none;
      }
      .pj-logout-cancel { background:#f0f0f0;color:#1d242b; }
      .pj-logout-confirm { background:#b91c1c;color:#fff; }
    `;
    document.head.appendChild(s);
  }

  private _createProfileButton(): void {
    if (document.getElementById("pj-profile-btn")) return;

    const btn = document.createElement("button");
    btn.id = "pj-profile-btn";
    btn.type = "button";
    btn.setAttribute("aria-label", "Account and settings");
    btn.innerHTML = `
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
        <circle cx="12" cy="7" r="4"></circle>
      </svg>
    `;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      touchPJLastActivity();
      this._openSheet();
    });

    document.body.appendChild(btn);
    this._profileBtn = btn;
  }

  private _hideButton(): void {
    this._profileBtn?.classList.add("pj-hidden");
  }

  private _getUser(): PJUser | null {
    return getPJStoredUser();
  }

  private _openSheet(): void {
    if (!this._getUser()) return;
    if (this._sheetOpen && this._sheet) return;

    this._profileStats = null;
    this._statsLoading = false;

    const backdrop = document.createElement("div");
    backdrop.className = "pj-profile-backdrop";

    const sheet = document.createElement("div");
    sheet.className = "pj-profile-sheet";
    sheet.innerHTML = `
      <div class="pj-profile-handle-row">
        <div class="pj-profile-handle" aria-hidden="true"></div>
        <h2 class="pj-profile-sheet-title">Account</h2>
        <button type="button" class="pj-profile-close-btn" id="pj-profile-close-btn" aria-label="Close">×</button>
      </div>
      <div class="pj-profile-sheet-inner" id="pj-profile-sheet-inner"></div>
    `;

    sheet.addEventListener("click", (e) => e.stopPropagation());

    document.body.appendChild(backdrop);
    document.body.appendChild(sheet);
    this._sheet = sheet;
    this._backdrop = backdrop;
    this._sheetOpen = true;

    sheet.querySelector("#pj-profile-close-btn")?.addEventListener("click", () => {
      this._closeSheet();
    });

    requestAnimationFrame(() => {
      backdrop.classList.add("pj-visible");
      sheet.classList.add("pj-visible");
    });

    this._renderSheetContent();

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) this._closeSheet();
    });
  }

  private _closeSheet(): void {
    if (!this._sheetOpen) return;

    const sheet = this._sheet;
    const backdrop = this._backdrop;
    this._sheetOpen = false;
    this._sheet = null;
    this._backdrop = null;

    sheet?.classList.remove("pj-visible");
    backdrop?.classList.remove("pj-visible");
    setTimeout(() => {
      sheet?.remove();
      backdrop?.remove();
    }, 280);
  }

  private _renderAvatarHtml(user: PJUser, initials: string): string {
    const avatar = getPJProfileAvatar(user.email);
    if (avatar) {
      return `<div class="pj-profile-avatar" aria-hidden="true"><img src="${escapeHtml(avatar)}" alt="" /></div>`;
    }
    return `<div class="pj-profile-avatar" aria-hidden="true">${initials}</div>`;
  }

  private async _loadProfileStats(email: string): Promise<void> {
    this._statsLoading = true;
    this._profileStats = await fetchPJUserStats(email);
    this._statsLoading = false;
    if (this._sheetOpen) this._renderSheetContent();
  }

  private _renderSheetContent(): void {
    const inner = document.getElementById("pj-profile-sheet-inner");
    const user = this._getUser();
    if (!inner || !user) return;

    const initials = getInitials(user.email);
    const safeEmail = escapeHtml(user.email);
    const avatarHtml = this._renderAvatarHtml(user, initials);

    if (!this._profileStats && !this._statsLoading) {
      void this._loadProfileStats(user.email);
    }

    const dateJoined = this._profileStats?.dateJoined ?? (this._statsLoading ? "Loading…" : "—");
    const reportsCreated = this._profileStats
      ? String(this._profileStats.reportsCreated)
      : (this._statsLoading ? "Loading…" : "—");

    inner.innerHTML = `
      <div class="pj-profile-hero">
        ${avatarHtml}
        <h2 class="pj-profile-hero-name">${safeEmail}</h2>
      </div>

      <div class="pj-profile-card">
        <p class="pj-profile-card-title">Account</p>
        <div class="pj-profile-row">
          <span class="pj-profile-row-label">Email Address</span>
          <span class="pj-profile-row-value">${safeEmail}</span>
        </div>
        <div class="pj-profile-row">
          <span class="pj-profile-row-label">Date Joined</span>
          <span class="pj-profile-row-value">${escapeHtml(dateJoined)}</span>
        </div>
        <div class="pj-profile-row">
          <span class="pj-profile-row-label">Reports Created</span>
          <span class="pj-profile-row-value">${escapeHtml(reportsCreated)}</span>
        </div>
        <div class="pj-profile-row">
          <span class="pj-profile-row-label">Last Login</span>
          <span class="pj-profile-row-value">${formatTs(user.loginAt ?? user.timestamp)}</span>
        </div>
      </div>

      <div class="pj-profile-action-list">
        <button type="button" class="pj-profile-action-btn pj-profile-action-btn--logout" id="pj-profile-logout-btn">
          Logout
        </button>
      </div>
    `;

    document.getElementById("pj-profile-logout-btn")?.addEventListener("click", () => {
      this._showLogoutConfirm();
    });
  }

  private _showLogoutConfirm(): void {
    this._confirmDialog?.remove();

    const backdrop = document.createElement("div");
    backdrop.className = "pj-logout-dialog-backdrop";
    backdrop.innerHTML = `
      <div class="pj-logout-dialog" role="dialog" aria-modal="true" aria-labelledby="pj-logout-title">
        <h3 id="pj-logout-title">Logout</h3>
        <p>Are you sure you want to logout? You will return to the email sign-in screen.</p>
        <div class="pj-logout-dialog-actions">
          <button type="button" class="pj-logout-cancel" id="pj-logout-cancel">Cancel</button>
          <button type="button" class="pj-logout-confirm" id="pj-logout-confirm">Logout</button>
        </div>
      </div>
    `;

    const dialog = backdrop.querySelector(".pj-logout-dialog");
    dialog?.addEventListener("click", (e) => e.stopPropagation());

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.remove();
    });

    backdrop.querySelector("#pj-logout-cancel")?.addEventListener("click", () => {
      backdrop.remove();
      this._confirmDialog = null;
    });

    backdrop.querySelector("#pj-logout-confirm")?.addEventListener("click", () => {
      this._performLogout();
    });

    document.body.appendChild(backdrop);
    this._confirmDialog = backdrop;
  }

  private _performLogout(): void {
    this._confirmDialog?.remove();
    this._confirmDialog = null;
    this._closeSheet();

    clearPJSession();
    disposePoisJourneyManager();
    disposePoisJourneyUI();
    disposePJProfileUI();

    if (window.history && "replaceState" in window.history) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }

    window.location.reload();
  }

  dispose(): void {
    this._closeSheet();
    this._confirmDialog?.remove();
    this._profileBtn?.remove();
    this._profileBtn = null;
    document.getElementById("pj-profile-styles")?.remove();
  }
}

let _profileInstance: PJProfileUI | null = null;

export function initPJProfileUI(): PJProfileUI {
  if (!_profileInstance) {
    _profileInstance = new PJProfileUI();
    _profileInstance.init();
    console.log("[PJProfileUI] Initialized");
  }
  return _profileInstance;
}

export function disposePJProfileUI(): void {
  _profileInstance?.dispose();
  _profileInstance = null;
}
