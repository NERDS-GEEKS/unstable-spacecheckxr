// ═══════════════════════════════════════════════════════════════
// SNAPSHOT UI
// Camera FAB (398px) → captures AR viewport screenshot →
// Feedback sheet: image preview + description + positive/negative →
// Uploads image to Supabase Storage bucket "snapshots" →
// Saves record to ar_snapshots table
// ═══════════════════════════════════════════════════════════════

import { supabase } from "../data/supabaseClient";

// ─────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────
function getUser(): { name: string; email: string } | null {
  const u = (window as any).APP_USER;
  if (!u?.email) return null;
  return { name: u.name || u.email, email: u.email };
}

function getCameraPos(): { x: number; y: number; z: number } {
  const c = (window as any).cameraWorldPos;
  return {
    x: Number(c?.x ?? 0),
    y: Number(c?.y ?? 0),
    z: Number(c?.z ?? 0),
  };
}

// ─────────────────────────────────────────────────
// Screenshot references
//
// WHY we re-render manually:
// Zappar/Mattercraft uses preserveDrawingBuffer:false.
// iOS Safari clears the WebGL buffer the instant the
// GPU presents the frame — toBlob() called any time
// after that returns black.
//
// The ONLY reliable fix (confirmed by Three.js docs):
// call renderer.render(scene, camera) yourself, then
// immediately call toBlob() — all synchronously before
// the JS event loop hands control back to the browser.
// The buffer is live for the entire synchronous block.
// ─────────────────────────────────────────────────
let _renderer: any = null;
let _scene: any = null;
let _camera: any = null;

/**
 * Call once from index.ts after the scene is ready.
 * Stores the renderer, scene, and camera so we can
 * trigger an on-demand re-render when capturing.
 */
export function installFrameCache(renderer: any, scene: any, camera: any): void {
  _renderer = renderer;
  _scene    = scene;
  _camera   = camera;
  console.log("[SnapshotUI] Render references stored — on-demand capture ready");
}

/**
 * Re-renders the scene into the WebGL buffer synchronously,
 * then immediately reads the canvas before the browser clears it.
 * Returns a JPEG Blob.
 */
async function captureScreenshot(): Promise<Blob> {
  const canvas = (_renderer?.domElement as HTMLCanvasElement | null)
    ?? (document.querySelector("canvas") as HTMLCanvasElement | null);

  if (!canvas) {
    throw new Error("No canvas found — scene not ready.");
  }

  // Re-render NOW so the buffer is filled right before we read it.
  // If _scene is null we walk up the camera's parent chain to find it.
  if (_renderer && _camera) {
    try {
      let sceneToRender = _scene;
      if (!sceneToRender) {
        // Walk up until we hit a THREE.Scene (type === "Scene")
        let node: any = _camera;
        while (node?.parent) { node = node.parent; }
        sceneToRender = node;
      }
      if (sceneToRender) {
        _renderer.render(sceneToRender, _camera);
      }
    } catch (e) {
      console.warn("[SnapshotUI] Re-render failed, trying anyway:", e);
    }
  }

  // Read the buffer synchronously — must happen in the same JS task
  // as the render() call above, before the event loop yields to the browser
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob && blob.size > 1000) {
          resolve(blob);
        } else {
          // Last resort: wait for the very next rAF and re-render again
          requestAnimationFrame(() => {
            if (_renderer && _scene && _camera) {
              try { _renderer.render(_scene, _camera); } catch { /* ignore */ }
            }
            canvas.toBlob(
              (blob2) => {
                if (blob2) resolve(blob2);
                else reject(new Error("Canvas still returned empty blob after retry."));
              },
              "image/jpeg",
              0.85
            );
          });
        }
      },
      "image/jpeg",
      0.85
    );
  });
}

// ─────────────────────────────────────────────────
// SnapshotUI class
// ─────────────────────────────────────────────────
export class SnapshotUI {
  private _fab: HTMLButtonElement | null = null;
  private _sheet: HTMLDivElement | null = null;
  private _isOpen = false;
  private _capturedBlob: Blob | null = null;
  private _previewUrl: string | null = null;
  private _sentiment: "positive" | "negative" = "positive";

  constructor() {
    this._injectStyles();
    this._setupFABListeners();
  }

  private _setupFABListeners(): void {
    window.addEventListener('fab-camera-click', () => this._onFabClick());
  }

  // ═══════════════════════════════════════════════
  // FAB click → capture → open sheet
  // ═══════════════════════════════════════════════
  private async _onFabClick(): Promise<void> {
    if (this._isOpen) return;

    const user = getUser();
    if (!user) {
      this._showToast("Please log in first", "error");
      return;
    }

    try {
      window.dispatchEvent(new CustomEvent("pj-snapshot-capture-hide-destination", { detail: { hide: true } }));
      let blob: Blob;
      try {
        // Capture FIRST — before any DOM changes that could trigger a canvas redraw
        blob = await captureScreenshot();
      } finally {
        window.dispatchEvent(new CustomEvent("pj-snapshot-capture-hide-destination", { detail: { hide: false } }));
      }

      // Flash AFTER capture so it never interferes with the canvas read
      this._showCaptureFlash();

      this._capturedBlob = blob;

      // Revoke any previous preview URL
      if (this._previewUrl) URL.revokeObjectURL(this._previewUrl);
      this._previewUrl = URL.createObjectURL(blob);

      this._openSheet();
    } catch (err: any) {
      console.error("[SnapshotUI] Screenshot failed:", err);
      this._showToast("Could not capture snapshot", "error");
    }
  }

  // ─────────────────────────────────────────────────
  // Flash overlay (white flash like a real camera)
  // ─────────────────────────────────────────────────
  private _showCaptureFlash(): void {
    const flash = document.createElement("div");
    flash.style.cssText = `
      position:fixed;inset:0;z-index:99999;
      background:#fff;opacity:.6;
      pointer-events:none;
      animation:snap-flash .35s ease-out forwards;
    `;
    document.body.appendChild(flash);
    flash.addEventListener("animationend", () => flash.remove());
  }

  // ═══════════════════════════════════════════════
  // Bottom sheet
  // ═══════════════════════════════════════════════
  private _openSheet(): void {
    this._removeSheet();
    this._isOpen = true;
    this._sentiment = "positive";

    const sheet = document.createElement("div");
    sheet.id = "snapshot-sheet";
    sheet.className = "snap-sheet";
    sheet.innerHTML = `
      <div class="snap-handle-row">
        <div class="snap-handle"></div>
      </div>

      <div class="snap-header">
        <span class="snap-title">📸 Save Snapshot</span>
        <button class="snap-close-btn" id="snap-close-btn">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"
               stroke-linecap="round" stroke-linejoin="round" width="18" height="18">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>

      <!-- Image preview -->
      <div class="snap-preview-wrap">
        <img id="snap-preview-img" class="snap-preview-img"
             src="${this._previewUrl}" alt="Snapshot preview" />
        <div class="snap-preview-badge">Your snapshot</div>
      </div>

      <!-- Sentiment toggle -->
      <p class="snap-label">How do you feel about this?</p>
      <div class="snap-sentiment-row">
        <button class="snap-sent-btn snap-sent-pos snap-sent-active" id="snap-sent-pos">
          <span class="snap-sent-icon">👍</span>
          <span>Positive</span>
        </button>
        <button class="snap-sent-btn snap-sent-neg" id="snap-sent-neg">
          <span class="snap-sent-icon">👎</span>
          <span>Negative</span>
        </button>
      </div>

      <!-- Description -->
      <p class="snap-label">Describe what you see <span class="snap-optional">(optional)</span></p>
      <textarea id="snap-description"
                class="snap-textarea"
                placeholder="e.g. Water leak near the main entrance…
or — Beautiful mural on the east wall!"
                maxlength="500"
                rows="3"></textarea>
      <div class="snap-char-count"><span id="snap-char-cur">0</span>/500</div>

      <!-- Submit -->
      <button class="snap-submit-btn" id="snap-submit-btn">
        <span id="snap-submit-label">Save Snapshot &amp; Feedback</span>
        <span id="snap-submit-spinner" class="snap-spinner snap-spinner-hidden"></span>
      </button>
    `;

    document.body.appendChild(sheet);
    this._sheet = sheet;

    // Animate in
    requestAnimationFrame(() => sheet.classList.add("snap-sheet-visible"));

    // Wire up events
    document.getElementById("snap-close-btn")!
      .addEventListener("click", () => this._closeSheet());

    document.getElementById("snap-sent-pos")!
      .addEventListener("click", () => this._setSentiment("positive"));

    document.getElementById("snap-sent-neg")!
      .addEventListener("click", () => this._setSentiment("negative"));

    const textarea = document.getElementById("snap-description") as HTMLTextAreaElement;
    textarea.addEventListener("input", () => {
      const cur = document.getElementById("snap-char-cur");
      if (cur) cur.textContent = String(textarea.value.length);
    });

    document.getElementById("snap-submit-btn")!
      .addEventListener("click", () => this._submit());

    // Allow swipe-down to close
    this._enableSwipeClose(sheet);
  }

  private _removeSheet(): void {
    this._sheet?.remove();
    this._sheet = null;
    this._isOpen = false;
  }

  private _closeSheet(): void {
    if (!this._sheet) return;
    this._sheet.classList.remove("snap-sheet-visible");
    setTimeout(() => this._removeSheet(), 320);
  }

  // ─────────────────────────────────────────────────
  // Sentiment toggle
  // ─────────────────────────────────────────────────
  private _setSentiment(s: "positive" | "negative"): void {
    this._sentiment = s;
    document.getElementById("snap-sent-pos")?.classList.toggle("snap-sent-active", s === "positive");
    document.getElementById("snap-sent-neg")?.classList.toggle("snap-sent-active", s === "negative");
    document.getElementById("snap-sent-pos")?.classList.toggle("snap-sent-neg-active", false);
    document.getElementById("snap-sent-neg")?.classList.toggle("snap-sent-neg-active", s === "negative");
  }

  // ─────────────────────────────────────────────────
  // Swipe-down to close
  // ─────────────────────────────────────────────────
  private _enableSwipeClose(sheet: HTMLDivElement): void {
    let startY = 0;
    sheet.addEventListener("touchstart", (e) => {
      startY = e.touches[0].clientY;
    }, { passive: true });
    sheet.addEventListener("touchend", (e) => {
      const delta = e.changedTouches[0].clientY - startY;
      if (delta > 60) this._closeSheet();
    }, { passive: true });
  }

  // ═══════════════════════════════════════════════
  // Submit — upload image → insert DB row
  // ═══════════════════════════════════════════════
  private async _submit(): Promise<void> {
    const user = getUser();
    if (!user) {
      this._showToast("Please log in first", "error");
      return;
    }

    if (!this._capturedBlob) {
      this._showToast("No snapshot captured", "error");
      return;
    }

    const description = (
      document.getElementById("snap-description") as HTMLTextAreaElement
    ).value.trim();

    // Lock UI
    this._setSubmitting(true);

    try {
      // ── 1. Upload image to storage bucket ───────────
      const ts = Date.now();
      const safeEmail = user.email.replace(/[^a-zA-Z0-9._-]/g, "_");
      const storagePath = `${safeEmail}/${ts}.jpg`;

      const { data: uploadData, error: uploadError } = await supabase.storage
        .from("snapshots")
        .upload(storagePath, this._capturedBlob, {
          contentType: "image/jpeg",
          upsert: false,
        });

      if (uploadError) {
        throw new Error(`Image upload failed: ${uploadError.message}`);
      }

      const imageUrl = uploadData!.publicUrl;

      // ── 2. Insert DB record ──────────────────────────
      const cam = getCameraPos();

      const { error: dbError } = await supabase.from("ar_snapshots").insert({
        user_name: user.name,
        user_email: user.email,
        image_url: imageUrl,
        image_path: storagePath,
        description: description || null,
        sentiment: this._sentiment,
        pos_x: cam.x,
        pos_y: cam.y,
        pos_z: cam.z,
      });

      if (dbError) {
        throw new Error(`Database save failed: ${dbError.message}`);
      }

      // ── 3. Success ───────────────────────────────────
      this._closeSheet();

      const emoji = this._sentiment === "positive" ? "👍" : "👎";
      this._showToast(
        `${emoji} Snapshot saved! ${this._sentiment === "positive" ? "Great feedback!" : "We'll look into it."}`,
        "success"
      );

      // Clean up preview object URL
      if (this._previewUrl) {
        URL.revokeObjectURL(this._previewUrl);
        this._previewUrl = null;
      }
      this._capturedBlob = null;

    } catch (err: any) {
      console.error("[SnapshotUI] Submit error:", err);
      this._showToast(err.message || "Something went wrong", "error");
      this._setSubmitting(false);
    }
  }

  // ─────────────────────────────────────────────────
  // Loading state
  // ─────────────────────────────────────────────────
  private _setSubmitting(loading: boolean): void {
    const btn = document.getElementById("snap-submit-btn") as HTMLButtonElement | null;
    const label = document.getElementById("snap-submit-label");
    const spinner = document.getElementById("snap-submit-spinner");
    if (!btn || !label || !spinner) return;
    btn.disabled = loading;
    label.textContent = loading ? "Saving…" : "Save Snapshot & Feedback";
    spinner.classList.toggle("snap-spinner-hidden", !loading);
  }

  // ─────────────────────────────────────────────────
  // Toast notification
  // ─────────────────────────────────────────────────
  private _showToast(
    message: string,
    type: "success" | "error" = "success"
  ): void {
    document.querySelectorAll(".snap-toast").forEach((t) => t.remove());

    const toast = document.createElement("div");
    toast.className = "snap-toast";
    toast.style.borderColor =
      type === "success"
        ? "rgba(74,222,128,.3)"
        : "rgba(239,68,68,.3)";
    toast.innerHTML = `
      <span class="snap-toast-dot" style="background:${
        type === "success" ? "#4ade80" : "#ef4444"
      }"></span>
      <span style="color:#fff;font-size:13px;font-family:'Inter',system-ui,sans-serif">
        ${message}
      </span>
    `;
    document.body.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transition = "opacity .3s";
      setTimeout(() => toast.remove(), 350);
    }, 3200);
  }

  // ═══════════════════════════════════════════════
  // Styles
  // ═══════════════════════════════════════════════
  private _injectStyles(): void {
    if (document.getElementById("snapshot-ui-styles")) return;
    const s = document.createElement("style");
    s.id = "snapshot-ui-styles";
    s.textContent = `
      /* ── Camera flash animation ──────────────── */
      @keyframes snap-flash {
        0%   { opacity: .6; }
        100% { opacity: 0; }
      }

      /* ═══════════════════════════════════════════
         FAB — same look as search FAB (blue, circle)
         ═══════════════════════════════════════════ */
      .snapshot-fab {
        position: fixed;
        bottom: 398px;
        right: 24px;
        width: 56px;
        height: 56px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.28);
        background: linear-gradient(135deg, rgba(59, 130, 246, 0.95) 0%, rgba(37, 99, 235, 0.95) 100%);
        box-shadow:
          0 12px 40px rgba(59, 130, 246, 0.5),
          0 4px 16px rgba(0, 0, 0, 0.2),
          inset 0 1px 0 rgba(255, 255, 255, 0.3);
        backdrop-filter: blur(20px) saturate(180%);
        -webkit-backdrop-filter: blur(20px) saturate(180%);
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        z-index: 10000;
        transition: all 0.32s cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      .snapshot-fab:hover {
        transform: translateY(-3px) scale(1.03);
        box-shadow:
          0 16px 50px rgba(59, 130, 246, 0.6),
          0 6px 20px rgba(0, 0, 0, 0.25),
          inset 0 1px 0 rgba(255, 255, 255, 0.35);
      }
      .snapshot-fab:active { transform: translateY(0) scale(0.98); }
      .snapshot-fab svg { width: 24px; height: 24px; stroke: white; fill: none; }

      @media (max-width: 480px) {
        .snapshot-fab { bottom: 382px; right: 12px; }
      }

      /* ═══════════════════════════════════════════
         Bottom sheet
         ═══════════════════════════════════════════ */
      .snap-sheet {
        position: fixed;
        bottom: 0;
        left: 0;
        right: 0;
        z-index: 10010;
        background: linear-gradient(160deg, #131b2d, #1a2440);
        border: 1px solid rgba(122,211,255,.22);
        border-bottom: none;
        border-radius: 24px 24px 0 0;
        padding: 0 20px 32px;
        max-height: 86svh;
        overflow-y: auto;
        transform: translateY(100%);
        transition: transform .32s cubic-bezier(.32,1,.6,1);
        overscroll-behavior: contain;
        font-family: 'Inter', system-ui, sans-serif;
      }
      .snap-sheet-visible {
        transform: translateY(0);
      }

      /* handle */
      .snap-handle-row {
        display: flex;
        justify-content: center;
        padding: 12px 0 8px;
      }
      .snap-handle {
        width: 38px;
        height: 4px;
        border-radius: 100px;
        background: rgba(255,255,255,.18);
      }

      /* header */
      .snap-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 16px;
      }
      .snap-title {
        font-size: 17px;
        font-weight: 700;
        color: #f3f7ff;
        letter-spacing: -.3px;
      }
      .snap-close-btn {
        width: 32px;
        height: 32px;
        border-radius: 50%;
        border: none;
        background: rgba(255,255,255,.1);
        color: rgba(255,255,255,.7);
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background .15s;
        padding: 0;
      }
      .snap-close-btn:active { background: rgba(255,255,255,.2); }

      /* image preview */
      .snap-preview-wrap {
        position: relative;
        border-radius: 16px;
        overflow: hidden;
        margin-bottom: 18px;
        background: rgba(0,0,0,.3);
        box-shadow: 0 4px 24px rgba(0,0,0,.4);
      }
      .snap-preview-img {
        width: 100%;
        display: block;
        max-height: 220px;
        object-fit: contain;
        background: #0e1422;
      }
      .snap-preview-badge {
        position: absolute;
        bottom: 10px;
        right: 10px;
        background: rgba(0,0,0,.55);
        color: rgba(255,255,255,.75);
        font-size: 11px;
        font-weight: 600;
        padding: 4px 10px;
        border-radius: 100px;
        backdrop-filter: blur(8px);
        letter-spacing: .4px;
        text-transform: uppercase;
      }

      /* label */
      .snap-label {
        font-size: 13px;
        font-weight: 600;
        color: rgba(255,255,255,.6);
        margin: 0 0 10px;
        text-transform: uppercase;
        letter-spacing: .6px;
      }
      .snap-optional {
        font-weight: 400;
        color: rgba(255,255,255,.3);
        text-transform: none;
        letter-spacing: 0;
      }

      /* sentiment buttons */
      .snap-sentiment-row {
        display: flex;
        gap: 12px;
        margin-bottom: 20px;
      }
      .snap-sent-btn {
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        padding: 13px 10px;
        border-radius: 14px;
        border: 1.5px solid rgba(255,255,255,.1);
        background: rgba(255,255,255,.06);
        color: rgba(255,255,255,.55);
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        font-family: 'Inter', system-ui, sans-serif;
        transition: all .18s;
      }
      .snap-sent-icon { font-size: 18px; }

      /* positive active */
      .snap-sent-btn.snap-sent-active {
        background: rgba(74,222,128,.15);
        border-color: rgba(74,222,128,.45);
        color: #4ade80;
        box-shadow: 0 0 16px rgba(74,222,128,.15);
      }
      /* negative active */
      .snap-sent-btn.snap-sent-neg-active {
        background: rgba(239,68,68,.15);
        border-color: rgba(239,68,68,.45);
        color: #f87171;
        box-shadow: 0 0 16px rgba(239,68,68,.15);
      }

      /* textarea */
      .snap-textarea {
        width: 100%;
        background: rgba(255,255,255,.06);
        border: 1.5px solid rgba(255,255,255,.1);
        border-radius: 14px;
        color: #fff;
        font-size: 14px;
        font-family: 'Inter', system-ui, sans-serif;
        padding: 14px 16px;
        resize: none;
        outline: none;
        box-sizing: border-box;
        transition: border-color .18s;
        line-height: 1.5;
      }
      .snap-textarea:focus {
        border-color: rgba(139,92,246,.55);
        background: rgba(139,92,246,.06);
      }
      .snap-textarea::placeholder {
        color: rgba(255,255,255,.25);
      }
      .snap-char-count {
        text-align: right;
        font-size: 11px;
        color: rgba(255,255,255,.25);
        margin: 4px 2px 18px;
      }

      /* submit button */
      .snap-submit-btn {
        width: 100%;
        padding: 16px;
        border-radius: 16px;
        border: none;
        background: linear-gradient(135deg, #7ad3ff, #a07cff);
        color: #090d16;
        font-size: 15px;
        font-weight: 700;
        cursor: pointer;
        font-family: 'Inter', system-ui, sans-serif;
        box-shadow: 0 8px 24px rgba(122,211,255,.24);
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 10px;
        transition: transform .14s, box-shadow .14s;
      }
      .snap-submit-btn:active { transform: scale(.97); }
      .snap-submit-btn:disabled {
        opacity: .6;
        cursor: not-allowed;
        transform: none;
      }

      /* spinner */
      .snap-spinner {
        width: 16px;
        height: 16px;
        border-radius: 50%;
        border: 2px solid rgba(255,255,255,.25);
        border-top-color: #fff;
        animation: snap-spin .65s linear infinite;
        flex-shrink: 0;
      }
      .snap-spinner-hidden { display: none; }
      @keyframes snap-spin { to { transform: rotate(360deg); } }

      /* ═══════════════════════════════════════════
         Toast
         ═══════════════════════════════════════════ */
      .snap-toast {
        position: fixed;
        bottom: 32px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 10020;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 13px 20px;
        border-radius: 16px;
        background: rgba(22,22,22,.94);
        border: 1px solid;
        backdrop-filter: blur(16px);
        box-shadow: 0 8px 32px rgba(0,0,0,.5);
        white-space: nowrap;
        animation: snap-toast-in .28s ease-out;
      }
      .snap-toast-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        flex-shrink: 0;
      }
      @keyframes snap-toast-in {
        from { transform: translateX(-50%) translateY(16px); opacity: 0; }
        to   { transform: translateX(-50%) translateY(0);   opacity: 1; }
      }
    `;
    document.head.appendChild(s);
  }

  // ═══════════════════════════════════════════════
  // Cleanup
  // ═══════════════════════════════════════════════
  dispose(): void {
    this._fab?.remove();
    this._removeSheet();
    if (this._previewUrl) URL.revokeObjectURL(this._previewUrl);
    document.getElementById("snapshot-ui-styles")?.remove();
  }
}

// ─────────────────────────────────────────────────
// Singleton factory
// ─────────────────────────────────────────────────
let _instance: SnapshotUI | null = null;
export function initSnapshotUI(): SnapshotUI {
  if (!_instance) {
    _instance = new SnapshotUI();
    console.log("[SnapshotUI] Initialized — camera FAB at 398px");
  }
  return _instance;
}
