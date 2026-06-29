// ═══════════════════════════════════════════════════════════════
// FAB Menu Manager
// Replaces the stack of 6 FABs with a single expandable menu
// ═══════════════════════════════════════════════════════════════

export class FABMenu {
  private _container: HTMLDivElement | null = null;
  private _toggleBtn: HTMLButtonElement | null = null;
  private _backdrop: HTMLDivElement | null = null;
  private _isOpen = false;
  private _isStaff = false;

  constructor() {
    this._checkStaffStatus();
    this._injectStyles();
    this._buildMenu();

    // Re-check staff status when user logs in/out
    window.addEventListener("auth-state-changed", () => {
      this._checkStaffStatus();
      this._updateMenuVisibility();
    });
  }

  private _checkStaffStatus(): void {
    const user = (window as any).APP_USER;
    this._isStaff = user?.role === 'staff' || user?.type === 'staff';
  }

  private _buildMenu(): void {
    // 1. Backdrop
    this._backdrop = document.createElement('div');
    this._backdrop.className = 'fab-menu-backdrop';
    this._backdrop.addEventListener('click', () => this.close());
    document.body.appendChild(this._backdrop);

    // 2. Main Container
    this._container = document.createElement('div');
    this._container.className = 'fab-menu-container';
    
    // 3. Sub-buttons list
    const list = document.createElement('div');
    list.className = 'fab-menu-list';

    // Generate sub-buttons
    const buttons = [
      { id: 'fab-btn-camera', event: 'fab-camera-click', label: 'Snapshot', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>', color: 'purple' },
      // { id: 'fab-btn-logout', event: 'fab-logout-click', label: 'Logout', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>', color: 'red' },
      // { id: 'fab-btn-complaint', event: 'fab-complaint-click', label: 'Report Issue', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>', color: 'amber' },
      { id: 'fab-btn-whatsapp', event: 'fab-whatsapp-click', label: 'WhatsApp', icon: '<svg viewBox="0 0 24 24"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>', color: 'green' },
      { id: 'fab-btn-feedback', event: 'fab-feedback-click', label: 'Feedback', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>', color: 'blue' }
    ];

    buttons.forEach((btn, index) => {
      const item = document.createElement('div');
      item.className = 'fab-menu-item';
      item.id = btn.id;
      // Stagger animation timing based on position
      item.style.transitionDelay = `${index * 0.04}s`;
      
      item.innerHTML = `
        <span class="fab-menu-label">${btn.label}</span>
        <button class="fab-sub-btn fab-color-${btn.color}" aria-label="${btn.label}">
          ${btn.icon}
        </button>
      `;

      item.addEventListener('click', () => {
        this.close();
        window.dispatchEvent(new CustomEvent(btn.event));
      });

      list.appendChild(item);
    });

    this._container.appendChild(list);

    // 4. Main Toggle Button
    this._toggleBtn = document.createElement('button');
    this._toggleBtn.className = 'fab-main-toggle';
    this._toggleBtn.innerHTML = `
      <svg class="icon-menu" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <line x1="3" y1="12" x2="21" y2="12"></line>
        <line x1="3" y1="6" x2="21" y2="6"></line>
        <line x1="3" y1="18" x2="21" y2="18"></line>
      </svg>
      <svg class="icon-close" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <line x1="18" y1="6" x2="6" y2="18"></line>
        <line x1="6" y1="6" x2="18" y2="18"></line>
      </svg>
    `;

    this._toggleBtn.addEventListener('click', () => this.toggle());
    this._container.appendChild(this._toggleBtn);

    document.body.appendChild(this._container);
    this._updateMenuVisibility();
  }

  private _updateMenuVisibility(): void {
    if (!this._container) return;
    
    // Hide specific buttons based on auth/role
    const user = (window as any).APP_USER;
    const isLoggedIn = !!user;
    
    // Hide logout if not logged in
    const logoutBtn = document.getElementById('fab-btn-logout');
    if (logoutBtn) logoutBtn.style.display = isLoggedIn ? 'flex' : 'none';
      
    // Update complaint label (Staff see "Inbox", Users see "Report Issue")
    const complaintBtn = document.getElementById('fab-btn-complaint');
    if (complaintBtn) {
      const label = complaintBtn.querySelector('.fab-menu-label');
      if (label) label.textContent = this._isStaff ? 'Inbox' : 'Report Issue';
    }
  }

  public toggle(): void {
    if (this._isOpen) this.close();
    else this.open();
  }

  public open(): void {
    if (this._isOpen) return;
    this._isOpen = true;
    
    if (this._backdrop) this._backdrop.classList.add('active');
    if (this._container) this._container.classList.add('open');
    
    // Update visibility based on current state before animating in
    this._updateMenuVisibility();
  }

  public close(): void {
    if (!this._isOpen) return;
    this._isOpen = false;
    
    if (this._backdrop) this._backdrop.classList.remove('active');
    if (this._container) this._container.classList.remove('open');
  }

  private _injectStyles(): void {
    if (document.getElementById('fab-menu-styles')) return;

    const style = document.createElement('style');
    style.id = 'fab-menu-styles';
    style.textContent = `
      /* ── Backdrop ── */
      .fab-menu-backdrop {
        position: fixed;
        inset: 0;
        z-index: 10400; /* Below FABs, above UI */
        background: rgba(9, 13, 22, 0.58);
        backdrop-filter: blur(4px);
        -webkit-backdrop-filter: blur(4px);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.3s ease;
      }
      .fab-menu-backdrop.active {
        opacity: 1;
        pointer-events: auto;
      }

      /* ── Container: positioned bottom-right, above the search FAB ── */
      .fab-menu-container {
        position: fixed;
        bottom: 84px;
        right: 16px;
        top: auto;
        z-index: 10500;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        width: 56px;
        height: 56px;
      }
      @supports (padding-bottom: env(safe-area-inset-bottom)) {
        .fab-menu-container {
          bottom: calc(84px + env(safe-area-inset-bottom));
        }
      }
      @media (max-width: 389px) {
        .fab-menu-container {
          right: 10px;
          bottom: 72px;
        }
      }
      @media (min-width: 390px) and (max-width: 480px) {
        .fab-menu-container {
          right: 12px;
          bottom: 78px;
        }
      }

      /* ── Sub-buttons List: opens UPWARD from the toggle button ── */
      .fab-menu-list {
        position: absolute;
        bottom: 100%;
        top: auto;
        right: 0;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 16px;
        margin-bottom: 12px;
        margin-top: 0;
        pointer-events: none;
      }

      .fab-menu-item {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: flex-end;
        width: 48px;
        height: 48px;
        opacity: 0;
        transform: translateY(20px) scale(0.8);
        transition: all 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
        pointer-events: none;
      }

      .fab-menu-container.open .fab-menu-list {
        pointer-events: auto;
      }

      .fab-menu-container.open .fab-menu-item {
        opacity: 1;
        transform: translateY(0) scale(1);
        pointer-events: auto; /* Clickable when open */
      }

      /* ── Labels ── */
      .fab-menu-label {
        position: absolute;
        top: 50%;
        right: calc(100% + 12px);
        width: 132px;
        min-width: 132px;
        background: linear-gradient(135deg, rgba(19, 27, 45, 0.96) 0%, rgba(26, 36, 64, 0.96) 100%);
        color: #bfd0ec;
        padding: 10px 14px;
        border-radius: 12px;
        font-family: 'Inter', system-ui, sans-serif;
        font-size: 14px;
        font-weight: 500;
        text-align: center;
        backdrop-filter: blur(16px) saturate(140%);
        -webkit-backdrop-filter: blur(16px) saturate(140%);
        border: 1px solid rgba(122, 211, 255, 0.24);
        box-shadow:
          0 12px 24px rgba(0, 0, 0, 0.28),
          inset 0 1px 0 rgba(255, 255, 255, 0.12);
        white-space: nowrap;
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transform: translateY(-50%) translateX(10px) scale(0.96);
        transition:
          opacity 0.18s ease,
          transform 0.22s ease,
          visibility 0.18s ease;
      }
      .fab-menu-item:hover .fab-menu-label,
      .fab-menu-item:focus-within .fab-menu-label,
      .fab-menu-item:active .fab-menu-label {
        opacity: 1;
        visibility: visible;
        transform: translateY(-50%) translateX(0) scale(1);
      }

      /* ── Sub Buttons ── */
      .fab-sub-btn {
        width: 48px;
        height: 48px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: linear-gradient(135deg, rgba(46, 49, 56, 0.96) 0%, rgba(18, 20, 25, 0.98) 100%);
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        box-shadow:
          0 12px 28px rgba(0, 0, 0, 0.34),
          inset 0 1px 0 rgba(255, 255, 255, 0.16);
        backdrop-filter: blur(18px) saturate(140%);
        -webkit-backdrop-filter: blur(18px) saturate(140%);
        transition: transform 0.2s, box-shadow 0.2s;
      }
      .fab-sub-btn:hover {
        transform: translateY(-2px) scale(1.04);
        box-shadow:
          0 16px 34px rgba(0, 0, 0, 0.38),
          inset 0 1px 0 rgba(255, 255, 255, 0.2);
      }
      .fab-sub-btn:active {
        transform: scale(0.95);
      }
      .fab-sub-btn svg {
        width: 20px;
        height: 20px;
        stroke: white;
        stroke-width: 2;
      }
      .fab-sub-btn.fab-color-green svg { stroke: none; fill: white; /* WhatsApp icon uses fill */ }

      /* Button Colors using Gradients */
      .fab-color-purple,
      .fab-color-red,
      .fab-color-amber,
      .fab-color-green,
      .fab-color-blue {
        background: linear-gradient(135deg, rgba(46, 49, 56, 0.96) 0%, rgba(18, 20, 25, 0.98) 100%);
        box-shadow:
          0 12px 28px rgba(0, 0, 0, 0.34),
          inset 0 1px 0 rgba(255, 255, 255, 0.16);
      }

      /* ── Main Toggle Button ── */
      .fab-main-toggle {
        position: relative;
        width: 56px;
        height: 56px;
        border-radius: 50%;
        overflow: hidden;
        border: 1px solid rgba(122, 211, 255, 0.35);
        background: linear-gradient(135deg, #7ad3ff 0%, #a07cff 100%);
        box-shadow:
          0 12px 32px rgba(0, 0, 0, 0.45),
          0 0 20px rgba(122, 211, 255, 0.24),
          inset 0 1px 0 rgba(96, 165, 250, 0.3);
        backdrop-filter: blur(20px) saturate(150%);
        -webkit-backdrop-filter: blur(20px) saturate(150%);
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        z-index: 10501;
        transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      .fab-main-toggle::before {
        content: "";
        position: absolute;
        inset: 1px;
        border-radius: inherit;
        background: linear-gradient(180deg, rgba(96, 165, 250, 0.25), rgba(37, 99, 235, 0.08) 58%, transparent);
        pointer-events: none;
      }
      .fab-main-toggle:hover {
        transform: translateY(-2px) scale(1.05);
        box-shadow:
          0 16px 38px rgba(10, 30, 78, 0.5),
          0 0 28px rgba(37, 99, 235, 0.3),
          inset 0 1px 0 rgba(96, 165, 250, 0.35);
      }
      .fab-main-toggle:active {
        transform: scale(0.95);
      }
      
      .fab-main-toggle svg {
        position: absolute;
        width: 24px;
        height: 24px;
        stroke: #090d16;
        z-index: 1;
        transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      
      .icon-close {
        opacity: 0;
        transform: rotate(-90deg) scale(0.5);
      }
      
      /* Open State */
      .fab-menu-container.open .fab-main-toggle {
        background: linear-gradient(135deg, #a07cff 0%, #7ad3ff 100%);
        box-shadow:
          0 16px 38px rgba(10, 30, 78, 0.5),
          0 0 30px rgba(37, 99, 235, 0.35),
          inset 0 1px 0 rgba(96, 165, 250, 0.4);
        transform: rotate(90deg) scale(1.02);
      }
      .fab-menu-container.open .icon-menu {
        opacity: 0;
        transform: scale(0.5);
      }
      .fab-menu-container.open .icon-close {
        opacity: 1;
        transform: rotate(0deg) scale(1);
      }
    `;
    document.head.appendChild(style);
  }
}

// Global instance to initialize
let _fabMenuInstance: FABMenu | null = null;
export function initFABMenu(): FABMenu {
  if (!_fabMenuInstance) {
    _fabMenuInstance = new FABMenu();
    // Expose globally if needed by old code
    (window as any).FABMenu = _fabMenuInstance;
    console.log("[FABMenu] Initialized expandable menu");
  }
  return _fabMenuInstance;
}
