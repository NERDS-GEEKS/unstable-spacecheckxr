// ═══════════════════════════════════════════════════════════════
// COMPLAINT UI
// Customer:  FAB → nearby list → select → navigate → 2 m confirm → save
// Staff:     FAB (with open-count badge) → complaint inbox → navigate to asset
// ═══════════════════════════════════════════════════════════════

import { supabase } from "../data/supabaseClient";
import wsClient from "../websocket/WebSocketClient";

// ─────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────
interface ElectronicAsset {
  id: string;
  room_part: string;
  room_name: string;
  asset_name: string;
  sl_no: number;
  pos_x: number;
  pos_y: number;
  pos_z: number;
  is_active: boolean;
}

interface NearbyAsset extends ElectronicAsset {
  distance: number;
}

interface Complaint {
  id: string;
  asset_name: string;
  sl_no: number;
  room_name: string;
  room_part: string;
  user_name: string;
  user_email: string;
  asset_pos_x: number | null;
  asset_pos_y: number | null;
  asset_pos_z: number | null;
  status: string;
  created_at: string;
}

// ─────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────
function euclidean(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  return Math.sqrt((ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2);
}
function getCameraPos() {
  const c = (window as any).cameraWorldPos;
  return { x: Number(c?.x ?? 0), y: Number(c?.y ?? 0), z: Number(c?.z ?? 0) };
}
function getUserType(): 'staff' | 'customer' {
  return (window as any).APP_USER?.userType === 'staff' ? 'staff' : 'customer';
}

/** Activates the shared DistanceCalculator pill for complaint navigation */
function notifyDistanceCalculator(id: string, displayName: string): void {
  try {
    // Register a temporary dynamic destination so setTarget() finds it
    const dc = (window as any).DistanceCalculator;
    if (!dc || typeof dc.setTarget !== 'function') return;

    // Patch the name on the target if it already exists, or let setTarget build it
    // from globalX/Y/Z (same mechanism as "room-*" destinations)
    (window as any).globalShopName = displayName;
    dc.setTarget(id);
  } catch (e) {
    console.warn("[ComplaintUI] Could not notify DistanceCalculator:", e);
  }
}

/** Stops the shared DistanceCalculator pill */
function clearDistanceCalculator(): void {
  try {
    const dc = (window as any).DistanceCalculator;
    if (dc && typeof dc.clearTarget === 'function') dc.clearTarget();
  } catch (e) {
    console.warn("[ComplaintUI] Could not clear DistanceCalculator:", e);
  }
}
function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "Just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

const NEARBY_RADIUS_M = 10;
const CONFIRM_RADIUS_M = 2;

// Uses the "room-*" prefix so DistanceCalculator reads globalX/Y/Z automatically
const COMPLAINT_NAV_ID = "room-complaint-asset";

// ═══════════════════════════════════════════════════════════════
export class ComplaintUI {
  /** Unused: FAB actions are in FABMenu (fab-complaint-click / fab-logout-click). Kept for optional hide/show of menu item. */
  private _fab: HTMLButtonElement | null = null;
  private _logoutFab: HTMLButtonElement | null = null;
  private _badge: HTMLSpanElement | null = null;
  private _overlay: HTMLDivElement | null = null;
  private _isOpen = false;

  // Customer flow
  private _state: 'LIST' | 'NAVIGATING' | 'CONFIRMING' | 'SUBMITTED' = 'LIST';
  private _selectedAsset: NearbyAsset | null = null;
  private _proximityRaf: number | null = null;
  private _navBanner: HTMLDivElement | null = null;

  // Staff badge polling
  private _pollTimer: number | null = null;
  private _openCount = 0;

  // WebSocket listener callbacks (stored for cleanup)
  private _onWsComplaintCreated: (() => void) | null = null;
  private _onWsComplaintResolved: (() => void) | null = null;

  constructor() {
    this._injectStyles();
    this._setupFABListeners();

    if (getUserType() === 'staff') {
      // Initial badge fetch + real-time WebSocket listeners
      this._refreshBadge();
      this._setupWebSocketListeners();
    }
  }

  private _setupFABListeners(): void {
    window.addEventListener('fab-complaint-click', () => this._open());
    window.addEventListener('fab-logout-click', () => this._showLogoutConfirm());
    
    // Add badge to the new FAB menu button if staff
    if (getUserType() === 'staff') {
      // Defer slightly to ensure FABMenu is built
      setTimeout(() => {
        const btn = document.getElementById("fab-btn-complaint") as HTMLElement | null;
        if (btn) {
          const badge = document.createElement("span");
          badge.className = "complaint-badge hidden";
          // Override position logic so it naturally sits top-right of the sub-button icon
          badge.style.top = "-4px";
          badge.style.right = "-4px";
          
          const iconBtn = btn.querySelector('.fab-sub-btn') as HTMLElement | null;
          if (iconBtn) {
            iconBtn.style.position = "relative";
            iconBtn.appendChild(badge);
          } else {
            btn.style.position = "relative";
            btn.appendChild(badge);
          }
          this._badge = badge;
          this._refreshBadge(); // Trigger a render
        }
      }, 500);
    }
  }

  private _showLogoutConfirm(): void {
    document.getElementById("logout-confirm-overlay")?.remove();

    const appUser = (window as any).APP_USER;
    const name = appUser?.name || "User";
    const email = appUser?.email || "";
    const userType = appUser?.userType || "customer";

    const overlay = document.createElement("div");
    overlay.id = "logout-confirm-overlay";
    overlay.className = "logout-confirm-overlay";
    overlay.innerHTML = `
      <div class="logout-confirm-card">
        <h3 class="lc-title">Log out?</h3>
        <p class="lc-sub">You'll need to sign in again to continue</p>
        <div class="lc-user">
          ${userType === 'staff' ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-2px"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg> Staff' : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-2px"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg> Customer'} &nbsp;·&nbsp;
          <strong>${name}</strong><br/>
          <span style="font-size:11px;">${email}</span>
        </div>
        <div class="lc-actions">
          <button class="lc-btn lc-cancel" id="lc-cancel">Cancel</button>
          <button class="lc-btn lc-confirm" id="lc-confirm">Log out</button>
        </div>
      </div>`;

    overlay.querySelector("#lc-cancel")?.addEventListener("click", () => overlay.remove());
    overlay.querySelector("#lc-confirm")?.addEventListener("click", () => {
      overlay.remove();
      this._performLogout();
    });

    document.body.appendChild(overlay);
  }

  private _performLogout(): void {
    // Clear auth storage
    try { localStorage.removeItem("navme_auth_data"); } catch { /* ignore */ }

    // Clear APP_USER
    (window as any).APP_USER = undefined;
    (window as any).APP_USER_DB_ID = undefined;

    // Clear navigation state
    (window as any).globalX = 0;
    (window as any).globalY = 0;
    (window as any).globalZ = 0;
    clearDistanceCalculator();

    console.log("[ComplaintUI] User logged out, reloading…");

    // Reload to trigger auth screen fresh
    window.location.reload();
  }

  // ═══════════════════════════════════════════════
  // Staff: badge polling
  // ═══════════════════════════════════════════════
  private async _refreshBadge(): Promise<void> {
    try {
      const { data } = await supabase.from("ar_complaints").select("id");
      const open = (data || []).filter((c: any) => c.status === 'OPEN').length;
      this._openCount = open;
      if (this._badge) {
        if (open > 0) {
          this._badge.textContent = String(open > 99 ? '99+' : open);
          this._badge.classList.remove("hidden");
        } else {
          this._badge.classList.add("hidden");
        }
      }
    } catch { /* silently ignore */ }
  }

  private _setupWebSocketListeners(): void {
    this._onWsComplaintCreated = () => {
      console.log("[ComplaintUI] WS complaint-created → refreshing");
      this._refreshBadge();
      // If staff panel is currently open, reload the complaints list
      if (this._isOpen && document.getElementById("staff-complaints-list")) {
        this._loadStaffComplaints();
      }
    };
    this._onWsComplaintResolved = () => {
      console.log("[ComplaintUI] WS complaint-resolved → refreshing");
      this._refreshBadge();
      if (this._isOpen && document.getElementById("staff-complaints-list")) {
        this._loadStaffComplaints();
      }
    };

    wsClient.on("complaint-created", this._onWsComplaintCreated);
    wsClient.on("complaint-resolved", this._onWsComplaintResolved);
  }

  // ═══════════════════════════════════════════════
  // Open dispatcher
  // ═══════════════════════════════════════════════
  private _open(): void {
    if (this._isOpen) return;
    this._isOpen = true;
    if (this._fab) this._fab.classList.add("hidden");

    if (getUserType() === 'staff') {
      this._openStaffPanel();
    } else {
      this._openCustomerPanel();
    }
  }

  private _close(): void {
    this._stopProximityWatch();
    this._removeNavBanner();
    this._overlay?.remove();
    this._overlay = null;
    this._isOpen = false;
    this._state = 'LIST';
    this._selectedAsset = null;
    if (this._fab) this._fab.classList.remove("hidden");
  }

  // ═══════════════════════════════════════════════
  // ──────────────────────────────────────────────
  //  STAFF VIEW
  // ──────────────────────────────────────────────
  // ═══════════════════════════════════════════════
  private async _openStaffPanel(): Promise<void> {
    const overlay = document.createElement("div");
    overlay.className = "complaint-overlay";
    overlay.innerHTML = `
      <div class="complaint-panel animate-float-in">
        <div class="complaint-header">
          <h3 class="complaint-title staff-title">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/>
            </svg>
            Complaint Inbox
            <span id="staff-count-badge" class="staff-count-badge"></span>
          </h3>
          <button class="complaint-close-btn" id="close-complaint">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"
                 stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
        <p class="complaint-subtitle">All open complaints in your building</p>
        <div id="staff-complaints-list" class="complaint-assets-list">
          <div class="complaint-loading">
            <div class="complaint-spinner staff-spinner"></div>
            <span>Loading complaints…</span>
          </div>
        </div>
      </div>`;

    overlay.addEventListener("click", (e) => { if (e.target === overlay) this._close(); });
    overlay.querySelector("#close-complaint")?.addEventListener("click", () => this._close());

    document.body.appendChild(overlay);
    this._overlay = overlay;

    await this._loadStaffComplaints();
  }

  private async _loadStaffComplaints(): Promise<void> {
    const container = document.getElementById("staff-complaints-list");
    const countBadge = document.getElementById("staff-count-badge");
    if (!container) return;

    try {
      const { data, error } = await supabase
        .from("ar_complaints")
        .select("*");

      if (error) throw new Error(error.message);

      const all: Complaint[] = (data || []) as Complaint[];
      const open = all.filter(c => c.status === 'OPEN');
      const resolved = all.filter(c => c.status !== 'OPEN');

      if (countBadge) {
        countBadge.textContent = open.length > 0 ? String(open.length) : '';
        countBadge.className = open.length > 0 ? 'staff-count-badge' : 'staff-count-badge hidden';
      }

      if (all.length === 0) {
        container.innerHTML = `
          <div class="complaint-empty">
            <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor"
                 stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="opacity:.35;color:#4ade80">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
              <polyline points="22 4 12 14.01 9 11.01"/>
            </svg>
            <p>No complaints</p>
            <span class="complaint-hint">All clear! No issues reported.</span>
          </div>`;
        return;
      }

      let html = '';

      if (open.length > 0) {
        html += `<div class="staff-section-header open-header"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-2px;margin-right:4px"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/></svg> Open (${open.length})</div>`;
        for (const c of open) html += this._buildComplaintCard(c, false);
      }
      if (resolved.length > 0) {
        html += `<div class="staff-section-header resolved-header"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-2px;margin-right:4px"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="M22 4 12 14.01l-3-3"/></svg> Resolved (${resolved.length})</div>`;
        for (const c of resolved) html += this._buildComplaintCard(c, true);
      }

      container.innerHTML = html;

      // Wire up navigate buttons
      container.querySelectorAll(".staff-navigate-btn[data-cx]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const el = btn as HTMLElement;
          const x = parseFloat(el.dataset.cx || '0');
          const y = parseFloat(el.dataset.cy || '0');
          const z = parseFloat(el.dataset.cz || '0');
          const name = el.dataset.name || 'Equipment';
          this._staffNavigateTo(x, y, z, name);
        });
      });

      // Wire up resolve buttons
      container.querySelectorAll(".staff-resolve-btn[data-id]").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          const id = (btn as HTMLElement).dataset.id!;
          await this._resolveComplaint(id, btn as HTMLButtonElement);
        });
      });

    } catch (err: any) {
      console.error("[Complaint/Staff] Load failed:", err);
      container.innerHTML = `<div class="complaint-empty"><p>Failed to load complaints</p><span class="complaint-hint">${err.message}</span></div>`;
    }
  }

  private _buildComplaintCard(c: Complaint, resolved: boolean): string {
    const hasPos = c.asset_pos_x != null && c.asset_pos_y != null && c.asset_pos_z != null;
    const ts = timeAgo(c.created_at);
    const statusClass = resolved ? 'status-resolved' : 'status-open';
    const statusLabel = resolved ? 'Resolved' : 'Open';

    return `
      <div class="staff-card ${resolved ? 'staff-card-resolved' : ''}">
        <div class="staff-card-top">
          <div class="staff-card-title-row">
            <span class="staff-asset-name">${c.asset_name}</span>
            <span class="staff-sl">SL #${c.sl_no}</span>
          </div>
          <div class="staff-room-row">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" style="opacity:.5">
              <path d="M12 7V3H2v18h20V7H12z"/>
            </svg>
            <span>${c.room_name}</span>
            <span class="staff-status ${statusClass}">${statusLabel}</span>
          </div>
        </div>
        <div class="staff-card-meta">
          <div class="staff-reporter">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/>
              <circle cx="12" cy="7" r="4"/>
            </svg>
            <span>${c.user_name}</span>
          </div>
          <span class="staff-time">${ts}</span>
        </div>
        <div class="staff-card-actions">
          ${hasPos ? `
            <button class="staff-navigate-btn"
              data-cx="${c.asset_pos_x}" data-cy="${c.asset_pos_y}" data-cz="${c.asset_pos_z}"
              data-name="${c.asset_name} (SL #${c.sl_no})">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <polygon points="3 11 22 2 13 21 11 13 3 11"/>
              </svg>
              Navigate
            </button>
          ` : `<span class="staff-no-pos">No position data</span>`}
          ${!resolved ? `
            <button class="staff-resolve-btn" data-id="${c.id}">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                <polyline points="22 4 12 14.01 9 11.01"/>
              </svg>
              Mark Resolved
            </button>
          ` : ''}
        </div>
      </div>`;
  }

  private _staffNavigateTo(x: number, y: number, z: number, name: string): void {
    (window as any).globalX = x;
    (window as any).globalY = y;
    (window as any).globalZ = z;
    window.dispatchEvent(new CustomEvent("global-coords-changed"));

    // Activate the shared DistanceCalculator pill
    notifyDistanceCalculator(COMPLAINT_NAV_ID, name);

    this._close();

    const toast = document.createElement("div");
    toast.className = "complaint-toast";
    toast.innerHTML = `
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#60a5fa"
           stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <polygon points="3 11 22 2 13 21 11 13 3 11"/>
      </svg>
      <div>
        <strong>Navigating</strong>
        <span>${name}</span>
      </div>`;
    document.body.appendChild(toast);
    setTimeout(() => { toast.classList.add("fade-out"); setTimeout(() => toast.remove(), 400); }, 3500);

    console.log(`[Complaint/Staff] Navigating to ${name} at [${x}, ${y}, ${z}]`);
  }

  private async _resolveComplaint(id: string, btn: HTMLButtonElement): Promise<void> {
    btn.disabled = true;
    btn.textContent = "Resolving…";
    try {
      const { error } = await supabase
        .from("ar_complaints")
        .update({ status: "RESOLVED" })
        .eq("id", id);
      if (error) throw error;

      // Broadcast via WebSocket so other clients update instantly
      wsClient.sendComplaintResolved(id);

      // Reload the list
      await this._loadStaffComplaints();
      await this._refreshBadge();
    } catch (err: any) {
      alert("Failed to resolve: " + err.message);
      btn.disabled = false;
      btn.textContent = "Mark Resolved";
    }
  }

  // ═══════════════════════════════════════════════
  // ──────────────────────────────────────────────
  //  CUSTOMER VIEW
  // ──────────────────────────────────────────────
  // ═══════════════════════════════════════════════
  private async _openCustomerPanel(): Promise<void> {
    const overlay = document.createElement("div");
    overlay.className = "complaint-overlay";
    overlay.innerHTML = `
      <div class="complaint-panel animate-float-in">
        <div class="complaint-header">
          <h3 class="complaint-title">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/>
              <line x1="12" y1="9" x2="12" y2="13"/>
              <line x1="12" y1="17" x2="12.01" y2="17"/>
            </svg>
            Report an Issue
          </h3>
          <button class="complaint-close-btn" id="close-complaint">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"
                 stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
        <p class="complaint-subtitle">Select faulty equipment within ${NEARBY_RADIUS_M} m</p>
        <div id="complaint-assets-list" class="complaint-assets-list">
          <div class="complaint-loading">
            <div class="complaint-spinner"></div>
            <span>Scanning nearby equipment…</span>
          </div>
        </div>
        <div id="complaint-action-bar" class="complaint-action-bar hidden">
          <div id="complaint-selected-summary" class="complaint-selected-summary"></div>
          <button id="raise-complaint-btn" class="raise-complaint-btn">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="3 11 22 2 13 21 11 13 3 11"/>
            </svg>
            Navigate &amp; Confirm
          </button>
        </div>
      </div>`;

    overlay.addEventListener("click", (e) => { if (e.target === overlay) this._close(); });
    overlay.querySelector("#close-complaint")?.addEventListener("click", () => this._close());

    document.body.appendChild(overlay);
    this._overlay = overlay;

    await this._loadNearbyAssets();
  }

  private async _loadNearbyAssets(): Promise<void> {
    const container = document.getElementById("complaint-assets-list");
    if (!container) return;

    try {
      const { data, error } = await supabase.from("ar_electronic_assets").select("*");
      if (error) throw new Error(error.message);

      const cam = getCameraPos();
      const nearby: NearbyAsset[] = ((data || []) as ElectronicAsset[])
        .map((a) => ({ ...a, distance: euclidean(cam.x, cam.y, cam.z, a.pos_x, a.pos_y, a.pos_z) }))
        .filter((a) => a.distance <= NEARBY_RADIUS_M)
        .sort((a, b) => a.distance - b.distance);

      if (nearby.length === 0) {
        container.innerHTML = `
          <div class="complaint-empty">
            <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor"
                 stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="opacity:.4">
              <circle cx="12" cy="12" r="10"/>
              <line x1="15" y1="9" x2="9" y2="15"/>
              <line x1="9" y1="9" x2="15" y2="15"/>
            </svg>
            <p>No equipment within ${NEARBY_RADIUS_M} m</p>
            <span class="complaint-hint">Try moving closer to a room</span>
          </div>`;
        return;
      }

      this._renderNearbyAssets(container, nearby);
    } catch (err: any) {
      container.innerHTML = `<div class="complaint-empty"><p>Failed to load</p><span class="complaint-hint">${err.message}</span></div>`;
    }
  }

  private _renderNearbyAssets(container: HTMLElement, assets: NearbyAsset[]): void {
    const grouped = new Map<string, NearbyAsset[]>();
    for (const a of assets) {
      const key = a.room_name || a.room_part;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push(a);
    }

    let html = `<div class="complaint-count">${assets.length} item${assets.length !== 1 ? "s" : ""} found nearby</div>`;

    for (const [room, items] of grouped) {
      html += `
        <div class="complaint-room-group">
          <div class="complaint-room-header">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
              <path d="M12 7V3H2v18h20V7H12zM6 19H4v-2h2v2zm0-4H4v-2h2v2zm0-4H4V9h2v2zm0-4H4V5h2v2zm4 4H8V9h2v2zm0-4H8V5h2v2zm10 12h-8v-2h2v-2h-2v-2h2v-2h-2V9h8v10zm-2-8h-2v2h2v-2zm0 4h-2v2h2v-2z"/>
            </svg>
            <span>${room}</span>
          </div>
          <div class="complaint-items">`;

      for (const item of items) {
        const distLabel = item.distance < 1
          ? `${(item.distance * 100).toFixed(0)} cm`
          : `${item.distance.toFixed(1)} m`;
        html += `
          <button class="complaint-item" data-sl="${item.sl_no}" data-id="${item.id}">
            <div class="complaint-item-icon">${this._getAssetIcon(item.asset_name)}</div>
            <div class="complaint-item-info">
              <span class="complaint-item-name">${item.asset_name}</span>
              <span class="complaint-item-sl">SL #${item.sl_no} · ${item.room_name}</span>
            </div>
            <div class="complaint-item-dist">${distLabel}</div>
          </button>`;
      }
      html += `</div></div>`;
    }

    container.innerHTML = html;

    const assetMap = new Map(assets.map((a) => [String(a.sl_no), a]));
    container.querySelectorAll(".complaint-item").forEach((el) => {
      el.addEventListener("click", () => {
        const asset = assetMap.get(el.getAttribute("data-sl") || "");
        if (asset) this._selectAsset(el as HTMLElement, asset);
      });
    });
  }

  private _selectAsset(el: HTMLElement, asset: NearbyAsset): void {
    document.querySelectorAll(".complaint-item.selected").forEach((e) => e.classList.remove("selected"));
    el.classList.add("selected");
    this._selectedAsset = asset;

    const bar = document.getElementById("complaint-action-bar");
    const summary = document.getElementById("complaint-selected-summary");
    if (bar && summary) {
      summary.innerHTML = `<strong>${asset.asset_name}</strong><span>SL #${asset.sl_no} · ${asset.room_name}</span>`;
      bar.classList.remove("hidden");

      const oldBtn = document.getElementById("raise-complaint-btn");
      if (oldBtn) {
        const newBtn = oldBtn.cloneNode(true) as HTMLElement;
        oldBtn.replaceWith(newBtn);
        newBtn.addEventListener("click", () => this._startNavigation());
      }
    }
  }

  // ── Customer navigation flow ─────────────────

  private _startNavigation(): void {
    if (!this._selectedAsset) return;
    const asset = this._selectedAsset;
    this._state = 'NAVIGATING';

    (window as any).globalX = asset.pos_x;
    (window as any).globalY = asset.pos_y;
    (window as any).globalZ = asset.pos_z;
    window.dispatchEvent(new CustomEvent("global-coords-changed"));

    // Hook into the shared DistanceCalculator pill UI
    notifyDistanceCalculator(COMPLAINT_NAV_ID, `${asset.asset_name} (SL #${asset.sl_no})`);

    this._overlay?.remove();
    this._overlay = null;
    this._isOpen = false;

    this._showNavBanner(asset);
    this._startProximityWatch(asset);
  }

  private _showNavBanner(asset: NearbyAsset): void {
    this._removeNavBanner();
    const banner = document.createElement("div");
    banner.id = "complaint-nav-banner";
    banner.className = "complaint-nav-banner";
    banner.innerHTML = `
      <div class="cnb-left">
        <div class="cnb-pulse"></div>
        <div class="cnb-info">
          <span class="cnb-label">Walk to</span>
          <strong class="cnb-name">${asset.asset_name} <small>(SL #${asset.sl_no})</small></strong>
        </div>
      </div>
      <div class="cnb-right">
        <span class="cnb-distance" id="cnb-distance">—</span>
        <button class="cnb-cancel" id="cnb-cancel">Cancel</button>
      </div>`;
    banner.querySelector("#cnb-cancel")?.addEventListener("click", () => this._cancelNavigation());
    document.body.appendChild(banner);
    this._navBanner = banner;
  }

  private _removeNavBanner(): void {
    this._navBanner?.remove();
    this._navBanner = null;
  }

  private _cancelNavigation(): void {
    this._stopProximityWatch();
    this._removeNavBanner();
    clearDistanceCalculator();
    (window as any).globalX = 0;
    (window as any).globalY = 0;
    (window as any).globalZ = 0;
    window.dispatchEvent(new CustomEvent("global-coords-changed"));
    this._state = 'LIST';
    this._selectedAsset = null;
    if (this._fab) this._fab.classList.remove("hidden");
  }

  private _startProximityWatch(asset: NearbyAsset): void {
    this._stopProximityWatch();
    const check = () => {
      if (this._state !== 'NAVIGATING') return;
      const cam = getCameraPos();
      const dist = euclidean(cam.x, cam.y, cam.z, asset.pos_x, asset.pos_y, asset.pos_z);
      const distEl = document.getElementById("cnb-distance");
      if (distEl) distEl.textContent = dist < 1 ? `${(dist * 100).toFixed(0)} cm` : `${dist.toFixed(1)} m`;

      if (dist <= CONFIRM_RADIUS_M) {
        this._state = 'CONFIRMING';
        this._stopProximityWatch();
        this._removeNavBanner();
        this._showConfirmPopup(asset, cam);
        return;
      }
      this._proximityRaf = requestAnimationFrame(check);
    };
    this._proximityRaf = requestAnimationFrame(check);
  }

  private _stopProximityWatch(): void {
    if (this._proximityRaf !== null) {
      cancelAnimationFrame(this._proximityRaf);
      this._proximityRaf = null;
    }
  }

  private _showConfirmPopup(asset: NearbyAsset, userPos: { x: number; y: number; z: number }): void {
    document.getElementById("complaint-confirm-overlay")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "complaint-confirm-overlay";
    overlay.className = "complaint-confirm-overlay";
    overlay.innerHTML = `
      <div class="complaint-confirm-card animate-float-in">
        <div class="cc-icon-ring">
          <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor"
               stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/>
            <line x1="12" y1="9" x2="12" y2="13"/>
            <line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
        </div>
        <h3 class="cc-title">Is this the faulty equipment?</h3>
        <div class="cc-asset-name">${asset.asset_name}</div>
        <div class="cc-asset-meta">SL #${asset.sl_no} · ${asset.room_name}</div>
        <p class="cc-desc">You are within ${CONFIRM_RADIUS_M} m of this equipment.<br>Confirm to raise a complaint.</p>
        <div class="cc-actions">
          <button class="cc-btn cc-btn-cancel" id="cc-no">No, go back</button>
          <button class="cc-btn cc-btn-confirm" id="cc-yes">Yes, raise complaint</button>
        </div>
      </div>`;

    overlay.querySelector("#cc-no")?.addEventListener("click", () => {
      overlay.remove();
      this._cancelNavigation();
    });
    overlay.querySelector("#cc-yes")?.addEventListener("click", async () => {
      const yesBtn = overlay.querySelector("#cc-yes") as HTMLButtonElement;
      if (yesBtn) { yesBtn.disabled = true; yesBtn.textContent = "Submitting…"; }
      await this._submitComplaint(asset, userPos);
      overlay.remove();
    });

    document.body.appendChild(overlay);
  }

  private async _submitComplaint(asset: NearbyAsset, userPos: { x: number; y: number; z: number }): Promise<void> {
    const appUser = (window as any).APP_USER;
    const userName = appUser?.name || "Unknown";
    const userEmail = appUser?.email || "unknown@unknown.com";

    try {
      const { error } = await supabase.from("ar_complaints").insert({
        asset_id: asset.id,
        asset_name: asset.asset_name,
        sl_no: asset.sl_no,
        room_part: asset.room_part,
        room_name: asset.room_name,
        user_name: userName,
        user_email: userEmail,
        confirmed_pos_x: userPos.x,
        confirmed_pos_y: userPos.y,
        confirmed_pos_z: userPos.z,
        asset_pos_x: asset.pos_x,
        asset_pos_y: asset.pos_y,
        asset_pos_z: asset.pos_z,
        status: "OPEN",
      });

      if (error) throw new Error(error.message);

      console.log(`[Complaint] ✅ Saved: ${asset.asset_name} (SL #${asset.sl_no}) by ${userName}`);
      this._state = 'SUBMITTED';
      this._showSuccessToast(asset);

      // Broadcast via WebSocket so staff get instant updates
      wsClient.sendComplaintCreated(asset.asset_name, asset.sl_no, asset.room_name);
    } catch (err: any) {
      console.error("[Complaint] ❌ Submit failed:", err);
      alert("Failed to submit complaint: " + (err.message || "Unknown error"));
    } finally {
      clearDistanceCalculator();
      (window as any).globalX = 0;
      (window as any).globalY = 0;
      (window as any).globalZ = 0;
      window.dispatchEvent(new CustomEvent("global-coords-changed"));
      this._selectedAsset = null;
      this._state = 'LIST';
      if (this._fab) this._fab.classList.remove("hidden");
    }
  }

  private _showSuccessToast(asset: NearbyAsset): void {
    const toast = document.createElement("div");
    toast.className = "complaint-toast";
    toast.innerHTML = `
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#4ade80"
           stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
        <polyline points="22 4 12 14.01 9 11.01"/>
      </svg>
      <div>
        <strong>Complaint Raised</strong>
        <span>${asset.asset_name} (SL #${asset.sl_no})</span>
      </div>`;
    document.body.appendChild(toast);
    setTimeout(() => { toast.classList.add("fade-out"); setTimeout(() => toast.remove(), 400); }, 4000);
  }

  // ─────────────────────────────────────────────
  // Icon mapper
  // ─────────────────────────────────────────────
  private _getAssetIcon(name: string): string {
    const n = name.toLowerCase();
    if (n.includes("fan"))
      return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"/><path d="M12 9V3"/><path d="M12 15v6"/><path d="M9 12H3"/><path d="M15 12h6"/></svg>`;
    if (n.includes("bulb") || n.includes("light") || n.includes("tube"))
      return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 21h6"/><path d="M12 3a6 6 0 0 0-4 10.5V17h8v-3.5A6 6 0 0 0 12 3z"/></svg>`;
    if (n.includes("cctv"))
      return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/><circle cx="12" cy="13" r="4"/></svg>`;
    return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="16" height="16" rx="2"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`;
  }

  // ═══════════════════════════════════════════════
  // Styles
  // ═══════════════════════════════════════════════
  private _injectStyles(): void {
    if (document.getElementById("complaint-ui-styles")) return;
    const s = document.createElement("style");
    s.id = "complaint-ui-styles";
    s.textContent = `
      /* ── FAB stack (right side, bottom to top):
           24px  = Search
           110px = Feedback
           182px = WhatsApp
           254px = Complaint  ← here
           326px = Logout
      ── */
      /* Same look as search FAB: blue gradient, circle */
      .complaint-fab {
        position:fixed;bottom:254px;right:24px;
        width:56px;height:56px;border-radius:50%;
        border:1px solid rgba(255,255,255,0.28);
        background:linear-gradient(135deg,rgba(59,130,246,0.95) 0%,rgba(37,99,235,0.95) 100%);
        box-shadow:0 12px 40px rgba(59,130,246,0.5),0 4px 16px rgba(0,0,0,0.2),inset 0 1px 0 rgba(255,255,255,0.3);
        backdrop-filter:blur(20px) saturate(180%);
        -webkit-backdrop-filter:blur(20px) saturate(180%);
        display:flex;align-items:center;justify-content:center;
        cursor:pointer;z-index:10000;transition:all 0.32s cubic-bezier(0.34,1.56,0.64,1);
      }
      .complaint-fab:hover{
        transform:translateY(-3px) scale(1.03);
        box-shadow:0 16px 50px rgba(59,130,246,0.6),0 6px 20px rgba(0,0,0,0.25),inset 0 1px 0 rgba(255,255,255,0.35);
      }
      .complaint-fab:active{transform:translateY(0) scale(0.98);}
      .complaint-fab.hidden{display:none;}
      .complaint-fab svg{width:24px;height:24px;stroke:white;fill:none;}

      /* ── Logout FAB (same blue as search) ───────────────────────── */
      .logout-fab {
        position:fixed;bottom:326px;right:24px;
        width:56px;height:56px;border-radius:50%;
        border:1px solid rgba(255,255,255,0.28);
        background:linear-gradient(135deg,rgba(59,130,246,0.95) 0%,rgba(37,99,235,0.95) 100%);
        box-shadow:0 12px 40px rgba(59,130,246,0.5),0 4px 16px rgba(0,0,0,0.2),inset 0 1px 0 rgba(255,255,255,0.3);
        backdrop-filter:blur(20px) saturate(180%);
        -webkit-backdrop-filter:blur(20px) saturate(180%);
        color:white;
        display:flex;align-items:center;justify-content:center;
        cursor:pointer;z-index:10000;transition:all 0.32s cubic-bezier(0.34,1.56,0.64,1);
        font-family:'Inter',system-ui,sans-serif;
      }
      .logout-fab:hover{
        transform:translateY(-3px) scale(1.03);
        box-shadow:0 16px 50px rgba(59,130,246,0.6),0 6px 20px rgba(0,0,0,0.25),inset 0 1px 0 rgba(255,255,255,0.35);
      }
      .logout-fab:active{transform:translateY(0) scale(0.98);}
      .logout-fab.hidden{display:none;}
      .logout-fab svg{width:24px;height:24px;stroke:white;fill:none;}

      /* ── Logout confirm dialog ────────────── */
      .logout-confirm-overlay{
        position:fixed;inset:0;z-index:10005;
        display:flex;align-items:center;justify-content:center;
        background:rgba(0,0,0,.55);
        backdrop-filter:blur(8px);
      }
      .logout-confirm-card{
        width:88%;max-width:320px;
        background:linear-gradient(145deg,rgba(30,30,30,.96),rgba(20,20,20,.98));
        border:1px solid rgba(255,255,255,.1);border-radius:20px;
        padding:24px 20px;text-align:center;
        font-family:'Inter',system-ui,sans-serif;
        box-shadow:0 16px 48px rgba(0,0,0,.6);
      }
      .lc-title{font-size:16px;font-weight:700;color:#fff;margin:0 0 6px;}
      .lc-sub{font-size:13px;color:rgba(255,255,255,.45);margin:0 0 20px;}
      .lc-user{
        font-size:12px;color:rgba(255,255,255,.35);margin-bottom:20px;
        padding:8px 12px;background:rgba(255,255,255,.06);border-radius:8px;
      }
      .lc-actions{display:flex;gap:10px;}
      .lc-btn{
        flex:1;padding:13px;border:none;border-radius:12px;
        font-size:14px;font-weight:700;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;transition:transform .12s;
      }
      .lc-btn:active{transform:scale(.96);}
      .lc-cancel{background:rgba(255,255,255,.1);color:rgba(255,255,255,.7);}
      .lc-confirm{background:linear-gradient(135deg,#ef4444,#dc2626);color:#fff;}

      @media(max-width:480px){
        .complaint-fab{bottom:238px;right:12px;}
        .logout-fab{bottom:310px;right:12px;}
      }
      .complaint-fab .complaint-fab-icon,
      .logout-fab svg { stroke: white; fill: none; }

      /* Customer/Staff FABs use same blue as search */
      .fab-customer{
        background:linear-gradient(135deg,rgba(59,130,246,0.95) 0%,rgba(37,99,235,0.95) 100%);
        border:1px solid rgba(255,255,255,0.28)!important;
        color:white;
        box-shadow:0 12px 40px rgba(59,130,246,0.5),0 4px 16px rgba(0,0,0,0.2),inset 0 1px 0 rgba(255,255,255,0.3);
        backdrop-filter:blur(20px) saturate(180%);
      }
      .fab-staff{
        background:linear-gradient(135deg,rgba(59,130,246,0.95) 0%,rgba(37,99,235,0.95) 100%);
        border:1px solid rgba(255,255,255,0.28)!important;
        color:white;
        box-shadow:0 12px 40px rgba(59,130,246,0.5),0 4px 16px rgba(0,0,0,0.2),inset 0 1px 0 rgba(255,255,255,0.3);
        backdrop-filter:blur(20px) saturate(180%);
      }

      /* ── Badge ────────────────────────────── */
      .complaint-badge{
        position:absolute;top:-6px;right:-6px;
        min-width:20px;height:20px;border-radius:10px;
        background:#ef4444;color:#fff;font-size:11px;font-weight:800;
        display:flex;align-items:center;justify-content:center;
        padding:0 5px;border:2px solid rgba(26,31,46,1);
        font-family:'Inter',system-ui,sans-serif;
      }
      .complaint-badge.hidden{display:none;}

      /* ── Overlay / Panel ──────────────────── */
      .complaint-overlay{
        position:fixed;inset:0;z-index:10001;
        display:flex;align-items:flex-end;justify-content:center;
        background:rgba(9,13,22,.58);
        backdrop-filter:blur(4px);
      }
      .complaint-panel{
        width:100%;max-width:430px;max-height:82vh;
        background:linear-gradient(160deg,#131b2d,#1a2440);
        backdrop-filter:blur(24px);
        border:1px solid rgba(122,211,255,.22);border-bottom:none;
        border-radius:20px 20px 0 0;
        padding:20px 18px 18px;
        display:flex;flex-direction:column;overflow:hidden;
        box-shadow:0 -8px 40px rgba(0,0,0,.5);
        font-family:'Inter',system-ui,sans-serif;
      }
      .complaint-header{display:flex;justify-content:space-between;align-items:center;}
      .complaint-title{
        margin:0;font-size:17px;font-weight:700;color:#fff;
        display:flex;align-items:center;gap:8px;
      }
      .complaint-title svg{color:#f87171;}
      .staff-title svg{color:#fbbf24;}
      .complaint-close-btn{
        width:32px;height:32px;border-radius:50%;border:none;
        background:rgba(255,255,255,.1);color:rgba(255,255,255,.7);
        display:flex;align-items:center;justify-content:center;cursor:pointer;
      }
      .complaint-close-btn svg{width:16px;height:16px;}
      .complaint-subtitle{margin:6px 0 14px;font-size:12px;color:rgba(255,255,255,.4);}
      .complaint-title { color:#f3f7ff; }
      .complaint-subtitle { color:#93a9cb; }

      /* ── Staff count badge in title ───────── */
      .staff-count-badge{
        min-width:22px;height:22px;border-radius:11px;
        background:#ef4444;color:#fff;font-size:11px;font-weight:800;
        display:inline-flex;align-items:center;justify-content:center;
        padding:0 6px;margin-left:4px;
      }
      .staff-count-badge.hidden{display:none;}

      /* ── Scrollable list ──────────────────── */
      .complaint-assets-list{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;}

      /* ── Section headers (staff) ──────────── */
      .staff-section-header{
        font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.8px;
        padding:6px 2px 8px;margin-top:4px;
      }
      .open-header{color:#f87171;}
      .resolved-header{color:#4ade80;}

      /* ── Staff complaint card ─────────────── */
      .staff-card{
        background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.09);
        border-radius:16px;padding:14px;margin-bottom:8px;
      }
      .staff-card-resolved{opacity:.55;}
      .staff-card-top{margin-bottom:8px;}
      .staff-card-title-row{display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;}
      .staff-asset-name{font-size:15px;font-weight:700;color:#fff;}
      .staff-sl{
        font-size:11px;font-weight:700;color:rgba(255,255,255,.4);
        background:rgba(255,255,255,.08);padding:2px 8px;border-radius:8px;
      }
      .staff-room-row{display:flex;align-items:center;gap:5px;font-size:12px;color:rgba(255,255,255,.45);}
      .staff-status{
        margin-left:auto;font-size:10px;font-weight:700;
        padding:2px 8px;border-radius:8px;text-transform:uppercase;
      }
      .status-open{background:rgba(239,68,68,.18);color:#fca5a5;}
      .status-resolved{background:rgba(74,222,128,.15);color:#86efac;}

      .staff-card-meta{
        display:flex;align-items:center;justify-content:space-between;
        margin-bottom:10px;
      }
      .staff-reporter{display:flex;align-items:center;gap:5px;font-size:12px;color:rgba(255,255,255,.5);}
      .staff-time{font-size:11px;color:rgba(255,255,255,.3);}

      .staff-card-actions{display:flex;gap:8px;}
      .staff-navigate-btn{
        display:flex;align-items:center;gap:6px;
        padding:9px 14px;border-radius:10px;border:none;
        background:linear-gradient(135deg,#3b82f6,#2563eb);
        color:#fff;font-size:12px;font-weight:700;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;
        transition:transform .12s;
      }
      .staff-navigate-btn:active{transform:scale(.96);}
      .staff-resolve-btn{
        display:flex;align-items:center;gap:6px;
        padding:9px 14px;border-radius:10px;
        border:1px solid rgba(74,222,128,.3);
        background:rgba(74,222,128,.1);
        color:#86efac;font-size:12px;font-weight:700;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;
        transition:transform .12s;
      }
      .staff-resolve-btn:active{transform:scale(.96);}
      .staff-resolve-btn:disabled{opacity:.5;cursor:not-allowed;}
      .staff-no-pos{font-size:11px;color:rgba(255,255,255,.25);align-self:center;}

      /* ── Customer asset list ──────────────── */
      .complaint-count{
        font-size:11px;font-weight:600;color:rgba(255,255,255,.35);
        text-transform:uppercase;letter-spacing:.8px;margin-bottom:12px;
      }
      .complaint-room-group{margin-bottom:16px;}
      .complaint-room-header{
        display:flex;align-items:center;gap:6px;
        font-size:13px;font-weight:600;color:#60a5fa;margin-bottom:8px;
      }
      .complaint-items{display:flex;flex-direction:column;gap:6px;}
      .complaint-item{
        display:flex;align-items:center;gap:12px;padding:12px;
        background:rgba(14,20,34,.82);border:1px solid rgba(122,211,255,.16);
        border-radius:14px;cursor:pointer;
        transition:background .15s,border-color .15s,transform .12s;
        text-align:left;width:100%;color:#fff;
        font-family:'Inter',system-ui,sans-serif;
      }
      .complaint-item:hover{background:rgba(255,255,255,.09);}
      .complaint-item:hover{background:#253152;}
      .complaint-item:active{transform:scale(.98);}
      .complaint-item.selected{
        background:rgba(239,68,68,.15);border-color:rgba(239,68,68,.4);
        box-shadow:0 0 12px rgba(239,68,68,.12);
      }
      .complaint-item-icon{
        width:40px;height:40px;border-radius:12px;background:rgba(255,255,255,.07);
        display:flex;align-items:center;justify-content:center;
        flex-shrink:0;color:rgba(255,255,255,.6);
      }
      .complaint-item.selected .complaint-item-icon{background:rgba(239,68,68,.18);color:#f87171;}
      .complaint-item-info{flex:1;display:flex;flex-direction:column;min-width:0;}
      .complaint-item-name{font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .complaint-item-sl{font-size:11px;color:rgba(255,255,255,.4);margin-top:2px;}
      .complaint-item-dist{font-size:12px;font-weight:600;color:rgba(255,255,255,.45);white-space:nowrap;flex-shrink:0;}

      /* ── Action bar ───────────────────────── */
      .complaint-action-bar{
        border-top:1px solid rgba(255,255,255,.1);
        padding-top:14px;margin-top:14px;
        display:flex;flex-direction:column;gap:10px;
      }
      .complaint-action-bar.hidden{display:none;}
      .complaint-selected-summary{display:flex;flex-direction:column;gap:2px;}
      .complaint-selected-summary strong{font-size:14px;color:#fff;}
      .complaint-selected-summary span{font-size:11px;color:rgba(255,255,255,.4);}
      .raise-complaint-btn{
        display:flex;align-items:center;justify-content:center;gap:8px;
        padding:14px;border:none;border-radius:14px;
        background:linear-gradient(135deg,#ef4444,#dc2626);
        color:#fff;font-size:15px;font-weight:700;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;
        box-shadow:0 4px 18px rgba(239,68,68,.3);transition:transform .15s;
      }
      .raise-complaint-btn:active{transform:scale(.97);}

      /* ── Navigation banner ────────────────── */
      .complaint-nav-banner{
        position:fixed;top:0;left:0;right:0;z-index:10002;
        display:flex;align-items:center;justify-content:space-between;
        padding:14px 16px;
        background:linear-gradient(135deg,rgba(30,30,30,.94),rgba(20,20,20,.97));
        backdrop-filter:blur(20px);
        border-bottom:1px solid rgba(239,68,68,.3);
        box-shadow:0 4px 20px rgba(0,0,0,.4);
        font-family:'Inter',system-ui,sans-serif;
        animation:cnbSlideDown .25s ease-out;
      }
      @keyframes cnbSlideDown{from{transform:translateY(-100%);}to{transform:translateY(0);}}
      .cnb-left{display:flex;align-items:center;gap:12px;}
      .cnb-pulse{
        width:10px;height:10px;border-radius:50%;background:#ef4444;
        box-shadow:0 0 8px rgba(239,68,68,.6);
        animation:cnbPulse 1.2s ease-in-out infinite;
      }
      @keyframes cnbPulse{0%,100%{opacity:1;transform:scale(1);}50%{opacity:.5;transform:scale(.7);}}
      .cnb-info{display:flex;flex-direction:column;}
      .cnb-label{font-size:10px;color:rgba(255,255,255,.4);text-transform:uppercase;letter-spacing:.5px;}
      .cnb-name{font-size:14px;font-weight:700;color:#fff;}
      .cnb-name small{font-weight:400;color:rgba(255,255,255,.5);}
      .cnb-right{display:flex;align-items:center;gap:12px;}
      .cnb-distance{font-size:16px;font-weight:700;color:#fca5a5;font-variant-numeric:tabular-nums;}
      .cnb-cancel{
        padding:6px 14px;border-radius:8px;
        border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);
        color:rgba(255,255,255,.7);font-size:12px;font-weight:600;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;
      }

      /* ── Confirm popup ────────────────────── */
      .complaint-confirm-overlay{
        position:fixed;inset:0;z-index:10003;
        display:flex;align-items:center;justify-content:center;
        background:rgba(0,0,0,.6);backdrop-filter:blur(8px);
      }
      .complaint-confirm-card{
        width:90%;max-width:340px;
        background:linear-gradient(145deg,rgba(35,35,35,.96),rgba(22,22,22,.98));
        border:1px solid rgba(255,255,255,.12);border-radius:24px;
        padding:28px 24px;text-align:center;
        font-family:'Inter',system-ui,sans-serif;
        box-shadow:0 16px 48px rgba(0,0,0,.6);
      }
      .cc-icon-ring{
        width:64px;height:64px;border-radius:50%;margin:0 auto 16px;
        background:rgba(239,68,68,.15);border:2px solid rgba(239,68,68,.35);
        display:flex;align-items:center;justify-content:center;color:#f87171;
      }
      .cc-title{margin:0 0 8px;font-size:18px;font-weight:700;color:#fff;}
      .cc-asset-name{font-size:20px;font-weight:800;color:#f87171;}
      .cc-asset-meta{font-size:12px;color:rgba(255,255,255,.4);margin-top:4px;}
      .cc-desc{font-size:13px;color:rgba(255,255,255,.55);margin:16px 0;line-height:1.5;}
      .cc-actions{display:flex;gap:10px;margin-top:8px;}
      .cc-btn{
        flex:1;padding:14px 12px;border-radius:14px;border:none;
        font-size:14px;font-weight:700;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;transition:transform .12s;
      }
      .cc-btn:active{transform:scale(.96);}
      .cc-btn-cancel{background:rgba(255,255,255,.1);color:rgba(255,255,255,.7);}
      .cc-btn-confirm{
        background:linear-gradient(135deg,#ef4444,#dc2626);color:#fff;
        box-shadow:0 4px 16px rgba(239,68,68,.3);
      }

      /* ── Toast ────────────────────────────── */
      .complaint-toast{
        position:fixed;bottom:32px;left:50%;transform:translateX(-50%);
        z-index:10004;display:flex;align-items:center;gap:12px;
        padding:14px 20px;border-radius:16px;
        background:rgba(22,22,22,.94);border:1px solid rgba(74,222,128,.3);
        backdrop-filter:blur(16px);
        box-shadow:0 8px 32px rgba(0,0,0,.5);
        font-family:'Inter',system-ui,sans-serif;
        animation:toastIn .3s ease-out;
      }
      .complaint-toast strong{display:block;font-size:14px;color:#4ade80;}
      .complaint-toast span{display:block;font-size:12px;color:rgba(255,255,255,.5);margin-top:2px;}
      .complaint-toast.fade-out{opacity:0;transition:opacity .35s ease;}
      @keyframes toastIn{from{transform:translateX(-50%) translateY(20px);opacity:0;}to{transform:translateX(-50%) translateY(0);opacity:1;}}

      /* ── Empty / loading ──────────────────── */
      .complaint-empty{
        text-align:center;padding:32px 12px;color:rgba(255,255,255,.5);
        font-family:'Inter',system-ui,sans-serif;
      }
      .complaint-empty p{margin:12px 0 4px;font-size:14px;font-weight:600;}
      .complaint-hint{font-size:12px;color:rgba(255,255,255,.3);}
      .complaint-loading{
        display:flex;align-items:center;justify-content:center;gap:10px;
        padding:40px 0;color:rgba(255,255,255,.5);font-size:13px;
        font-family:'Inter',system-ui,sans-serif;
      }
      .complaint-spinner{
        width:20px;height:20px;border-radius:50%;
        border:2px solid rgba(255,255,255,.15);border-top-color:#f87171;
        animation:complaint-spin .7s linear infinite;
      }
      .staff-spinner{border-top-color:#fbbf24;}
      @keyframes complaint-spin{to{transform:rotate(360deg);}}
      @keyframes complaintFloatIn{from{transform:translateY(40px);opacity:0;}to{transform:translateY(0);opacity:1;}}
      .animate-float-in{animation:complaintFloatIn .28s ease-out;}
    `;
    document.head.appendChild(s);
  }

  // ═══════════════════════════════════════════════
  // Cleanup
  // ═══════════════════════════════════════════════
  dispose(): void {
    if (this._pollTimer !== null) clearInterval(this._pollTimer);

    // Unsubscribe WebSocket listeners
    if (this._onWsComplaintCreated) {
      wsClient.off("complaint-created", this._onWsComplaintCreated);
      this._onWsComplaintCreated = null;
    }
    if (this._onWsComplaintResolved) {
      wsClient.off("complaint-resolved", this._onWsComplaintResolved);
      this._onWsComplaintResolved = null;
    }

    this._close();
    this._cancelNavigation();
    this._fab?.remove();
    this._logoutFab?.remove();
    document.getElementById("logout-confirm-overlay")?.remove();
    document.getElementById("complaint-ui-styles")?.remove();
  }
}

let _instance: ComplaintUI | null = null;
export function initComplaintUI(): ComplaintUI {
  if (!_instance) {
    _instance = new ComplaintUI();
    console.log("[ComplaintUI] Initialized");
  }
  return _instance;
}
