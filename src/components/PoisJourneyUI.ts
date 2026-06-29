// ═══════════════════════════════════════════════════════════════
// POIS JOURNEY UI — `pj_*` DB tables + `pj_snapshots` storage bucket only
// Progress bar + distance display + auto-snapshot review popup + completion screen
// ═══════════════════════════════════════════════════════════════

import {
  supabase,
  storagePublicUrl,
  resolveStoragePublicUrl,
  extractStorageObjectPath,
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
} from "../data/supabaseClient";
import { DEFAULT_ADMIN_EMAIL, getPjOwner } from "../data/featureFlags";
import { getJourneyManager, PJPoi } from "./PoisJourneyManager";
import {
  formatDateInFeatureTimeZone,
  formatDateTimeInFeatureTimeZone,
  formatPdfCapturedAt,
  getFeatureTimeZoneLabel,
} from "../utils/timezone";
import {
  validatePjUser,
  validateRecordingPresent,
  validateSnapshotPresent,
} from "../utils/utils";
import { clearPJNewProfileFlag, getPJStoredUser, normalizePJEmail } from "../auth/pjLogin";

const MIN_RECORDING_SECONDS = 10;
const MAX_RECORDING_SECONDS = 10;
const RECORDING_TIMESLICE_MS = 250;
const RECORDING_IN_PROGRESS_LABEL = "Recording in Progress";
const RECORDING_WAIT_MSG =
  "Please wait for the countdown to finish.";
const MIN_RECORDING_TOO_SHORT_MSG = "Recording must be at least 10 seconds long.";

type RecordingCountdownUi = {
  recordingUi: HTMLElement;
  countdownEl: HTMLElement;
  messageEl: HTMLElement;
  statusTextEl: HTMLElement;
};

// ─────────────────────────────────────────────────
// Screenshot capture — reuse from SnapshotUI
// ─────────────────────────────────────────────────
let _renderer: any = null;
let _scene: any = null;
let _camera: any = null;

export function installPJFrameCache(renderer: any, scene: any, camera: any): void {
  _renderer = renderer;
  _scene = scene;
  _camera = camera;
}

async function captureScreenshot(): Promise<Blob> {
  const canvas = (_renderer?.domElement as HTMLCanvasElement | null)
    ?? (document.querySelector("canvas") as HTMLCanvasElement | null);

  if (!canvas) throw new Error("No canvas found");

  if (_renderer && _camera) {
    try {
      let sceneToRender = _scene;
      if (!sceneToRender) {
        let node: any = _camera;
        while (node?.parent) node = node.parent;
        sceneToRender = node;
      }
      if (sceneToRender) _renderer.render(sceneToRender, _camera);
    } catch (e) {
      console.warn("[PJUI] Re-render failed:", e);
    }
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob && blob.size > 1000) {
          resolve(blob);
        } else {
          requestAnimationFrame(() => {
            if (_renderer && _scene && _camera) {
              try { _renderer.render(_scene, _camera); } catch { }
            }
            canvas.toBlob(
              (blob2) => blob2 ? resolve(blob2) : reject(new Error("Empty blob")),
              "image/jpeg", 0.85
            );
          });
        }
      },
      "image/jpeg", 0.85
    );
  });
}

function getUser(): { name: string; email: string } | null {
  const u = (window as any).APP_USER;
  if (!u?.email) return null;
  return {
    name: u.name || u.email,
    email: normalizePJEmail(u.email),
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ─────────────────────────────────────────────────
// Main UI class
// ─────────────────────────────────────────────────
export class PoisJourneyUI {
  private _progressBar: HTMLDivElement | null = null;
  private _distanceBar: HTMLDivElement | null = null;
  private _reviewSheet: HTMLDivElement | null = null;
  private _customPointSheet: HTMLDivElement | null = null;
  private _additionalIssuePrompt: HTMLDivElement | null = null;
  private _completionOverlay: HTMLDivElement | null = null;
  private _startOverlay: HTMLDivElement | null = null;
  private _localizeOverlay: HTMLDivElement | null = null;
  private _captureOverlay: HTMLDivElement | null = null;
  private _capturedBlob: Blob | null = null;
  private _previewUrl: string | null = null;
  private _capturedVideoBlob: Blob | null = null;
  private _videoPosterBlob: Blob | null = null;
  private _videoPreviewUrl: string | null = null;
  private _videoDurationSeconds = 0;
  private _jspdfPreloadStarted = false;
  private _captureMediaType: "image" | "video" = "image";
  private _activeRecorder: MediaRecorder | null = null;
  private _recordingStream: MediaStream | null = null;
  private _recordingChunks: Blob[] = [];
  private _recordingTimerId: ReturnType<typeof setInterval> | null = null;
  private _recordingLimitTimerId: ReturnType<typeof setTimeout> | null = null;
  private _recordingStartedAt = 0;
  private _recordingUiRestore: (() => void) | null = null;
  private _recordingRenderRaf: number | null = null;
  private _rating: number = 5;
  private _sentiment: "positive" | "negative" = "positive";

  // Smooth distance interpolation
  private _displayedDistance: number = -1;
  private _targetDistance: number = -1;
  private _smoothRAF: number | null = null;
  private _customPointBlob: Blob | null = null;
  private _customPointPreviewUrl: string | null = null;
  private _customPointVideoBlob: Blob | null = null;
  private _customPointVideoPosterBlob: Blob | null = null;
  private _customPointVideoPreviewUrl: string | null = null;
  private _customPointVideoDuration = 0;
  private _customPointMediaType: "image" | "video" = "image";
  private _customPointRating: number = 5;
  private _customPointSentiment: "positive" | "negative" = "positive";
  /** Set when journey completes; used for PDF after “additional issues” / custom point flow. */
  private _pdfCompletionDetail: {
    journeyId: string;
    totalPois: number;
    elapsedSeconds: number;
    totalDistance: number;
  } | null = null;
  /** Community issues submitted during post-journey flow; included when user exports PDF after “Not now”. */
  private _sessionExtraIssues: Array<{
    title: string;
    review_text: string;
    rating: number;
    image_url: string;
    video_url?: string;
    video_path?: string;
    duration_seconds?: number;
  }> = [];
  private _pdfExportPopup: HTMLDivElement | null = null;
  private _journeyRestartPopup: HTMLDivElement | null = null;
  private _journeyChromeObserver: MutationObserver | null = null;

  constructor() {
    this._injectStyles();
    this._listenToEvents();
  }

  // ═══════════════════════════════════════════════
  // EVENT LISTENERS
  // ═══════════════════════════════════════════════
  private _listenToEvents(): void {
    window.addEventListener("pj-journey-started", (() => {
      document.body.classList.add("pj-journey-active");
      this._showProgressBar();
      this._showDistanceBar();
      this._updateProgressBar();
      this._sessionExtraIssues = [];
      this._preloadJsPdfEngine();
      this._startJourneyChromeVisibilityObserver();
    }) as EventListener);

    window.addEventListener("pj-poi-reached", ((e: CustomEvent) => {
      this._onPoiReached(e.detail);
    }) as EventListener);

    window.addEventListener("pj-distance-update", ((e: CustomEvent) => {
      this._updateDistanceDisplay(e.detail.distance, e.detail.poi, e.detail.index);
    }) as EventListener);

    window.addEventListener("pj-poi-advanced", ((e: CustomEvent) => {
      this._setJourneyChromeDuringCapture(false);
      window.dispatchEvent(new CustomEvent("pj-snapshot-capture-hide-destination", { detail: { hide: false } }));
      this._updateProgressBar();
      if (e.detail?.poi) {
        this._updateDistanceDisplay(
          getJourneyManager().currentDistance,
          e.detail.poi,
          e.detail.index,
        );
      }
    }) as EventListener);

    window.addEventListener("pj-journey-complete", ((e: CustomEvent) => {
      document.body.classList.remove("pj-journey-active");
      this._stopJourneyChromeVisibilityObserver();
      this._showCompletionScreen(e.detail);
    }) as EventListener);

    window.addEventListener("pj-journey-chrome-sync", (() => {
      this._syncJourneyChromeDisplay();
    }) as EventListener);
  }

  // ═══════════════════════════════════════════════
  // START JOURNEY OVERLAY
  // ═══════════════════════════════════════════════
  private _waitForWorldLocalization(): Promise<boolean> {
    return new Promise((resolve) => {
      let done = false;
      let pollId: number | null = null;
      let timeoutId: number | null = null;
      let settleId: number | null = null;
      let stableTicks = 0;

      const cleanup = () => {
        if (pollId !== null) window.clearInterval(pollId);
        if (timeoutId !== null) window.clearTimeout(timeoutId);
        if (settleId !== null) window.clearTimeout(settleId);
        window.removeEventListener("pj-localization-complete", onComplete as EventListener);
        window.removeEventListener("pj-localization-failed", onFailed as EventListener);
        window.removeEventListener("zcomponent-localized", onLocalized as EventListener);
        (window as unknown as { __pjJourneyAwaitingLocalize?: boolean }).__pjJourneyAwaitingLocalize = false;
      };

      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        cleanup();
        document.body.classList.remove("pj-awaiting-world-localize");
        if (ok) {
          window.dispatchEvent(new CustomEvent("pj-media-visible"));
          window.dispatchEvent(new CustomEvent("pj-journey-chrome-sync"));
        }
        resolve(ok);
      };

      const isReady = () => this._isWorldLocalizationReady();

      const tryFinishWhenReady = () => {
        if (!isReady()) {
          stableTicks = 0;
          return;
        }
        stableTicks += 1;
        if (stableTicks < 2) return;
        finish(true);
      };

      const onComplete = () => tryFinishWhenReady();
      const onFailed = () => finish(false);
      const onLocalized = () => tryFinishWhenReady();

      window.addEventListener("pj-localization-complete", onComplete as EventListener);
      window.addEventListener("pj-localization-failed", onFailed as EventListener);
      window.addEventListener("zcomponent-localized", onLocalized as EventListener);

      (window as unknown as { __pjJourneyAwaitingLocalize?: boolean }).__pjJourneyAwaitingLocalize = true;
      document.body.classList.add("pj-awaiting-world-localize");

      if (isReady()) {
        settleId = window.setTimeout(() => tryFinishWhenReady(), 400);
      } else {
        window.dispatchEvent(new CustomEvent("pj-localization-start"));
      }

      pollId = window.setInterval(tryFinishWhenReady, 300);
      timeoutId = window.setTimeout(() => finish(false), 100000);
    });
  }

  /** True when Zappar world tracking is ready and the scan card is gone. */
  private _isWorldLocalizationReady(): boolean {
    if (document.body.classList.contains("navme-surface-scanning")) return false;
    if (document.body.classList.contains("zcomponent-localized")) return true;
    return this._isScanUiDismissed();
  }

  private _isPanelVisuallyHidden(el: HTMLElement): boolean {
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return true;
    if (parseFloat(style.opacity) < 0.05) return true;
    return false;
  }

  private _isScanUiDismissed(): boolean {
    const markers = document.querySelectorAll(".navme-tracker-message");
    for (let i = 0; i < markers.length; i++) {
      const el = markers[i] as HTMLElement;
      if (el.offsetWidth > 8 && el.offsetHeight > 8 && !this._isPanelVisuallyHidden(el)) return false;
    }
    const sdkPanels = document.querySelectorAll(
      ".zappar-placement-ui__text, [class*='zappar'][class*='ui'], [class*='zappar'][class*='tracker']"
    );
    for (let i = 0; i < sdkPanels.length; i++) {
      const el = sdkPanels[i] as HTMLElement;
      if (el.offsetWidth >= 80 && el.offsetHeight >= 40 && !this._isPanelVisuallyHidden(el)) return false;
    }
    return true;
  }

  /**
   * Run world localization first, then show the SpaceCheck XR welcome screen.
   * Called on app init so the journey card appears only after the scan UI dismisses.
   */
  async beginJourneyFlow(): Promise<void> {
    (window as unknown as { __pjSuppressNavSearch?: boolean }).__pjSuppressNavSearch = true;

    let localized = false;
    while (!localized) {
      localized = await this._waitForWorldLocalization();
      if (localized) break;

      const nextAction = await this._showLocalizationRetryDialog();
      if (nextAction === "exit") {
        (window as unknown as { __pjSuppressNavSearch?: boolean }).__pjSuppressNavSearch = false;
        return;
      }
    }

    window.setTimeout(() => this.showStartOverlay(), 350);
  }

  private async _ensureLocalizedForJourney(): Promise<boolean> {
    if (this._isWorldLocalizationReady()) return true;

    let localized = false;
    while (!localized) {
      localized = await this._waitForWorldLocalization();
      if (localized) return true;

      const nextAction = await this._showLocalizationRetryDialog();
      if (nextAction === "exit") {
        this.showStartOverlay();
        return false;
      }
    }
    return true;
  }

  private _showLocalizationRetryDialog(): Promise<"exit" | "retry"> {
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "pj-localize-fail-overlay";
      overlay.innerHTML = `
        <div class="pj-localize-fail-card">
          <h3 class="pj-localize-fail-title">Room scan timed out</h3>
          <p class="pj-localize-fail-desc">
            We couldn't finish mapping the room in 100 seconds. You can exit or try scanning again.
          </p>
          <div class="pj-localize-fail-actions">
            <button type="button" class="pj-localize-fail-btn pj-localize-fail-exit" id="pj-localize-exit-btn">Exit</button>
            <button type="button" class="pj-localize-fail-btn pj-localize-fail-retry" id="pj-localize-retry-btn">Retry</button>
          </div>
        </div>
      `;

      const done = (choice: "exit" | "retry") => {
        overlay.classList.remove("pj-visible");
        setTimeout(() => {
          overlay.remove();
          resolve(choice);
        }, 180);
      };

      document.body.appendChild(overlay);
      requestAnimationFrame(() => overlay.classList.add("pj-visible"));

      (overlay.querySelector("#pj-localize-exit-btn") as HTMLButtonElement | null)
        ?.addEventListener("click", () => done("exit"));
      (overlay.querySelector("#pj-localize-retry-btn") as HTMLButtonElement | null)
        ?.addEventListener("click", () => done("retry"));
    });
  }

  showStartOverlay(): void {
    const mgr = getJourneyManager();
    const appUser = (window as { APP_USER?: { email?: string } }).APP_USER;
    const storedUser = getPJStoredUser();
    const isNewProfile = storedUser?.isNewProfile === true;
    const userEmail = String(appUser?.email || storedUser?.email || "").trim();
    const safeUserEmail = userEmail
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

    const welcomeTitle = isNewProfile
      ? "Welcome to SpaceCheck XR"
      : (userEmail ? `Welcome Back, ${safeUserEmail} 👋` : "SpaceCheck XR");
    const welcomeDesc = isNewProfile
      ? "Please complete your profile to continue."
      : "Ready to continue your spatial inspection?";
    const startBtnLabel = isNewProfile ? "Get Started" : "Start Inspection";

    this._startOverlay?.remove();
    this._localizeOverlay?.remove();
    document.body.classList.remove("pj-awaiting-world-localize");
    window.dispatchEvent(new CustomEvent("pj-media-visible"));
    window.dispatchEvent(new CustomEvent("pj-journey-chrome-sync"));

    const overlay = document.createElement("div");
    overlay.id = "pj-start-overlay";
    overlay.className = "pj-start-overlay pj-start-overlay--force-show";
    overlay.innerHTML = `
      <div class="pj-start-card">
        <div class="pj-start-brand">
          <div class="pj-start-icon" aria-hidden="true"><svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="#1D242B" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6M9 16h4"/></svg></div>
          <h2 class="pj-start-title">${welcomeTitle}</h2>
        </div>
        <p class="pj-start-desc">${welcomeDesc}</p>
        <div class="pj-start-steps">
          <div class="pj-step"><span class="pj-step-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg></span><p class="pj-step-text"><strong>Navigate</strong> to each stop</p></div>
          <div class="pj-step"><span class="pj-step-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></span><p class="pj-step-text"><strong>Capture</strong> a 10s recording and snapshot at each stop</p></div>
          <div class="pj-step"><span class="pj-step-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8"/></svg></span><p class="pj-step-text"><strong>Submit</strong> notes for your visit report</p></div>
        </div>
        <button class="pj-start-btn" id="pj-start-btn">
          <span>${startBtnLabel}</span><svg class="pj-start-btn-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
        </button>
      </div>
    `;
    document.body.appendChild(overlay);
    this._startOverlay = overlay;
    (window as unknown as { __pjSuppressNavSearch?: boolean }).__pjSuppressNavSearch = false;

    overlay.style.setProperty("visibility", "visible", "important");
    overlay.style.setProperty("pointer-events", "auto", "important");
    overlay.style.setProperty("z-index", "25000", "important");

    requestAnimationFrame(() => {
      overlay.classList.add("pj-visible");
      overlay.style.setProperty("opacity", "1", "important");
    });

    document.getElementById("pj-start-btn")!.addEventListener("click", async () => {
      clearPJNewProfileFlag();
      overlay.classList.remove("pj-visible");
      setTimeout(() => {
        overlay.remove();
        if (this._startOverlay === overlay) this._startOverlay = null;
      }, 350);

      if (!(await this._ensureLocalizedForJourney())) return;

      await mgr.startJourney();
    });
  }

  // ═══════════════════════════════════════════════
  // AFTER FULL JOURNEY: ADDITIONAL ISSUES PROMPT + CUSTOM POINT SHEET
  // ═══════════════════════════════════════════════

  private _closeAdditionalIssuePrompt(): void {
    if (!this._additionalIssuePrompt) return;
    this._additionalIssuePrompt.classList.remove("pj-visible");
    setTimeout(() => {
      this._additionalIssuePrompt?.remove();
      this._additionalIssuePrompt = null;
    }, 280);
  }

  /** After journey complete: repeat until user taps “Not now”, then show PDF export only. */
  private _showAdditionalIssuePrompt(detail: {
    journeyId: string;
    totalPois: number;
    elapsedSeconds: number;
    totalDistance: number;
  }): void {
    this._closeAdditionalIssuePrompt();

    const overlay = document.createElement("div");
    overlay.id = "pj-additional-issue-prompt";
    overlay.className = "pj-additional-issue-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "pj-additional-issue-title");
    overlay.innerHTML = `
      <div class="pj-additional-issue-card">
        <h3 id="pj-additional-issue-title" class="pj-additional-issue-title">Any additional issues?</h3>
        <p class="pj-additional-issue-desc">
          You can add more issues with a 10s recording, snapshot, and details. When you’re finished, tap <strong>Not now</strong> to export your PDF report.
        </p>
        <div class="pj-additional-issue-actions">
          <button type="button" class="pj-additional-issue-secondary" id="pj-additional-issue-dismiss">Not now</button>
          <button type="button" class="pj-additional-issue-primary" id="pj-additional-issue-add">Add new issues</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    this._additionalIssuePrompt = overlay;

    requestAnimationFrame(() => overlay.classList.add("pj-visible"));

    overlay.querySelector("#pj-additional-issue-dismiss")?.addEventListener("click", () => {
      this._closeAdditionalIssuePrompt();
      this._proceedToPdfExport();
    });
    overlay.querySelector("#pj-additional-issue-add")?.addEventListener("click", () => {
      this._closeAdditionalIssuePrompt();
      window.setTimeout(() => this._openCustomPointSheet(), 220);
    });
  }

  /** After “Not now” or cancel on new issue — show journey-complete PDF export. */
  private _proceedToPdfExport(): void {
    const detail = this._pdfCompletionDetail;
    if (!detail) return;
    this._showPdfExportPopup(detail);
  }

  private _closePdfExportPopup(): void {
    if (!this._pdfExportPopup) return;
    this._pdfExportPopup.classList.remove("pj-visible");
    setTimeout(() => {
      this._pdfExportPopup?.remove();
      this._pdfExportPopup = null;
    }, 280);
  }

  /**
   * Shown only after “Not now” on additional issues — celebration + stats + download PDF in one place.
   */
  private _showPdfExportPopup(detail: {
    journeyId: string;
    totalPois: number;
    elapsedSeconds: number;
    totalDistance: number;
  }): void {
    this._closePdfExportPopup();

    const extraCount = this._sessionExtraIssues.length;
    const mins = Math.floor(detail.elapsedSeconds / 60);
    const secs = detail.elapsedSeconds % 60;
    const distM = detail.totalDistance.toFixed(1);

    const overlay = document.createElement("div");
    overlay.id = "pj-pdf-export-popup";
    overlay.className = "pj-pdf-export-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "pj-pdf-done-title");
    overlay.innerHTML = `
      <div class="pj-completion-card pj-pdf-export-inner">
        <div class="pj-completion-accent" aria-hidden="true"></div>
        <p class="pj-completion-eyebrow">Journey successful</p>
        <h2 id="pj-pdf-done-title" class="pj-completion-title">Your experience is complete</h2>
        <p class="pj-completion-subtitle">All ${detail.totalPois} checkpoints reviewed. Export your report when ready.</p>
<div class="pj-stats-grid">
          <div class="pj-stat">
            <div class="pj-stat-value">${detail.totalPois}</div>
            <div class="pj-stat-label">Stops visited</div>
          </div>
          <div class="pj-stat">
            <div class="pj-stat-value">${mins}:${secs < 10 ? "0" + secs : secs}</div>
            <div class="pj-stat-label">Time taken</div>
          </div>
          <div class="pj-stat">
            <div class="pj-stat-value">${distM}m</div>
            <div class="pj-stat-label">Distance</div>
          </div>
        </div>

        <p class="pj-additional-issue-desc pj-pdf-export-blurb">
          ${extraCount > 0
            ? `Your PDF will include this visit plus <strong>${extraCount}</strong> added issue${extraCount === 1 ? "" : "s"}.`
            : "Download your SpaceCheck XR report as a PDF below."}
        </p>
        <div class="pj-additional-issue-actions pj-additional-issue-actions--single">
          <button type="button" class="pj-additional-issue-primary pj-done-btn pj-pdf-export-download" id="pj-pdf-export-btn">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            <span id="pj-pdf-export-label">Download report</span>
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    this._pdfExportPopup = overlay as HTMLDivElement;

    requestAnimationFrame(() => overlay.classList.add("pj-visible"));
    this._preloadJsPdfEngine();

    overlay.querySelector("#pj-pdf-export-btn")?.addEventListener("click", () => {
      void this._generatePDFReport(detail, {
        extraIssues: [...this._sessionExtraIssues],
        pdfButtonId: "pj-pdf-export-btn",
        pdfLabelId: "pj-pdf-export-label",
      }).then(() => {
        this._sessionExtraIssues = [];
        this._closePdfExportPopup();
        window.setTimeout(() => this._showJourneyRestartPrompt(), 320);
      });
    });
  }

  private _closeJourneyRestartPrompt(): void {
    if (!this._journeyRestartPopup) return;
    this._journeyRestartPopup.classList.remove("pj-visible");
    setTimeout(() => {
      this._journeyRestartPopup?.remove();
      this._journeyRestartPopup = null;
    }, 280);
  }

  /** After journey + PDF flow: offer a single restart that reloads the app. */
  private _showJourneyRestartPrompt(): void {
    this._closeJourneyRestartPrompt();

    const overlay = document.createElement("div");
    overlay.id = "pj-journey-restart-prompt";
    overlay.className = "pj-additional-issue-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "pj-journey-restart-title");
    overlay.innerHTML = `
      <div class="pj-additional-issue-card">
        <h3 id="pj-journey-restart-title" class="pj-additional-issue-title">Start again?</h3>
        <p class="pj-additional-issue-desc">
          Your walkthrough and PDF export are complete. Do you want to start the experience again?
        </p>
        <div class="pj-additional-issue-actions">
          <button type="button" class="pj-additional-issue-secondary" id="pj-journey-restart-cancel">Cancel</button>
          <button type="button" class="pj-additional-issue-primary" id="pj-journey-restart-yes">Yes, restart</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    this._journeyRestartPopup = overlay;

    requestAnimationFrame(() => overlay.classList.add("pj-visible"));

    overlay.querySelector("#pj-journey-restart-yes")?.addEventListener("click", () => {
      window.location.reload();
    });
    overlay.querySelector("#pj-journey-restart-cancel")?.addEventListener("click", () => {
      this._exitApplication();
    });
  }

  /** Leave the session entirely (not just dismiss a dialog). */
  private _exitApplication(): void {
    const w = window as Window & {
      ReactNativeWebView?: { postMessage?: (msg: string) => void };
      webkit?: { messageHandlers?: { close?: { postMessage?: (msg: unknown) => void } } };
    };

    try {
      w.ReactNativeWebView?.postMessage?.("close");
    } catch {
      /* ignore */
    }
    try {
      w.webkit?.messageHandlers?.close?.postMessage?.(null);
    } catch {
      /* ignore */
    }

    try {
      const selfTab = window.open("", "_self");
      selfTab?.close();
    } catch {
      /* ignore */
    }

    try {
      window.close();
    } catch {
      /* ignore */
    }

    window.location.replace("about:blank");
  }

  private _dismissCaptureOverlay(): void {
    this._releaseRecordingCaptureState();
    this._captureOverlay?.remove();
    this._captureOverlay = null;
    document.getElementById("pj-custom-capture-overlay")?.remove();
    document.getElementById("pj-capture-overlay")?.remove();
  }

  private _openCustomPointSheet(): void {
    this._dismissCaptureOverlay();
    this._additionalIssuePrompt?.remove();
    this._additionalIssuePrompt = null;
    this._customPointSheet?.remove();
    this._customPointRating = 5;
    this._customPointSentiment = "positive";
    this._clearCustomPointMedia();

    const sheet = document.createElement("div");
    sheet.id = "pj-custom-point-sheet";
    sheet.className = "pj-custom-point-sheet";
    sheet.innerHTML = `
      <div class="pj-custom-point-scroll">
      <div class="pj-review-handle-row"><div class="pj-review-handle"></div></div>
      <div class="pj-custom-point-header">
        <span class="pj-review-badge">Extra finding</span>
        <h3 class="pj-review-title">Report additional issue</h3>
        <p class="pj-review-desc">
          Document an issue with a mandatory ${MIN_RECORDING_SECONDS}-second recording, snapshot, and notes.
        </p>
      </div>

      <label class="pj-review-label" for="pj-custom-point-title">Issue title <span class="pj-optional">(optional)</span></label>
      <input id="pj-custom-point-title" class="pj-custom-point-input" placeholder="e.g. Pool deck — loose railing" maxlength="120" />

      <div class="pj-custom-point-media" id="pj-custom-point-media">
        <div class="pj-review-no-img">No media captured yet</div>
      </div>
      <div class="pj-custom-media-status" id="pj-custom-media-status" aria-live="polite">
        <span class="pj-custom-media-chip" id="pj-custom-recording-chip">Recording</span>
        <span class="pj-custom-media-chip" id="pj-custom-snapshot-chip">Snapshot</span>
      </div>
      <p class="pj-field-helper" id="pj-custom-capture-helper">Tap to record and take snapshot.</p>
      <p class="pj-field-error" id="pj-custom-media-error" role="alert"></p>
      <div class="pj-custom-point-actions-row">
        <button type="button" class="pj-custom-point-media-btn" id="pj-custom-capture-btn">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="12" cy="12" r="10"></circle>
            <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"></circle>
          </svg>
          Record and take snapshot
        </button>
      </div>

      <p class="pj-review-label">Severity at this point</p>
      <div class="pj-star-row" id="pj-custom-star-row">
        ${[1, 2, 3, 4, 5].map(n => `
          <button type="button" class="pj-star-btn ${n <= 5 ? 'pj-star-active' : ''}" data-rating="${n}" aria-label="Severity ${n}"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg></button>
        `).join("")}
      </div>

      <p class="pj-review-label">Notes</p>
      <textarea id="pj-custom-review-text" class="pj-review-textarea"
                placeholder="Describe the issue and what should be improved."
                maxlength="500" rows="3"></textarea>
      <div class="pj-char-count"><span id="pj-custom-char-cur">0</span>/500</div>
      </div>

      <div class="pj-custom-point-bottom-row">
        <button type="button" class="pj-custom-point-cancel-btn" id="pj-custom-cancel-btn">Cancel</button>
        <button type="button" class="pj-submit-btn" id="pj-custom-submit-btn">
          <span id="pj-custom-submit-label">Submit issue</span>
          <span id="pj-custom-submit-spinner" class="pj-spinner pj-spinner-hidden"></span>
        </button>
      </div>
    `;

    document.body.appendChild(sheet);
    this._customPointSheet = sheet;
    sheet.style.pointerEvents = "auto";
    sheet.style.opacity = "1";
    requestAnimationFrame(() => sheet.classList.add("pj-review-visible"));

    sheet.querySelectorAll("#pj-custom-star-row .pj-star-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const r = parseInt((btn as HTMLElement).dataset.rating ?? "5", 10);
        this._customPointRating = r;
        sheet.querySelectorAll("#pj-custom-star-row .pj-star-btn").forEach((s, i) => {
          s.classList.toggle("pj-star-active", i < r);
        });
      });
    });

    const textarea = document.getElementById("pj-custom-review-text") as HTMLTextAreaElement | null;
    textarea?.addEventListener("input", () => {
      const cur = document.getElementById("pj-custom-char-cur");
      if (cur) cur.textContent = String(textarea.value.length);
    });

    document.getElementById("pj-custom-capture-btn")?.addEventListener("click", () => {
      this._showCustomPointCaptureOverlay();
    });

    document.getElementById("pj-custom-cancel-btn")?.addEventListener("click", () => {
      this._closeCustomPointSheet();
      window.setTimeout(() => this._proceedToPdfExport(), 320);
    });
    const submitBtn = document.getElementById("pj-custom-submit-btn") as HTMLButtonElement | null;
    submitBtn?.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (submitBtn.disabled) return;
      void this._submitCustomPoint();
    });

    this._updateCustomPointCaptureUi();
  }

  private _clearCustomPointMedia(): void {
    if (this._customPointPreviewUrl) URL.revokeObjectURL(this._customPointPreviewUrl);
    if (this._customPointVideoPreviewUrl) URL.revokeObjectURL(this._customPointVideoPreviewUrl);
    this._customPointPreviewUrl = null;
    this._customPointVideoPreviewUrl = null;
    this._customPointBlob = null;
    this._customPointVideoBlob = null;
    this._customPointVideoPosterBlob = null;
    this._customPointVideoDuration = 0;
    this._customPointMediaType = "image";
  }

  private _updateCustomPointCaptureUi(): void {
    const hasRecording = Boolean(this._customPointVideoBlob);
    const hasSnapshot = Boolean(this._customPointBlob);
    const complete = hasRecording && hasSnapshot;

    const recordingChip = document.getElementById("pj-custom-recording-chip");
    const snapshotChip = document.getElementById("pj-custom-snapshot-chip");
    const helper = document.getElementById("pj-custom-capture-helper");
    const actionsRow = document.querySelector(".pj-custom-point-actions-row") as HTMLElement | null;

    recordingChip?.classList.toggle("pj-custom-media-chip--done", hasRecording);
    snapshotChip?.classList.toggle("pj-custom-media-chip--done", hasSnapshot);

    if (helper) {
      helper.textContent = complete
        ? "Recording and snapshot captured. Add your notes, then tap Submit issue."
        : "Tap to record and take snapshot.";
    }

    if (actionsRow) {
      actionsRow.style.display = complete ? "none" : "";
    }
  }

  private _setCustomPointImage(blob: Blob): void {
    if (this._customPointPreviewUrl) URL.revokeObjectURL(this._customPointPreviewUrl);
    this._customPointBlob = blob;
    this._customPointPreviewUrl = URL.createObjectURL(blob);
    document.getElementById("pj-custom-point-media")?.classList.remove("pj-field-invalid");
    const mediaErr = document.getElementById("pj-custom-media-error");
    if (mediaErr) mediaErr.textContent = "";
    this._updateCustomPointMediaPreview();
    this._updateCustomPointCaptureUi();
  }

  private _setCustomPointVideo(blob: Blob, durationSeconds: number, posterBlob: Blob | null): void {
    if (this._customPointVideoPreviewUrl) URL.revokeObjectURL(this._customPointVideoPreviewUrl);
    this._customPointVideoBlob = blob;
    this._customPointVideoDuration = this._clampRecordingDurationSeconds(durationSeconds);
    this._customPointVideoPosterBlob = posterBlob;
    this._customPointVideoPreviewUrl = URL.createObjectURL(blob);
    document.getElementById("pj-custom-point-media")?.classList.remove("pj-field-invalid");
    const mediaErr = document.getElementById("pj-custom-media-error");
    if (mediaErr) mediaErr.textContent = "";
    this._updateCustomPointMediaPreview();
    this._updateCustomPointCaptureUi();
  }

  private _buildMediaRetakeRowHtml(
    buttonId: string,
    options?: { label?: string; variant?: "retake" | "record" },
  ): string {
    const label = options?.label ?? "Retake";
    const variant = options?.variant ?? "retake";
    const icon = variant === "record"
      ? `<circle cx="12" cy="12" r="10"></circle><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"></circle>`
      : `<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path><path d="M3 3v5h5"></path>`;
    return `
      <div class="pj-review-media-retake-row">
        <button type="button" class="pj-retake-btn pj-retake-btn--above" id="${buttonId}" aria-label="${escapeHtml(label)}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            ${icon}
          </svg>
          <span>${escapeHtml(label)}</span>
        </button>
      </div>
    `;
  }

  private _updateCustomPointMediaPreview(): void {
    const wrap = document.getElementById("pj-custom-point-media");
    if (!wrap) return;

    const hasSnapshot = Boolean(this._customPointPreviewUrl);
    const hasVideo = Boolean(this._customPointVideoPreviewUrl);

    if (!hasSnapshot && !hasVideo) {
      wrap.innerHTML = `<div class="pj-review-no-img">No photo or video yet</div>`;
      return;
    }

    const imageHtml = hasSnapshot
      ? `
        <div class="pj-review-preview-wrap">
          <img class="pj-review-preview-img" src="${this._customPointPreviewUrl}" alt="Issue snapshot" />
        </div>
      `
      : "";

    const videoHtml = hasVideo
      ? `
        <div class="pj-review-media-block">
          <div class="pj-review-media-meta">
            <span class="pj-review-media-badge">Screen recording · ${this._formatRecordingDurationDisplay(this._customPointVideoDuration)}s</span>
          </div>
          <div class="pj-review-preview-wrap pj-review-preview-wrap--video">
            <video class="pj-review-preview-video" src="${this._customPointVideoPreviewUrl}" controls playsinline preload="metadata"></video>
          </div>
        </div>
      `
      : "";

    wrap.innerHTML = `
      <div class="pj-review-media-preview" id="pj-custom-review-media-section">
        ${this._buildMediaRetakeRowHtml("pj-custom-retake-btn")}
        <div class="pj-review-media-stack-inner">
          ${imageHtml}
          ${videoHtml}
        </div>
      </div>
    `;

    wrap.querySelector("#pj-custom-retake-btn")?.addEventListener("click", () => {
      this._showCustomPointCaptureOverlay();
    });
  }

  private _restoreCustomPointSheetAfterCapture(): void {
    this._dismissCaptureOverlay();
    this._setJourneyChromeDuringCapture(false);
    this._setSnapshotDestinationHidden(false);
    if (this._customPointSheet) {
      this._customPointSheet.style.opacity = "1";
      this._customPointSheet.style.pointerEvents = "auto";
      this._customPointSheet.classList.add("pj-review-visible");
    }
  }

  private _showCustomPointCaptureOverlay(): void {
    this._dismissCaptureOverlay();
    this._abortActiveRecording();
    this._finishRecordingUiRestore();
    this._clearCustomPointMedia();

    if (this._customPointSheet) {
      this._customPointSheet.style.opacity = "0";
      this._customPointSheet.style.pointerEvents = "none";
    }

    this._setJourneyChromeDuringCapture(true);
    this._setSnapshotDestinationHidden(true);

    const overlay = document.createElement("div");
    overlay.id = "pj-custom-capture-overlay";
    overlay.className = "pj-capture-overlay pj-recording-locked pj-capture-overlay--above-sheet";
    overlay.innerHTML = `
      <div class="pj-capture-prompt pj-capture-prompt--recording-only">
        ${this._buildRecordingUiHtml("pj-custom-capture-recording-ui", "pj-custom-capture")}
      </div>
    `;

    document.body.appendChild(overlay);
    this._captureOverlay = overlay;
    requestAnimationFrame(() => overlay.classList.add("pj-visible"));

    const finishOverlay = () => {
      this._restoreCustomPointSheetAfterCapture();
    };

    const recordingUi = this._resolveRecordingCountdownUi(overlay, "pj-custom-capture");
    if (!recordingUi) {
      this._showToast("Recording UI failed to load", "error");
      finishOverlay();
      return;
    }

    void this._runRecordingThenSnapshotFlow(recordingUi, overlay, {
      onVideoRecorded: (result) => {
        this._setCustomPointVideo(result.blob, result.durationSeconds, null);
        void this._captureVideoPosterBlob(result.blob).then((poster) => {
          this._customPointVideoPosterBlob = poster;
        });
      },
      onSnapshotBlob: (blob) => {
        this._setCustomPointImage(blob);
      },
      onFlowComplete: () => {
        finishOverlay();
      },
      onRecordingFailed: () => {
        finishOverlay();
        this._showToast("Recording failed. Tap Start recording to try again.", "error");
      },
    });
  }

  /** Shared POI + new-issue flow: auto record → snapshot dock at bottom → callback. */
  private _runRecordingThenSnapshotFlow(
    recordingUi: RecordingCountdownUi,
    overlay: HTMLElement,
    options: {
      onVideoRecorded: (result: { blob: Blob; durationSeconds: number }) => void;
      onSnapshotBlob: (blob: Blob) => void;
      onFlowComplete: () => void;
      onRecordingFailed?: () => void;
    },
  ): void {
    void (async () => {
      try {
        await this._beginMandatoryAutoRecording(recordingUi, overlay, async (result) => {
          options.onVideoRecorded(result);
          this._showPostRecordingSnapshotDock(overlay, recordingUi, {
            onSnapshotBlob: options.onSnapshotBlob,
            onDone: options.onFlowComplete,
          });
        });
      } catch {
        this._releaseRecordingCaptureState();
        options.onRecordingFailed?.();
      }
    })();
  }

  private _setCustomPointSubmitting(loading: boolean): void {
    const btn = document.getElementById("pj-custom-submit-btn") as HTMLButtonElement | null;
    const label = document.getElementById("pj-custom-submit-label");
    const spinner = document.getElementById("pj-custom-submit-spinner");
    if (!btn || !label || !spinner) return;
    btn.disabled = loading;
    label.textContent = loading ? "Submitting..." : "Submit issue";
    spinner.classList.toggle("pj-spinner-hidden", !loading);
  }

  private async _submitCustomPoint(): Promise<void> {
    const user = getUser();
    const userResult = validatePjUser(user);
    if (!userResult.valid || !user) {
      this._showToast(userResult.valid ? "Please log in first" : userResult.message, "error");
      return;
    }

    const reviewTextarea = document.getElementById("pj-custom-review-text") as HTMLTextAreaElement | null;
    const reviewText = reviewTextarea?.value?.trim() ?? "";
    if (!reviewText) {
      reviewTextarea?.classList.add("pj-field-invalid");
      reviewTextarea?.scrollIntoView({ behavior: "smooth", block: "center" });
      reviewTextarea?.focus();
      this._showToast("Please add notes for this issue", "error");
      return;
    }
    reviewTextarea?.classList.remove("pj-field-invalid");

    const mediaResult = validateRecordingPresent(!!this._customPointVideoBlob);
    if (!mediaResult.valid) {
      const mediaSection = document.getElementById("pj-custom-point-media");
      const mediaErr = document.getElementById("pj-custom-media-error");
      if (mediaErr) mediaErr.textContent = mediaResult.message;
      mediaSection?.classList.add("pj-field-invalid");
      mediaSection?.scrollIntoView({ behavior: "smooth", block: "center" });
      this._showToast(mediaResult.message, "error");
      return;
    }

    const snapshotResult = validateSnapshotPresent(!!this._customPointBlob);
    if (!snapshotResult.valid) {
      const mediaSection = document.getElementById("pj-custom-point-media");
      const mediaErr = document.getElementById("pj-custom-media-error");
      if (mediaErr) mediaErr.textContent = snapshotResult.message;
      mediaSection?.classList.add("pj-field-invalid");
      mediaSection?.scrollIntoView({ behavior: "smooth", block: "center" });
      this._showToast(snapshotResult.message, "error");
      return;
    }

    if (
      this._customPointVideoBlob
      && !this._isValidRecordingDuration(this._customPointVideoDuration)
    ) {
      const mediaSection = document.getElementById("pj-custom-point-media");
      const mediaErr = document.getElementById("pj-custom-media-error");
      if (mediaErr) mediaErr.textContent = MIN_RECORDING_TOO_SHORT_MSG;
      mediaSection?.classList.add("pj-field-invalid");
      mediaSection?.scrollIntoView({ behavior: "smooth", block: "center" });
      this._showToast(MIN_RECORDING_TOO_SHORT_MSG, "error");
      return;
    }

    document.getElementById("pj-custom-point-media")?.classList.remove("pj-field-invalid");
    const mediaErr = document.getElementById("pj-custom-media-error");
    if (mediaErr) mediaErr.textContent = "";

    this._setCustomPointSubmitting(true);

    try {
      const cam = (window as any).cameraWorldPos ?? { x: 0, y: 0, z: 0 };
      const posX = Number(cam.x ?? 0);
      const posY = Number(cam.y ?? 0);
      const posZ = Number(cam.z ?? 0);

      let imageUrl = "";
      let imagePath = "";
      let videoUrl = "";
      let videoPath = "";
      let durationSeconds: number | undefined;
      const ts = Date.now();
      const safeOwner = getPjOwner().replace(/[^a-zA-Z0-9._-]/g, "_");
      const safeEmail = user.email.replace(/[^a-zA-Z0-9._-]/g, "_");

      if (this._customPointVideoBlob) {
        if (!this._isValidRecordingDuration(this._customPointVideoDuration)) {
          throw new Error(MIN_RECORDING_TOO_SHORT_MSG);
        }

        const contentType = this._storageVideoContentType(this._customPointVideoBlob);
        const ext = contentType === "video/mp4"
          ? "mp4"
          : contentType === "video/quicktime"
            ? "mov"
            : "webm";
        videoPath = `${safeOwner}/${safeEmail}/custom-points/${ts}.${ext}`;
        const videoUploadBlob = new Blob([this._customPointVideoBlob], { type: contentType });

        const { data: videoUploadData, error: videoUploadError } = await supabase.storage
          .from("snap_videos")
          .upload(videoPath, videoUploadBlob, {
            contentType,
            upsert: false,
          });

        if (videoUploadError) {
          throw new Error(`Recording upload failed: ${videoUploadError.message}`);
        }
        if (!videoUploadData) {
          throw new Error("Recording upload failed: no upload response from storage");
        }

        videoUrl = storagePublicUrl("snap_videos", videoPath);
        durationSeconds = this._customPointVideoDuration;
      }

      if (!this._customPointBlob) {
        throw new Error("Snapshot is required before continuing.");
      }

      const contentType = this._customPointBlob.type || "image/jpeg";
      const ext = contentType.includes("png") ? "png" : "jpg";
      imagePath = `${safeOwner}/${safeEmail}/custom-points/${ts}.${ext}`;

      const { data: uploadData, error: uploadError } = await supabase.storage
        .from("pj_snapshots")
        .upload(imagePath, this._customPointBlob, {
          contentType,
          upsert: false,
        });

      if (uploadError) {
        throw new Error(`Snapshot upload failed: ${uploadError.message}`);
      }
      if (!uploadData) {
        throw new Error("Snapshot upload failed: no upload response from storage");
      }

      imageUrl = supabase.storage.from("pj_snapshots").getPublicUrl(imagePath).data.publicUrl;
      if (!imageUrl) {
        throw new Error("Snapshot upload failed: could not build image URL");
      }

      const title = (document.getElementById("pj-custom-point-title") as HTMLInputElement | null)?.value?.trim() ?? "";
      const { data: savedRows, error } = await supabase
        .from("pj_user_submitted_points")
        .insert({
          owner: getPjOwner(),
          user_email: user.email,
          user_name: user.name,
          title: title || null,
          review_text: reviewText,
          rating: this._customPointRating,
          sentiment: this._customPointSentiment,
          image_url: imageUrl || null,
          image_path: imagePath || null,
          pos_x: posX,
          pos_y: posY,
          pos_z: posZ,
          status: "pending",
        })
        .select("id");

      if (error) {
        throw new Error(error.message || "Failed to save issue to database");
      }

      const savedId = (savedRows as { id?: string }[] | null)?.[0]?.id ?? null;
      if (!savedId) {
        throw new Error("Issue was not saved. Please try again.");
      }

      const pdfDetail = this._pdfCompletionDetail;
      const extraIssue = {
        title: title || "Community-submitted issue",
        review_text: reviewText,
        rating: this._customPointRating,
        image_url: imageUrl,
        video_url: videoUrl || undefined,
        video_path: videoPath || undefined,
        duration_seconds: durationSeconds,
      };

      this._closeCustomPointSheet();
      this._showToast("Issue submitted for admin review ✓", "success");

      if (pdfDetail) {
        this._sessionExtraIssues.push(extraIssue);
        window.setTimeout(() => this._showPdfExportPopup(pdfDetail), 450);
      }
    } catch (err: any) {
      console.error("[PJUI] Custom point submit failed:", err);
      this._showToast(err.message || "Failed to submit issue", "error");
      this._setCustomPointSubmitting(false);
    }
  }

  private _closeCustomPointSheet(): void {
    this._dismissCaptureOverlay();
    if (!this._customPointSheet) return;
    this._customPointSheet.classList.remove("pj-review-visible");
    setTimeout(() => {
      this._customPointSheet?.remove();
      this._customPointSheet = null;
    }, 280);

    this._setCustomPointSubmitting(false);
    this._clearCustomPointMedia();
  }

  // ═══════════════════════════════════════════════
  // PROGRESS BAR (top of screen)
  // ═══════════════════════════════════════════════
  private _shouldShowJourneyChrome(): boolean {
    const body = document.body;
    if (!body.classList.contains("pj-journey-active")) return false;
    if (body.classList.contains("navme-surface-scanning")) return false;
    if (body.classList.contains("pj-awaiting-world-localize")) return false;
    if (body.classList.contains("pj-poi-capture-active")) return false;
    return true;
  }

  private _setJourneyChromeDuringCapture(hidden: boolean): void {
    document.body.classList.toggle("pj-poi-capture-active", hidden);
    this._syncJourneyChromeDisplay();
  }

  private _syncJourneyChromeDisplay(): void {
    const show = this._shouldShowJourneyChrome();
    for (const el of [this._progressBar, this._distanceBar]) {
      if (!el) continue;
      if (show) {
        el.classList.add("pj-journey-chrome--visible");
        el.style.setProperty("visibility", "visible", "important");
        el.style.setProperty("opacity", "1", "important");
        el.style.setProperty("pointer-events", "auto", "important");
        el.style.setProperty("display", "block", "important");
      } else {
        el.classList.remove("pj-journey-chrome--visible");
        el.style.setProperty("visibility", "hidden", "important");
        el.style.setProperty("opacity", "0", "important");
        el.style.setProperty("pointer-events", "none", "important");
        el.style.setProperty("display", "none", "important");
      }
    }
  }

  private _startJourneyChromeVisibilityObserver(): void {
    this._stopJourneyChromeVisibilityObserver();
    this._syncJourneyChromeDisplay();
    this._journeyChromeObserver = new MutationObserver(() => this._syncJourneyChromeDisplay());
    this._journeyChromeObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ["class"],
    });
  }

  private _stopJourneyChromeVisibilityObserver(): void {
    this._journeyChromeObserver?.disconnect();
    this._journeyChromeObserver = null;
  }

  private _showProgressBar(): void {
    this._progressBar?.remove();

    const bar = document.createElement("div");
    bar.id = "pj-progress-bar";
    bar.className = "pj-progress-bar pj-journey-chrome--visible";
    document.body.appendChild(bar);
    this._syncJourneyChromeDisplay();
    this._progressBar = bar;
  }

  private _updateProgressBar(): void {
    const mgr = getJourneyManager();
    if (!this._progressBar) return;

    const total = mgr.totalCount;
    const current = mgr.completedCount;
    const pct = total > 0 ? Math.round((current / total) * 100) : 0;
    const poi = mgr.currentPoi;

    let segmentsHtml = "";
    for (let i = 0; i < total; i++) {
      const state = i < current ? "done" : i === current ? "active" : "pending";
      const poiName = mgr.state.pois[i]?.poi_name ?? `POI ${i + 1}`;
      segmentsHtml += `
        <div class="pj-seg pj-seg-${state}" title="${poiName}">
          <div class="pj-seg-fill"></div>
          <span class="pj-seg-dot">${i < current ? "✓" : i + 1}</span>
        </div>
      `;
    }

    this._progressBar.innerHTML = `
      <div class="pj-progress-header">
        <span class="pj-progress-label">Route progress</span>
        <span class="pj-progress-pct">${pct}%</span>
      </div>
      <div class="pj-segments">${segmentsHtml}</div>
      <div class="pj-progress-meta">
        <span>Stop ${Math.min(current + 1, total)} of ${total}</span>
        <span>${current} completed</span>
      </div>
    `;
    this._syncJourneyChromeDisplay();
  }

  // ═══════════════════════════════════════════════
  // DISTANCE BAR (below progress)
  // ═══════════════════════════════════════════════
  private _showDistanceBar(): void {
    this._distanceBar?.remove();

    const bar = document.createElement("div");
    bar.id = "pj-distance-bar";
    bar.className = "pj-distance-bar pj-journey-chrome--visible";
    document.body.appendChild(bar);
    this._syncJourneyChromeDisplay();
    this._distanceBar = bar;
  }

  private _updateDistanceDisplay(distance: number, poi: PJPoi, index: number): void {
    if (!this._distanceBar) return;

    this._targetDistance = distance * 100; // convert to cm

    // Initialize displayed distance on first call
    if (this._displayedDistance < 0) {
      this._displayedDistance = this._targetDistance;
    }

    // Start smooth animation loop if not already running
    if (!this._smoothRAF) {
      this._startSmoothDistanceLoop(poi);
    } else {
      // Update POI reference for the running loop
      (this as any)._currentDistPoi = poi;
    }
  }

  private _startSmoothDistanceLoop(poi: PJPoi): void {
    (this as any)._currentDistPoi = poi;

    const tick = () => {
      if (!this._distanceBar) {
        this._smoothRAF = null;
        return;
      }

      const currentPoi = (this as any)._currentDistPoi as PJPoi;

      // Smooth lerp — 12% per frame for buttery feel
      const diff = this._targetDistance - this._displayedDistance;
      if (Math.abs(diff) < 0.05) {
        this._displayedDistance = this._targetDistance;
      } else {
        this._displayedDistance += diff * 0.12;
      }

      const distCm = this._displayedDistance;
      const distStr = distCm >= 1000 ? distCm.toFixed(0) : distCm.toFixed(1);
      const poiName = escapeHtml(currentPoi?.poi_name?.trim() || "Destination");

      // Color based on distance (in meters)
      const distM = distCm / 100;
      let colorClass = "pj-dist-far";
      if (distM <= 1.0) colorClass = "pj-dist-close";
      else if (distM <= 2) colorClass = "pj-dist-mid";

      this._distanceBar.innerHTML = `
        <div class="pj-dist-content ${colorClass}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13z"/>
            <circle cx="12" cy="9" r="2.5" fill="currentColor"/>
          </svg>
          <span class="pj-dist-name">${poiName}</span>
          <span class="pj-dist-sep" aria-hidden="true">·</span>
          <span class="pj-dist-value">${distStr}</span>
          <span class="pj-dist-unit">cm away</span>
        </div>
      `;

      this._smoothRAF = requestAnimationFrame(tick);
    };

    this._smoothRAF = requestAnimationFrame(tick);
  }

  // ═══════════════════════════════════════════════
  // POI REACHED — manual capture flow
  // ═══════════════════════════════════════════════
  private async _onPoiReached(detail: {
    poi: PJPoi;
    index: number;
    total: number;
    distance: number;
  }): Promise<void> {
    const { poi, index, total } = detail;

    // Hide the POI destination marker at this destination
    window.dispatchEvent(new CustomEvent("pj-hide-destination-marker", {
      detail: { poiId: poi.id }
    }));

    // Stop smooth distance loop while reviewing
    if (this._smoothRAF) {
      cancelAnimationFrame(this._smoothRAF);
      this._smoothRAF = null;
    }

    this._setJourneyChromeDuringCapture(true);
    window.dispatchEvent(new CustomEvent("pj-snapshot-capture-hide-destination", { detail: { hide: true } }));
    this._showCaptureOverlay(poi, index, total);
  }

  private _clearCapturedMedia(): void {
    if (this._previewUrl) URL.revokeObjectURL(this._previewUrl);
    if (this._videoPreviewUrl) URL.revokeObjectURL(this._videoPreviewUrl);
    this._previewUrl = null;
    this._videoPreviewUrl = null;
    this._capturedBlob = null;
    this._capturedVideoBlob = null;
    this._videoPosterBlob = null;
    this._videoDurationSeconds = 0;
    this._captureMediaType = "image";
  }

  private _clearCapturedVideoOnly(): void {
    if (this._videoPreviewUrl) URL.revokeObjectURL(this._videoPreviewUrl);
    this._videoPreviewUrl = null;
    this._capturedVideoBlob = null;
    this._videoPosterBlob = null;
    this._videoDurationSeconds = 0;
    if (!this._capturedBlob) this._captureMediaType = "image";
  }

  private _clearCustomPointVideoOnly(): void {
    if (this._customPointVideoPreviewUrl) URL.revokeObjectURL(this._customPointVideoPreviewUrl);
    this._customPointVideoPreviewUrl = null;
    this._customPointVideoBlob = null;
    this._customPointVideoPosterBlob = null;
    this._customPointVideoDuration = 0;
    if (!this._customPointBlob) this._customPointMediaType = "image";
  }

  private _isValidRecordingDuration(durationSeconds: number): boolean {
    return durationSeconds >= MIN_RECORDING_SECONDS - 0.2;
  }

  private _formatRecordingDurationDisplay(durationSeconds: number): string {
    return Math.min(durationSeconds, MAX_RECORDING_SECONDS).toFixed(1);
  }

  private _getMaxRecordingChunks(): number {
    return Math.ceil((MAX_RECORDING_SECONDS * 1000) / RECORDING_TIMESLICE_MS);
  }

  private _clampRecordingDurationSeconds(durationSeconds: number): number {
    return Math.min(MAX_RECORDING_SECONDS, Math.max(0.1, durationSeconds));
  }

  private _clearRecordingLimitTimer(): void {
    if (!this._recordingLimitTimerId) return;
    clearTimeout(this._recordingLimitTimerId);
    this._recordingLimitTimerId = null;
  }

  private _clearRecordingTickTimer(): void {
    if (!this._recordingTimerId) return;
    clearInterval(this._recordingTimerId);
    this._recordingTimerId = null;
  }

  /** Stop recording side effects so the live AR view is not replaced by a blank canvas. */
  private _releaseRecordingCaptureState(): void {
    this._stopRecordingRenderLoop();
    this._abortActiveRecording();
    this._finishRecordingUiRestore();
    this._setSnapshotDestinationHidden(false);
    document.body.classList.remove("pj-capture-clean");
  }

  private _abortActiveRecording(): void {
    this._stopRecordingRenderLoop();
    this._clearRecordingLimitTimer();
    this._clearRecordingTickTimer();

    const recorder = this._activeRecorder;
    if (recorder && recorder.state === "recording") {
      try {
        recorder.stop();
      } catch {
        /* ignore */
      }
    }

    this._recordingStream?.getTracks().forEach((track) => track.stop());
    this._recordingStream = null;
    this._activeRecorder = null;
    this._recordingChunks = [];
    this._recordingStartedAt = 0;
  }

  private _preloadJsPdfEngine(): void {
    if (this._jspdfPreloadStarted) return;
    this._jspdfPreloadStarted = true;
    void this._loadJsPDF().catch(() => {
      this._jspdfPreloadStarted = false;
    });
  }

  private _getCaptureCanvas(): HTMLCanvasElement | null {
    return (_renderer?.domElement as HTMLCanvasElement | null)
      ?? (document.querySelector("canvas") as HTMLCanvasElement | null);
  }

  private _getPreferredVideoMime(): string {
    const types = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
    for (const type of types) {
      if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    }
    return "video/webm";
  }

  private async _captureVideoPosterBlob(videoBlob: Blob): Promise<Blob | null> {
    const url = URL.createObjectURL(videoBlob);
    try {
      return await new Promise<Blob | null>((resolve) => {
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.onloadeddata = () => {
          video.currentTime = Math.min(0.15, video.duration || 0.15);
        };
        video.onseeked = () => {
          try {
            const maxW = 720;
            const w = video.videoWidth || maxW;
            const h = video.videoHeight || 480;
            const scale = Math.min(1, maxW / w);
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(w * scale);
            canvas.height = Math.round(h * scale);
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              resolve(null);
              return;
            }
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            canvas.toBlob((b) => resolve(b), "image/jpeg", 0.82);
          } catch {
            resolve(null);
          }
        };
        video.onerror = () => resolve(null);
        video.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** Supabase bucket allows video/webm — not video/webm;codecs=vp9 */
  private _storageVideoContentType(blob: Blob): string {
    const base = (blob.type || "video/webm").split(";")[0].trim().toLowerCase();
    if (base === "video/mp4" || base === "video/quicktime") return base;
    return "video/webm";
  }

  private _stopRecordingRenderLoop(): void {
    if (this._recordingRenderRaf) {
      cancelAnimationFrame(this._recordingRenderRaf);
      this._recordingRenderRaf = null;
    }
  }

  private _startRecordingRenderLoop(): void {
    this._stopRecordingRenderLoop();
    const tick = () => {
      if (_renderer && _camera) {
        try {
          let sceneToRender = _scene;
          if (!sceneToRender) {
            let node: any = _camera;
            while (node?.parent) node = node.parent;
            sceneToRender = node;
          }
          if (sceneToRender) _renderer.render(sceneToRender, _camera);
        } catch {
          /* ignore */
        }
      }
      this._recordingRenderRaf = requestAnimationFrame(tick);
    };
    this._recordingRenderRaf = requestAnimationFrame(tick);
  }

  private _isCaptureOverlayActive(): boolean {
    return Boolean(
      this._captureOverlay
      || document.getElementById("pj-custom-capture-overlay"),
    );
  }

  private _setSnapshotDestinationHidden(hidden: boolean): void {
    window.dispatchEvent(new CustomEvent("pj-snapshot-capture-hide-destination", { detail: { hide: hidden } }));
  }

  private _finishRecordingUiRestore(): void {
    this._stopRecordingRenderLoop();
    this._recordingUiRestore?.();
    this._recordingUiRestore = null;
    if (!this._isCaptureOverlayActive()) {
      this._setSnapshotDestinationHidden(false);
    }
  }

  private _stopRecordingTracks(): void {
    this._clearRecordingLimitTimer();
    this._clearRecordingTickTimer();
    this._recordingStream?.getTracks().forEach((track) => track.stop());
    this._recordingStream = null;
    this._activeRecorder = null;
    this._recordingChunks = [];
    this._recordingStartedAt = 0;
  }

  private async _startCanvasRecording(
    onTick: (seconds: number) => void,
    onLimitReached?: () => void,
  ): Promise<void> {
    const canvas = this._getCaptureCanvas();
    if (!canvas || typeof canvas.captureStream !== "function") {
      throw new Error("Screen recording is not supported on this device.");
    }

    this._abortActiveRecording();
    this._finishRecordingUiRestore();
    this._recordingUiRestore = this._prepareUiForCanvasRead();
    window.dispatchEvent(new CustomEvent("pj-snapshot-capture-hide-destination", { detail: { hide: true } }));
    await new Promise<void>((res) => requestAnimationFrame(() => requestAnimationFrame(() => res())));

    const stream = canvas.captureStream(24);
    this._recordingStream = stream;
    this._recordingChunks = [];
    const mimeType = this._getPreferredVideoMime();
    const recorder = new MediaRecorder(stream, { mimeType });
    this._activeRecorder = recorder;
    this._recordingStartedAt = Date.now();

    recorder.ondataavailable = (event) => {
      if (event.data?.size) this._recordingChunks.push(event.data);
    };

    recorder.start(RECORDING_TIMESLICE_MS);
    // Do not run a parallel renderer.render() loop — it overwrites the AR camera feed with a
    // cleared WebGL buffer (white screen). Zappar's own render loop updates the canvas for captureStream.

    let limitNotified = false;
    const notifyLimit = () => {
      if (limitNotified) return;
      limitNotified = true;
      this._clearRecordingLimitTimer();
      this._clearRecordingTickTimer();
      onLimitReached?.();
    };

    onTick(0);
    this._recordingTimerId = setInterval(() => {
      const elapsed = (Date.now() - this._recordingStartedAt) / 1000;
      onTick(elapsed);
      if (elapsed >= MAX_RECORDING_SECONDS) {
        notifyLimit();
      }
    }, 100);
    this._recordingLimitTimerId = setTimeout(() => {
      this._recordingLimitTimerId = null;
      notifyLimit();
    }, MAX_RECORDING_SECONDS * 1000);
  }

  private async _stopCanvasRecordingValidated(): Promise<{ blob: Blob; durationSeconds: number }> {
    if (!this._isMinimumRecordingDurationMet()) {
      throw new Error(MIN_RECORDING_TOO_SHORT_MSG);
    }
    const result = await this._stopCanvasRecording();
    if (result.durationSeconds < MIN_RECORDING_SECONDS - 0.2) {
      throw new Error(MIN_RECORDING_TOO_SHORT_MSG);
    }
    return result;
  }

  private _getRecordingElapsedSeconds(): number {
    if (!this._recordingStartedAt) return 0;
    return (Date.now() - this._recordingStartedAt) / 1000;
  }

  private _isMinimumRecordingDurationMet(): boolean {
    return this._getRecordingElapsedSeconds() >= MIN_RECORDING_SECONDS - 0.15;
  }

  private _formatRecordingCountdown(remainingSeconds: number): string {
    const whole = remainingSeconds <= 0 ? 0 : Math.max(0, Math.ceil(remainingSeconds - 0.001));
    const mins = Math.floor(whole / 60);
    const secs = whole % 60;
    const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));
    return `${pad2(mins)}:${pad2(secs)}`;
  }

  private _buildRecordingUiHtml(uiId: string, prefix: string): string {
    return `
      <div class="pj-capture-recording-ui" id="${uiId}">
        <div class="pj-recording-indicator">
          <span class="pj-recording-dot" aria-hidden="true"></span>
          <span class="pj-recording-status-text" id="${prefix}-recording-status">${RECORDING_IN_PROGRESS_LABEL}</span>
        </div>
        <p class="pj-capture-recording-timer" id="${prefix}-recording-countdown">00:10</p>
        <p class="pj-capture-recording-message" id="${prefix}-recording-message">${RECORDING_WAIT_MSG}</p>
      </div>
    `;
  }

  private _resolveRecordingCountdownUi(overlay: HTMLElement, prefix: string): RecordingCountdownUi | null {
    const recordingUi = overlay.querySelector(`#${prefix}-recording-ui`)
      ?? overlay.querySelector(".pj-capture-recording-ui");
    const countdownEl = overlay.querySelector(`#${prefix}-recording-countdown`) as HTMLElement | null;
    const messageEl = overlay.querySelector(`#${prefix}-recording-message`) as HTMLElement | null;
    const statusTextEl = overlay.querySelector(`#${prefix}-recording-status`) as HTMLElement | null;
    if (!recordingUi || !countdownEl || !messageEl || !statusTextEl) return null;
    return {
      recordingUi: recordingUi as HTMLElement,
      countdownEl,
      messageEl,
      statusTextEl,
    };
  }

  private _updateMandatoryRecordingUi(ui: RecordingCountdownUi, remainingSeconds: number): void {
    ui.countdownEl.textContent = this._formatRecordingCountdown(remainingSeconds);
    ui.statusTextEl.textContent = RECORDING_IN_PROGRESS_LABEL;
    ui.messageEl.textContent = remainingSeconds > 0
      ? RECORDING_WAIT_MSG
      : "Recording complete";

    const overlay = ui.recordingUi.closest(".pj-capture-overlay") as HTMLElement | null;
    overlay?.classList.toggle("pj-recording-locked", remainingSeconds > 0);
  }

  private _showPostRecordingSnapshotDock(
    overlay: HTMLElement,
    recordingUi: RecordingCountdownUi,
    options: {
      onSnapshotBlob: (blob: Blob) => void;
      onDone: () => void;
    },
  ): void {
    recordingUi.recordingUi.classList.add("pj-hidden");
    overlay.classList.remove("pj-recording-locked");

    overlay.querySelector("#pj-capture-bottom-dock")?.remove();

    const bottomDock = document.createElement("div");
    bottomDock.id = "pj-capture-bottom-dock";
    bottomDock.className = "pj-capture-bottom-dock";
    bottomDock.innerHTML = `
      <p class="pj-capture-recording-complete-msg">✓ ${MIN_RECORDING_SECONDS}-second recording saved</p>
      <p class="pj-capture-snapshot-prompt">Tap Snapshot below to capture this view</p>
      <div class="pj-capture-actions" id="pj-capture-actions">
        <button type="button" class="pj-capture-mode-btn" id="pj-capture-snapshot-btn">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
            <circle cx="12" cy="13" r="4"></circle>
          </svg>
          Snapshot
        </button>
      </div>
    `;
    overlay.appendChild(bottomDock);

    const snapshotBtn = bottomDock.querySelector("#pj-capture-snapshot-btn") as HTMLButtonElement | null;
    let snapshotHandled = false;

    snapshotBtn?.addEventListener("click", () => {
      if (snapshotHandled) return;
      void (async () => {
        if (!snapshotBtn || snapshotHandled) return;
        snapshotBtn.disabled = true;
        this._setCaptureOverlayDimmed(overlay, true);
        try {
          const blob = await this._capturePjSnapshotBlob();
          snapshotHandled = true;
          options.onSnapshotBlob(blob);
          this._showFlash();
          options.onDone();
        } catch (err) {
          console.error("[PJUI] Snapshot capture failed:", err);
          this._showToast("Could not capture snapshot", "error");
          snapshotBtn.disabled = false;
        } finally {
          this._setCaptureOverlayDimmed(overlay, false);
        }
      })();
    });
  }

  private async _beginMandatoryAutoRecording(
    ui: RecordingCountdownUi,
    overlay: HTMLElement,
    onComplete: (result: { blob: Blob; durationSeconds: number }) => Promise<void>,
  ): Promise<void> {
    let autoStopHandled = false;

    ui.recordingUi.classList.remove("pj-hidden");
    overlay.classList.add("pj-recording-locked");
    this._updateMandatoryRecordingUi(ui, MIN_RECORDING_SECONDS);

    await new Promise<void>((resolve, reject) => {
      const finishRecording = async () => {
        if (autoStopHandled) return;
        autoStopHandled = true;
        this._clearRecordingLimitTimer();
        this._clearRecordingTickTimer();
        try {
          const result = await this._stopCanvasRecordingValidated();
          overlay.classList.remove("pj-recording-locked");
          this._updateMandatoryRecordingUi(ui, 0);
          await onComplete(result);
          resolve();
        } catch (err: any) {
          autoStopHandled = false;
          if (this._activeRecorder?.state === "recording") {
            window.setTimeout(() => { void finishRecording(); }, 150);
            return;
          }
          console.error("[PJUI] Mandatory recording finish failed:", err);
          this._releaseRecordingCaptureState();
          this._showToast(err?.message || "Recording failed", "error");
          reject(err);
        }
      };

      void this._startCanvasRecording(
        (elapsed) => {
          const remaining = Math.max(0, MIN_RECORDING_SECONDS - elapsed);
          this._updateMandatoryRecordingUi(ui, remaining);
        },
        () => { void finishRecording(); },
      ).catch(reject);
    });
  }

  private async _stopCanvasRecording(): Promise<{ blob: Blob; durationSeconds: number }> {
    const recorder = this._activeRecorder;
    if (!recorder || recorder.state === "inactive") {
      this._stopRecordingTracks();
      this._finishRecordingUiRestore();
      throw new Error("No active recording.");
    }

    return new Promise((resolve, reject) => {
      recorder.onstop = () => {
        const trimmedChunks = this._recordingChunks.slice(0, this._getMaxRecordingChunks());
        const rawDuration = (Date.now() - this._recordingStartedAt) / 1000;
        const durationSeconds = this._clampRecordingDurationSeconds(rawDuration);
        const blob = new Blob(trimmedChunks, {
          type: this._storageVideoContentType(
            new Blob([], { type: recorder.mimeType || "video/webm" })
          ),
        });
        this._stopRecordingTracks();
        this._finishRecordingUiRestore();
        if (!blob.size) {
          reject(new Error("Recording was empty."));
          return;
        }
        resolve({ blob, durationSeconds });
      };
      recorder.onerror = () => {
        this._stopRecordingTracks();
        this._finishRecordingUiRestore();
        reject(new Error("Recording failed."));
      };
      try {
        if (recorder.state === "recording") recorder.requestData();
      } catch {
        /* ignore */
      }
      recorder.stop();
    });
  }

  private _formatRecordingTime(seconds: number): string {
    const whole = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(whole / 60);
    const secs = whole % 60;
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  }

  private _setCaptureOverlayDimmed(overlay: HTMLElement, dimmed: boolean): void {
    overlay.style.opacity = dimmed ? "0" : "1";
    overlay.style.pointerEvents = dimmed ? "none" : "auto";
  }

  private _hideCaptureFollowUp(overlay: HTMLElement): void {
    overlay.querySelector(".pj-capture-followup")?.remove();
  }

  private _showCaptureFollowUpInOverlay(
    overlay: HTMLElement,
    message: string,
    primaryLabel: string,
    secondaryLabel: string,
  ): Promise<"primary" | "secondary"> {
    this._hideCaptureFollowUp(overlay);
    const prompt = overlay.querySelector(".pj-capture-prompt");
    if (!prompt) return Promise.resolve("secondary");

    const followUp = document.createElement("div");
    followUp.className = "pj-capture-followup";
    followUp.innerHTML = `
      <div class="pj-capture-followup-card" role="dialog" aria-modal="true" aria-labelledby="pj-capture-followup-msg">
        <p class="pj-capture-followup-message" id="pj-capture-followup-msg">${escapeHtml(message)}</p>
        <div class="pj-capture-followup-actions">
          <button type="button" class="pj-capture-followup-primary">${escapeHtml(primaryLabel)}</button>
          <button type="button" class="pj-capture-followup-secondary">${escapeHtml(secondaryLabel)}</button>
        </div>
      </div>
    `;
    prompt.appendChild(followUp);

    return new Promise((resolve) => {
      const primaryBtn = followUp.querySelector(".pj-capture-followup-primary") as HTMLButtonElement | null;
      const secondaryBtn = followUp.querySelector(".pj-capture-followup-secondary") as HTMLButtonElement | null;

      const finish = (choice: "primary" | "secondary") => {
        followUp.remove();
        resolve(choice);
      };

      primaryBtn?.addEventListener("click", () => finish("primary"), { once: true });
      secondaryBtn?.addEventListener("click", () => finish("secondary"), { once: true });
    });
  }

  private _buildReviewMediaPreviewHtml(): string {
    if (!this._previewUrl && !this._videoPreviewUrl) {
      return `
        <div class="pj-review-no-img" id="pj-review-media-section">
          📷 No media captured
          <button type="button" class="pj-retake-btn pj-retake-btn--inline" id="pj-retake-btn">Try Again</button>
          <p class="pj-field-helper">A 10-second recording and snapshot are required at each stop.</p>
        </div>
      `;
    }

    const imageHtml = this._previewUrl
      ? `
        <div class="pj-review-preview-wrap">
          <img class="pj-review-preview-img" src="${this._previewUrl}" alt="Snapshot" />
        </div>
      `
      : "";

    const videoHtml = this._videoPreviewUrl
      ? `
        <div class="pj-review-media-block">
          <div class="pj-review-media-meta">
            <span class="pj-review-media-badge">Screen recording · ${this._formatRecordingDurationDisplay(this._videoDurationSeconds)}s</span>
          </div>
          <div class="pj-review-preview-wrap pj-review-preview-wrap--video">
            <video class="pj-review-preview-video" src="${this._videoPreviewUrl}" controls playsinline preload="metadata"></video>
          </div>
        </div>
      `
      : "";

    return `
      <div class="pj-review-media-preview" id="pj-review-media-section">
        ${this._buildMediaRetakeRowHtml("pj-retake-btn")}
        <div class="pj-review-media-stack-inner">
          ${imageHtml}
          ${videoHtml}
        </div>
      </div>
    `;
  }

  private _showReviewMediaValidationError(message: string): void {
    const section = document.getElementById("pj-review-media-section");
    const errEl = document.getElementById("pj-review-media-error");
    if (errEl) errEl.textContent = message;
    section?.classList.add("pj-field-invalid");
    section?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  private _clearReviewMediaValidationError(): void {
    const section = document.getElementById("pj-review-media-section");
    const errEl = document.getElementById("pj-review-media-error");
    section?.classList.remove("pj-field-invalid");
    if (errEl) errEl.textContent = "";
  }

  private _showCaptureOverlay(
    poi: PJPoi,
    index: number,
    total: number,
    _options?: { autoStartRecording?: boolean },
  ): void {
    this._captureOverlay?.remove();
    this._abortActiveRecording();
    this._finishRecordingUiRestore();
    this._clearCapturedMedia();

    this._setSnapshotDestinationHidden(true);

    const overlay = document.createElement("div");
    overlay.id = "pj-capture-overlay";
    overlay.className = "pj-capture-overlay pj-recording-locked";
    overlay.innerHTML = `
      <div class="pj-capture-prompt pj-capture-prompt--recording-only">
        ${this._buildRecordingUiHtml("pj-capture-recording-ui", "pj-capture")}
      </div>
    `;

    document.body.appendChild(overlay);
    this._captureOverlay = overlay;
    requestAnimationFrame(() => overlay.classList.add("pj-visible"));

    const recordingUi = this._resolveRecordingCountdownUi(overlay, "pj-capture");
    if (!recordingUi) {
      this._showToast("Recording UI failed to load", "error");
      return;
    }

    void this._runRecordingThenSnapshotFlow(recordingUi, overlay, {
      onVideoRecorded: (result) => {
        this._captureMediaType = "video";
        this._capturedVideoBlob = result.blob;
        this._videoDurationSeconds = this._clampRecordingDurationSeconds(result.durationSeconds);
        if (this._videoPreviewUrl) URL.revokeObjectURL(this._videoPreviewUrl);
        this._videoPreviewUrl = URL.createObjectURL(result.blob);
        void this._captureVideoPosterBlob(result.blob).then((poster) => {
          this._videoPosterBlob = poster;
        });
      },
      onSnapshotBlob: (blob) => {
        this._captureMediaType = "image";
        this._capturedBlob = blob;
        if (this._previewUrl) URL.revokeObjectURL(this._previewUrl);
        this._previewUrl = URL.createObjectURL(blob);
      },
      onFlowComplete: () => {
        overlay.remove();
        this._captureOverlay = null;
        this._setSnapshotDestinationHidden(false);
        this._showReviewSheet(poi, index, total);
      },
      onRecordingFailed: () => {
        this._releaseRecordingCaptureState();
        overlay.remove();
        this._captureOverlay = null;
        window.setTimeout(() => this._showCaptureOverlay(poi, index, total), 600);
      },
    });
  }

  private _showFlash(): void {
    const flash = document.createElement("div");
    flash.style.cssText = `
      position:fixed;inset:0;z-index:99999;
      background:#fff;opacity:.6;
      pointer-events:none;
      animation:pj-flash .35s ease-out forwards;
    `;
    document.body.appendChild(flash);
    flash.addEventListener("animationend", () => flash.remove());
  }

  // ═══════════════════════════════════════════════
  // REVIEW SHEET
  // ═══════════════════════════════════════════════
  private _showReviewSheet(poi: PJPoi, index: number, total: number): void {
    this._reviewSheet?.remove();
    this._rating = 5;
    this._sentiment = "positive";

    const sheet = document.createElement("div");
    sheet.id = "pj-review-sheet";
    sheet.className = "pj-review-sheet";
    sheet.innerHTML = `
      <div class="pj-review-handle-row"><div class="pj-review-handle"></div></div>

      <div class="pj-review-header">
        <div>
          <span class="pj-review-badge">Stop ${index + 1} of ${total}</span>
          <h3 class="pj-review-title">${poi.poi_name}</h3>
          ${poi.description ? `<p class="pj-review-desc">${poi.description}</p>` : ""}
        </div>
      </div>

      <!-- Media preview -->
      ${this._buildReviewMediaPreviewHtml()}
      <p class="pj-field-error" id="pj-review-media-error" role="alert"></p>

      <!-- Star Rating -->
      <p class="pj-review-label">Severity at this point</p>
      <div class="pj-star-row" id="pj-star-row">
        ${[1, 2, 3, 4, 5].map(n => `
          <button type="button" class="pj-star-btn ${n <= 5 ? 'pj-star-active' : ''}" data-rating="${n}" aria-label="Severity ${n}"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg></button>
        `).join("")}
      </div>

      <!-- Sentiment -->
      <div class="pj-sent-row">
        <button class="pj-sent-btn pj-sent-pos pj-sent-active" id="pj-sent-pos">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="10"/></svg><span>Compliant</span>
        </button>
        <button class="pj-sent-btn pj-sent-neg" id="pj-sent-neg">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 8v4m0 4h.01"/><circle cx="12" cy="12" r="10"/></svg><span>Issue found</span>
        </button>
      </div>

      <!-- Comment -->
      <p class="pj-review-label">Notes <span class="pj-optional">(optional)</span></p>
      <textarea id="pj-review-text" class="pj-review-textarea"
                placeholder="Share your review…"
                maxlength="500" rows="3"></textarea>
      <div class="pj-char-count"><span id="pj-char-cur">0</span>/500</div>

      <!-- Submit -->
      <button class="pj-submit-btn" id="pj-submit-btn">
        <span id="pj-submit-label">Save and continue</span>
        <span id="pj-submit-spinner" class="pj-spinner pj-spinner-hidden"></span>
      </button>
    `;

    document.body.appendChild(sheet);
    this._reviewSheet = sheet;

    requestAnimationFrame(() => sheet.classList.add("pj-review-visible"));

    // Wire events
    // Stars
    sheet.querySelectorAll(".pj-star-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const r = parseInt((btn as HTMLElement).dataset.rating ?? "5");
        this._rating = r;
        sheet.querySelectorAll(".pj-star-btn").forEach((s, i) => {
          s.classList.toggle("pj-star-active", i < r);
        });
      });
    });

    // Sentiment
    document.getElementById("pj-sent-pos")?.addEventListener("click", () => {
      this._sentiment = "positive";
      document.getElementById("pj-sent-pos")?.classList.add("pj-sent-active");
      document.getElementById("pj-sent-neg")?.classList.remove("pj-sent-active", "pj-sent-neg-active");
    });
    document.getElementById("pj-sent-neg")?.addEventListener("click", () => {
      this._sentiment = "negative";
      document.getElementById("pj-sent-neg")?.classList.add("pj-sent-active", "pj-sent-neg-active");
      document.getElementById("pj-sent-pos")?.classList.remove("pj-sent-active");
    });

    // Char count
    const textarea = document.getElementById("pj-review-text") as HTMLTextAreaElement;
    textarea?.addEventListener("input", () => {
      const cur = document.getElementById("pj-char-cur");
      if (cur) cur.textContent = String(textarea.value.length);
    });

    // Retake capture — video retakes restart the 10-second recording session
    document.getElementById("pj-retake-btn")?.addEventListener("click", () => {
      this._clearReviewMediaValidationError();
      const hadVideo = !!this._capturedVideoBlob;

      if (hadVideo) {
        this._clearCapturedVideoOnly();
      } else {
        this._clearCapturedMedia();
      }

      this._closeReviewSheet();
      this._showCaptureOverlay(
        poi,
        index,
        total,
        hadVideo ? { autoStartRecording: true } : undefined,
      );
    });

    // Submit
    document.getElementById("pj-submit-btn")?.addEventListener("click", () => this._submitReview());
  }

  private _validateReviewSubmission(): boolean {
    const user = getUser();
    const userResult = validatePjUser(user);
    if (!userResult.valid) {
      this._showToast(userResult.message, "error");
      return false;
    }

    const mediaResult = validateRecordingPresent(!!this._capturedVideoBlob);
    if (!mediaResult.valid) {
      this._showReviewMediaValidationError(mediaResult.message);
      this._showToast(mediaResult.message, "error");
      return false;
    }

    const snapshotResult = validateSnapshotPresent(!!this._capturedBlob);
    if (!snapshotResult.valid) {
      this._showReviewMediaValidationError(snapshotResult.message);
      this._showToast(snapshotResult.message, "error");
      return false;
    }

    if (this._capturedVideoBlob && !this._isValidRecordingDuration(this._videoDurationSeconds)) {
      this._showReviewMediaValidationError(MIN_RECORDING_TOO_SHORT_MSG);
      this._showToast(MIN_RECORDING_TOO_SHORT_MSG, "error");
      return false;
    }

    this._clearReviewMediaValidationError();
    return true;
  }

  // ─────────────────────────────────────────────────
  // Submit
  // ─────────────────────────────────────────────────
  private async _submitReview(): Promise<void> {
    if (!this._validateReviewSubmission()) return;

    const user = getUser();
    if (!user) {
      this._showToast("Please log in first", "error");
      return;
    }

    this._setSubmitting(true);

    try {
      let imageUrl = "";
      let imagePath = "";
      let videoUrl = "";
      let videoPath = "";
      let durationSeconds: number | undefined;

      const ts = Date.now();
      const safeOwner = getPjOwner().replace(/[^a-zA-Z0-9._-]/g, "_");
      const safeEmail = user.email.replace(/[^a-zA-Z0-9._-]/g, "_");

      if (this._capturedVideoBlob) {
        if (!this._isValidRecordingDuration(this._videoDurationSeconds)) {
          throw new Error(MIN_RECORDING_TOO_SHORT_MSG);
        }

        const contentType = this._storageVideoContentType(this._capturedVideoBlob);
        const ext = contentType === "video/mp4"
          ? "mp4"
          : contentType === "video/quicktime"
            ? "mov"
            : "webm";
        videoPath = `${safeOwner}/${safeEmail}/${ts}.${ext}`;
        const videoUploadBlob = new Blob([this._capturedVideoBlob], { type: contentType });

        const { data: uploadData, error: uploadError } = await supabase.storage
          .from("snap_videos")
          .upload(videoPath, videoUploadBlob, {
            contentType,
            upsert: false,
          });

        if (uploadError) {
          throw new Error(`Recording upload failed: ${uploadError.message}`);
        }
        if (!uploadData) {
          throw new Error("Recording upload failed: no upload response from storage");
        }

        videoUrl = storagePublicUrl("snap_videos", videoPath);
        const verify = await fetch(videoUrl, { method: "HEAD" });
        if (!verify.ok) {
          throw new Error("Recording uploaded but is not reachable yet. Please submit again.");
        }
        durationSeconds = this._videoDurationSeconds;
      }

      if (!this._capturedBlob) {
        throw new Error("Snapshot is required before continuing.");
      }

      const contentType = this._capturedBlob.type || "image/jpeg";
      const ext = contentType.includes("png") ? "png" : "jpg";
      imagePath = `${safeOwner}/${safeEmail}/${ts}.${ext}`;

      const { data: uploadData, error: uploadError } = await supabase.storage
        .from("pj_snapshots")
        .upload(imagePath, this._capturedBlob, {
          contentType,
          upsert: false,
        });

      if (uploadError) {
        throw new Error(`Snapshot upload failed: ${uploadError.message}`);
      }
      if (!uploadData) {
        throw new Error("Snapshot upload failed: no upload response from storage");
      }

      imageUrl = supabase.storage.from("pj_snapshots").getPublicUrl(imagePath).data.publicUrl;
      if (!imageUrl) {
        throw new Error("Snapshot upload failed: could not build image URL");
      }

      const reviewText = (document.getElementById("pj-review-text") as HTMLTextAreaElement)?.value?.trim() ?? "";

      const mgr = getJourneyManager();
      const success = await mgr.submitReview({
        imageUrl,
        imagePath,
        videoUrl,
        videoPath,
        durationSeconds,
        reviewText,
        rating: this._rating,
        sentiment: this._sentiment,
      });

      if (!success) {
        throw new Error("Failed to save review");
      }

      // Close sheet
      this._closeReviewSheet();
      this._updateProgressBar();

      const emoji = this._sentiment === "positive" ? "" : "";
      this._showToast(`${emoji} Review saved! Moving to next stop…`, "success");

      this._clearCapturedMedia();

    } catch (err: any) {
      console.error("[PJUI] Submit error:", err);
      this._showToast(err.message || "Something went wrong", "error");
      this._setSubmitting(false);
    }
  }

  private _closeReviewSheet(): void {
    if (!this._reviewSheet) return;
    this._reviewSheet.classList.remove("pj-review-visible");
    setTimeout(() => {
      this._reviewSheet?.remove();
      this._reviewSheet = null;
    }, 320);
  }

  private _setSubmitting(loading: boolean): void {
    const btn = document.getElementById("pj-submit-btn") as HTMLButtonElement | null;
    const label = document.getElementById("pj-submit-label");
    const spinner = document.getElementById("pj-submit-spinner");
    if (!btn || !label || !spinner) return;
    btn.disabled = loading;
    label.textContent = loading ? "Saving…" : "Save and continue →";
    spinner.classList.toggle("pj-spinner-hidden", !loading);
  }

  // ═══════════════════════════════════════════════
  // JOURNEY END — no “experience complete” here; that runs only after “Not now” → PDF popup
  // ═══════════════════════════════════════════════
  private _showCompletionScreen(detail: {
    journeyId: string;
    totalPois: number;
    elapsedSeconds: number;
    totalDistance: number;
  }): void {
    this._progressBar?.remove();
    this._distanceBar?.remove();
    this._completionOverlay?.remove();
    this._completionOverlay = null;

    this._pdfCompletionDetail = detail;
    window.setTimeout(() => this._showAdditionalIssuePrompt(detail), 350);
  }

  /** Hide DOM chrome (e.g. corner logo) while reading the WebGL canvas for snapshots. */
  private _prepareUiForCanvasRead(): () => void {
    const wm = document.getElementById("watermark");
    const prevVis = wm ? wm.style.visibility : "";
    document.body.classList.add("pj-capture-clean");
    if (wm) wm.style.visibility = "hidden";
    return () => {
      document.body.classList.remove("pj-capture-clean");
      if (wm) wm.style.visibility = prevVis;
    };
  }

  private async _capturePjSnapshotBlob(): Promise<Blob> {
    const restore = this._prepareUiForCanvasRead();
    window.dispatchEvent(new CustomEvent("pj-snapshot-capture-hide-destination", { detail: { hide: true } }));
    try {
      await new Promise<void>((res) => requestAnimationFrame(() => requestAnimationFrame(() => res())));
      return await captureScreenshot();
    } finally {
      window.dispatchEvent(new CustomEvent("pj-snapshot-capture-hide-destination", { detail: { hide: false } }));
      restore();
    }
  }

  // ═══════════════════════════════════════════════
  // PDF GENERATION (jsPDF — MOBILE-SAFE)
  // ═══════════════════════════════════════════════

  /** Load jsPDF from CDN once */
  private async _loadJsPDF(): Promise<void> {
    if ((window as any).jspdf) return;
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Failed to load jsPDF"));
      document.head.appendChild(s);
    });
  }

  /** Fetch an image URL and return base64 data plus natural dimensions for aspect-safe PDF layout. */
  private async _imgToBase64(
    url: string,
    maxWidth = 960,
  ): Promise<{ dataUrl: string; naturalWidth: number; naturalHeight: number } | null> {
    try {
      const resp = await fetch(url, { mode: "cors" });
      const blob = await resp.blob();
      const objectUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error("image load failed"));
          el.src = objectUrl;
        });
        const naturalWidth = Math.max(1, img.naturalWidth || maxWidth);
        const naturalHeight = Math.max(1, img.naturalHeight || maxWidth);
        const scale = Math.min(1, maxWidth / naturalWidth);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(naturalHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return {
          dataUrl: canvas.toDataURL("image/jpeg", 0.82),
          naturalWidth,
          naturalHeight,
        };
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch {
      return null;
    }
  }

  /** Max media width as a fraction of PDF content width. */
  private _pdfMediaMaxWidth(contentW: number, landscape = false): number {
    return contentW * (landscape ? 0.9 : 0.86);
  }

  /** Short label for PDF links — hides Supabase host and long storage paths. */
  private _pdfShortMediaLabel(url: string, fallback: string): string {
    const trimmed = String(url || "").trim();
    const path = extractStorageObjectPath("snap_videos", trimmed)
      || extractStorageObjectPath("pj_snapshots", trimmed);
    if (path) {
      const parts = path.split("/").filter(Boolean);
      if (parts.length >= 2) {
        return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
      }
      return parts[parts.length - 1] || fallback;
    }
    return fallback;
  }

  private _pdfFitMediaSize(
    naturalWidth: number,
    naturalHeight: number,
    maxW: number,
    maxH: number,
  ): { w: number; h: number } {
    const nw = Math.max(1, naturalWidth);
    const nh = Math.max(1, naturalHeight);
    const scale = Math.min(maxW / nw, maxH / nh, 1);
    return { w: nw * scale, h: nh * scale };
  }

  private _pdfCenteredX(margin: number, contentW: number, mediaW: number): number {
    return margin + Math.max(0, (contentW - mediaW) / 2);
  }

  /** jsPDF link() uses (x, y, width, height) — not corner coordinates. */
  private _addPdfLink(
    doc: any,
    x: number,
    y: number,
    w: number,
    h: number,
    url: string,
  ): void {
    const trimmed = String(url || "").trim();
    if (!trimmed || typeof doc.link !== "function") return;
    doc.link(x, y, Math.max(0.5, w), Math.max(0.5, h), { url: trimmed });
  }

  private _drawPdfHyperlinkAction(
    doc: any,
    x: number,
    y: number,
    label: string,
    url: string,
  ): void {
    doc.setTextColor(37, 99, 235);
    doc.setFontSize(9);
    doc.setFont("helvetica", "bold");
    doc.text(label, x, y);
    const linkW = doc.getTextWidth(label);
    const linkH = 4;
    doc.setDrawColor(37, 99, 235);
    doc.setLineWidth(0.25);
    doc.line(x, y + 0.8, x + linkW, y + 0.8);
    this._addPdfLink(doc, x, y - linkH, linkW, linkH * 2, url);
  }

  private _estimatePdfDownloadBlockHeight(doc: any, _label: string, contentW: number): number {
    const hint = "Click here to view the full-size image.";
    doc.setFontSize(7.5);
    doc.setFont("helvetica", "normal");
    const hintLines = doc.splitTextToSize(hint, contentW) as string[];
    return 4 + 9 + 6 + hintLines.length * 3.5 + 4;
  }

  private _drawPdfDownloadButton(
    doc: any,
    ctx: { y: number },
    label: string,
    url: string,
    contentX: number,
    contentW: number,
  ): void {
    const btnH = 9;
    const padX = 10;
    doc.setFontSize(9);
    doc.setFont("helvetica", "bold");
    const textW = doc.getTextWidth(label);
    const btnW = textW + padX * 2;
    const btnX = contentX + Math.max(0, (contentW - btnW) / 2);
    const btnTop = ctx.y + 2;

    doc.setFillColor(37, 99, 235);
    doc.setDrawColor(29, 78, 216);
    doc.setLineWidth(0.3);
    doc.roundedRect(btnX, btnTop, btnW, btnH, 2, 2, "FD");
    doc.setTextColor(255, 255, 255);
    doc.text(label, btnX + btnW / 2, btnTop + btnH / 2, { align: "center", baseline: "middle" });
    this._addPdfLink(doc, btnX, btnTop, btnW, btnH, url);
    ctx.y = btnTop + btnH + 6;
  }

  private _drawPdfClickableUrl(
    doc: any,
    x: number,
    y: number,
    url: string,
    maxWidth: number,
    options?: { addLinks?: boolean },
  ): number {
    const shareUrl = String(url || "").trim();
    if (!shareUrl) return y;

    const addLinks = options?.addLinks !== false;
    doc.setTextColor(37, 99, 235);
    doc.setFontSize(8);
    doc.setFont("helvetica", "normal");
    const lines = doc.splitTextToSize(shareUrl, maxWidth) as string[];
    const lineH = 4;
    let cursorY = y;
    lines.forEach((line) => {
      if (addLinks && typeof doc.textWithLink === "function") {
        doc.textWithLink(line, x, cursorY, { url: shareUrl });
      } else {
        doc.text(line, x, cursorY);
        if (addLinks) {
          this._addPdfLink(doc, x, cursorY - lineH, doc.getTextWidth(line), lineH + 1, shareUrl);
        }
      }
      const lineW = doc.getTextWidth(line);
      doc.setDrawColor(37, 99, 235);
      doc.setLineWidth(0.2);
      doc.line(x, cursorY + 0.6, x + lineW, cursorY + 0.6);
      cursorY += lineH + 1;
    });
    return cursorY + 2;
  }

  private _drawPdfMetaLine(
    doc: any,
    x: number,
    y: number,
    label: string,
    value: string,
  ): number {
    doc.setTextColor(100, 116, 139);
    doc.setFontSize(8);
    doc.setFont("helvetica", "bold");
    doc.text(label, x, y);
    const labelW = doc.getTextWidth(label);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(51, 65, 85);
    const safeValue = this._pdfDisplayText(value, "—");
    doc.text(safeValue, x + labelW + 2, y);
    return y + 5;
  }

  /** Reject blob, localhost, file, and other non-public recording URLs for PDF export. */
  private _isPdfPublicRecordingUrl(url: string): boolean {
    const trimmed = String(url || "").trim();
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) return false;
    const lower = trimmed.toLowerCase();
    if (lower.startsWith("blob:") || lower.startsWith("file:")) return false;
    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase();
      if (
        host === "localhost"
        || host === "127.0.0.1"
        || host === "[::1]"
        || host === "::1"
        || host.endsWith(".local")
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  private _computePdfRecordingCardHeight(
    thumbH: number,
    recording: { capturedAt: string; urlReachable?: boolean; url?: string },
    cardPad: number,
    urlTextMaxW = 160,
  ): number {
    const metaLines = recording.capturedAt ? 2 : 1;
    let linkBlockH = 10;
    if (recording.urlReachable) {
      const shareUrl = String(recording.url || "").trim();
      const estimatedLines = shareUrl
        ? Math.max(1, Math.ceil(shareUrl.length / Math.max(24, Math.floor(urlTextMaxW / 2))))
        : 1;
      linkBlockH = 5 + estimatedLines * 5 + 2;
    }
    return cardPad + 6 + 9 + thumbH + 6 + linkBlockH + metaLines * 5 + 3 + cardPad;
  }

  private _formatPdfDuration(seconds: number): string {
    const whole = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(whole / 60);
    const secs = whole % 60;
    const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));
    return `${pad2(mins)}:${pad2(secs)}`;
  }

  private async _verifyPdfMediaUrl(url: string): Promise<boolean> {
    const trimmed = String(url || "").trim();
    if (!this._isPdfPublicRecordingUrl(trimmed)) return false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
      const head = await fetch(trimmed, { method: "HEAD", signal: controller.signal });
      if (head.ok) return true;
    } catch {
      /* HEAD often blocked on storage — try ranged GET */
    }
    try {
      const get = await fetch(trimmed, {
        method: "GET",
        headers: { Range: "bytes=0-1" },
        signal: controller.signal,
      });
      return get.ok || get.status === 206;
    } catch {
      return false;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /** Keeps manual Y in sync with jsPDF (avoids blank pages after addImage). */
  private _pdfEnsureSpace(
    doc: any,
    ctx: { y: number; pageH: number; margin: number },
    needed: number,
  ): void {
    const limit = ctx.pageH - ctx.margin;
    if (ctx.y + needed > limit) {
      doc.addPage();
      ctx.y = ctx.margin;
    }
  }

  private _pdfPlaceImage(
    doc: any,
    ctx: { y: number; pageH: number; margin: number },
    dataUrl: string,
    x: number,
    w: number,
    h: number,
  ): void {
    this._pdfEnsureSpace(doc, ctx, h + 2);
    const pagesBefore = doc.internal.getNumberOfPages();
    doc.addImage(dataUrl, this._pdfImageFormat(dataUrl), x, ctx.y, w, h);
    const pagesAfter = doc.internal.getNumberOfPages();
    if (pagesAfter > pagesBefore) {
      ctx.y = ctx.margin + h;
    } else {
      ctx.y += h;
    }
  }

  private _pdfImageFormat(dataUrl: string): "PNG" | "JPEG" {
    return dataUrl.startsWith("data:image/png") ? "PNG" : "JPEG";
  }

  private async _preparePdfMediaMaps(reviews: any[]): Promise<Map<number, {
    snapshotB64: string | null;
    snapshotUrl: string | null;
    snapshotUrlReachable: boolean;
    snapshotNaturalWidth: number;
    snapshotNaturalHeight: number;
    recording: {
      url: string;
      urlReachable: boolean;
      storagePath?: string;
      durationLabel: string;
      capturedAt: string;
      name: string;
      thumbB64: string | null;
      thumbNaturalWidth: number;
      thumbNaturalHeight: number;
    } | null;
  }>> {
    const mediaMap = new Map<number, {
      snapshotB64: string | null;
      snapshotUrl: string | null;
      snapshotUrlReachable: boolean;
      snapshotNaturalWidth: number;
      snapshotNaturalHeight: number;
      recording: {
        url: string;
        urlReachable: boolean;
        storagePath?: string;
        durationLabel: string;
        capturedAt: string;
        name: string;
        thumbB64: string | null;
        thumbNaturalWidth: number;
        thumbNaturalHeight: number;
      } | null;
    }>();

    await Promise.all(reviews.map(async (review, i) => {
      const imgUrl = resolveStoragePublicUrl(
        "pj_snapshots",
        review.image_path,
        review.image_url,
      );
      const videoPath = String(review.video_path || "").trim();
      const videoUrl = (videoPath
        ? storagePublicUrl("snap_videos", videoPath)
        : resolveStoragePublicUrl("snap_videos", null, review.video_url)
      ).trim();
      const hasRecording = Boolean(videoUrl);
      const imagePathStr = String(review.image_path || "");
      const isPosterOnly = hasRecording && imagePathStr.includes("_poster");

      let imageAsset: { dataUrl: string; naturalWidth: number; naturalHeight: number } | null = null;
      if (imgUrl) {
        imageAsset = await this._imgToBase64(imgUrl);
        const altImgUrl = review.image_path
          ? storagePublicUrl("pj_snapshots", review.image_path)
          : "";
        if (!imageAsset && altImgUrl && imgUrl !== altImgUrl) {
          imageAsset = await this._imgToBase64(altImgUrl);
        }
      }

      const capturedAt = review.created_at
        ? formatPdfCapturedAt(review.created_at)
        : "";
      const poiLabel = review.pj_pois?.poi_name || "Stop";

      let snapshotB64: string | null = null;
      let snapshotUrl: string | null = null;
      let snapshotUrlReachable = false;
      let snapshotNaturalWidth = 4;
      let snapshotNaturalHeight = 3;
      let recording: {
        url: string;
        urlReachable: boolean;
        storagePath?: string;
        durationLabel: string;
        capturedAt: string;
        name: string;
        thumbB64: string | null;
        thumbNaturalWidth: number;
        thumbNaturalHeight: number;
      } | null = null;

      if (hasRecording) {
        const durationSec = Number(review.duration_seconds || 0);
        const meetsMinimumDuration = durationSec <= 0 || this._isValidRecordingDuration(durationSec);
        if (meetsMinimumDuration) {
          const urlReachable = await this._verifyPdfMediaUrl(videoUrl);
          recording = {
            url: videoUrl,
            urlReachable,
            storagePath: videoPath,
            durationLabel: durationSec > 0 ? this._formatPdfDuration(durationSec) : "—",
            capturedAt,
            name: poiLabel,
            thumbB64: imageAsset?.dataUrl ?? null,
            thumbNaturalWidth: imageAsset?.naturalWidth ?? 16,
            thumbNaturalHeight: imageAsset?.naturalHeight ?? 9,
          };
        }
      }

      if (imageAsset && !isPosterOnly) {
        snapshotB64 = imageAsset.dataUrl;
        snapshotNaturalWidth = imageAsset.naturalWidth;
        snapshotNaturalHeight = imageAsset.naturalHeight;
        snapshotUrl = imgUrl || null;
        if (snapshotUrl) {
          snapshotUrlReachable = await this._verifyPdfMediaUrl(snapshotUrl);
        }
      }

      mediaMap.set(i, {
        snapshotB64,
        snapshotUrl,
        snapshotUrlReachable,
        snapshotNaturalWidth,
        snapshotNaturalHeight,
        recording,
      });
    }));

    return mediaMap;
  }

  /** Wrap long text to fit within maxWidth (pt). Returns array of lines */
  private _wrapText(doc: any, text: string, maxWidth: number): string[] {
    return doc.splitTextToSize(text, maxWidth) as string[];
  }

  /** Never print raw URLs in the PDF (comments, titles, etc.). */
  private _pdfDisplayText(text: string | null | undefined, fallback: string): string {
    const cleaned = String(text ?? "")
      .replace(/https?:\/\/[^\s]+/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned || fallback;
  }

  /** Draw recording thumbnail with play affordance (visual only — link is on URL text below). */
  private _drawPdfRecordingThumbnail(
    doc: any,
    x: number,
    y: number,
    w: number,
    h: number,
    thumbDataUrl: string | null,
  ): void {
    let drewThumb = false;
    if (thumbDataUrl) {
      try {
        doc.addImage(thumbDataUrl, this._pdfImageFormat(thumbDataUrl), x, y, w, h);
        drewThumb = true;
      } catch {
        drewThumb = false;
      }
    }
    if (!drewThumb) {
      doc.setFillColor(241, 245, 249);
      doc.rect(x, y, w, h, "F");
    }

    const cx = x + w / 2;
    const cy = y + h / 2 - 1;
    const radius = Math.min(w, h) * 0.14;

    doc.setFillColor(255, 255, 255);
    doc.circle(cx, cy, radius, "F");
    doc.setDrawColor(37, 99, 235);
    doc.setLineWidth(0.3);
    doc.circle(cx, cy, radius, "S");

    const tri = radius * 0.5;
    doc.setFillColor(37, 99, 235);
    doc.triangle(
      cx - tri * 0.4,
      cy - tri * 0.72,
      cx - tri * 0.4,
      cy + tri * 0.72,
      cx + tri * 0.76,
      cy,
      "F",
    );

  }

  private _estimatePdfRecordingBlockHeight(
    contentW: number,
    recording: {
      url?: string;
      capturedAt: string;
      urlReachable?: boolean;
      thumbNaturalWidth: number;
      thumbNaturalHeight: number;
    },
  ): number {
    const maxW = this._pdfMediaMaxWidth(contentW);
    const thumbSize = this._pdfFitMediaSize(
      recording.thumbNaturalWidth,
      recording.thumbNaturalHeight,
      maxW,
      32,
    );
    const urlTextMaxW = contentW - 4 - 12;
    return this._computePdfRecordingCardHeight(thumbSize.h, recording, 6, urlTextMaxW);
  }

  private _drawPdfSnapshotSection(
    doc: any,
    margin: number,
    contentW: number,
    ctx: { y: number; pageH: number; margin: number },
    snapshotB64: string,
    snapshotUrl: string | null,
    snapshotUrlReachable: boolean,
    naturalWidth: number,
    naturalHeight: number,
    recordingBlockH = 0,
  ): void {
    const maxW = this._pdfMediaMaxWidth(contentW);
    const downloadLabel = "View image";
    const canLinkSnapshot = Boolean(
      snapshotUrl && (snapshotUrlReachable || this._isPdfPublicRecordingUrl(snapshotUrl)),
    );
    const downloadBlockH = canLinkSnapshot
      ? this._estimatePdfDownloadBlockHeight(doc, downloadLabel, contentW)
      : 6;
    const remaining = ctx.pageH - ctx.margin - ctx.y - recordingBlockH - downloadBlockH - 24;
    const maxH = Math.min(58, Math.max(30, remaining));
    const size = this._pdfFitMediaSize(naturalWidth, naturalHeight, maxW, maxH);
    this._pdfEnsureSpace(doc, ctx, 10 + size.h + downloadBlockH);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10);
    doc.setFont("helvetica", "bold");
    doc.text("Snapshot", margin + 4, ctx.y + 5);
    ctx.y += 10;

    const imgX = this._pdfCenteredX(margin, contentW, size.w);
    try {
      this._pdfPlaceImage(doc, ctx, snapshotB64, imgX, size.w, size.h);
    } catch {
      doc.setTextColor(100, 116, 139);
      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");
      doc.text("Snapshot preview unavailable.", margin + 4, ctx.y + 6);
      ctx.y += 12;
    }

    if (canLinkSnapshot) {
      ctx.y += 4;
      this._drawPdfDownloadButton(doc, ctx, downloadLabel, snapshotUrl!, margin, contentW);
      doc.setTextColor(100, 116, 139);
      doc.setFontSize(7.5);
      doc.setFont("helvetica", "normal");
      const hint = "Click here to view the full-size image.";
      const hintLines = doc.splitTextToSize(hint, contentW) as string[];
      doc.text(hintLines, margin + contentW / 2, ctx.y, { align: "center", maxWidth: contentW });
      ctx.y += hintLines.length * 3.5 + 4;
    } else {
      ctx.y += 6;
    }
  }

  private _drawPdfRecordingSection(
    doc: any,
    margin: number,
    contentW: number,
    ctx: { y: number; pageH: number; margin: number },
    recording: {
      url: string;
      urlReachable: boolean;
      storagePath?: string;
      durationLabel: string;
      capturedAt: string;
      name: string;
      thumbB64: string | null;
      thumbNaturalWidth: number;
      thumbNaturalHeight: number;
    },
  ): void {
    const maxW = this._pdfMediaMaxWidth(contentW);
    const thumbSize = this._pdfFitMediaSize(
      recording.thumbNaturalWidth,
      recording.thumbNaturalHeight,
      maxW,
      32,
    );
    const cardPad = 6;
    const cardX = margin + 2;
    const cardW = contentW - 4;
    const metaX = cardX + cardPad;
    const urlTextMaxW = cardW - cardPad * 2;
    const shareUrl = String(recording.url || "").trim();
    const hasShareableUrl = recording.urlReachable && this._isPdfPublicRecordingUrl(shareUrl);
    const cardH = this._computePdfRecordingCardHeight(thumbSize.h, recording, cardPad, urlTextMaxW);
    this._pdfEnsureSpace(doc, ctx, cardH + 4);

    const cardStartY = ctx.y;
    const thumbX = this._pdfCenteredX(margin, contentW, thumbSize.w);

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(cardX, cardStartY, cardW, cardH, 3, 3, "FD");

    let innerY = cardStartY + cardPad + 6;
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10);
    doc.setFont("helvetica", "bold");
    doc.text("Screen Recording", metaX, innerY);
    innerY += 9;

    this._drawPdfRecordingThumbnail(
      doc,
      thumbX,
      innerY,
      thumbSize.w,
      thumbSize.h,
      recording.thumbB64,
    );
    innerY += thumbSize.h + 6;

    if (hasShareableUrl) {
      doc.setTextColor(100, 116, 139);
      doc.setFontSize(8);
      doc.setFont("helvetica", "bold");
      doc.text("Recording Link:", metaX, innerY);
      innerY += 5;
      innerY = this._drawPdfClickableUrl(doc, metaX, innerY, shareUrl, urlTextMaxW);
    } else {
      doc.setTextColor(100, 116, 139);
      doc.setFontSize(8);
      doc.setFont("helvetica", "italic");
      doc.text("Recording available inside the application.", metaX, innerY, { maxWidth: urlTextMaxW });
      innerY += 7;
    }

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(9);
    doc.setFont("helvetica", "bold");
    doc.text(this._pdfDisplayText(recording.name, "—"), metaX, innerY);
    innerY += 6;
    if (recording.capturedAt) {
      innerY = this._drawPdfMetaLine(doc, metaX, innerY, "Captured:", recording.capturedAt);
    }

    ctx.y = cardStartY + cardH + 6;
  }

  private async _blobToBase64(blob: Blob): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = String(reader.result ?? "");
        const commaIndex = result.indexOf(",");
        if (commaIndex === -1) {
          reject(new Error("Failed to encode PDF for email"));
          return;
        }
        resolve(result.slice(commaIndex + 1));
      };
      reader.onerror = () => reject(new Error("Failed to read generated PDF"));
      reader.readAsDataURL(blob);
    });
  }

  private async _sendPdfReportEmail(params: {
    pdfBlob: Blob;
    detail: { totalPois: number; elapsedSeconds: number; totalDistance: number };
    reviewCount: number;
    userName: string;
    toEmail?: string;
  }): Promise<void> {
    const toEmail = (params.toEmail ?? DEFAULT_ADMIN_EMAIL).trim();
    if (!toEmail) return;

    const pdfBase64 = await this._blobToBase64(params.pdfBlob);
    const response = await fetch(`${SUPABASE_URL}/functions/v1/email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": `Bearer ${SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify({
        toEmail,
        subject: "SpaceCheck XR PDF Report",
        userName: params.userName,
        totalPois: params.detail.totalPois,
        elapsedSeconds: params.detail.elapsedSeconds,
        totalDistance: params.detail.totalDistance,
        reviewCount: params.reviewCount,
        fileName: "POIs_Journey_Report.pdf",
        pdfBase64,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(errText || `Email function failed (${response.status})`);
    }
  }

  private async _generatePDFReport(
    detail: any,
    options?: {
      programmatic?: boolean;
      extraIssues?: Array<{
        title: string;
        review_text: string;
        rating: number;
        image_url: string;
        video_url?: string;
        video_path?: string;
        duration_seconds?: number;
      }>;
      pdfButtonId?: string;
      pdfLabelId?: string;
    }
  ): Promise<void> {
    const programmatic = Boolean(options?.programmatic);
    const pdfButtonId = options?.pdfButtonId ?? "pj-pdf-btn";
    const pdfLabelId = options?.pdfLabelId ?? "pj-pdf-label";
    const btn = document.getElementById(pdfButtonId) as HTMLButtonElement | null;
    const label = document.getElementById(pdfLabelId);
    if (!programmatic && (!btn || !label)) return;

    if (btn) btn.disabled = true;
    if (label) label.innerText = "Preparing report…";

    try {
      const [_, reviews] = await Promise.all([
        this._loadJsPDF(),
        getJourneyManager().getJourneyReviews(),
      ]);
      const { jsPDF } = (window as any).jspdf;

      if (label) label.innerText = "Loading media…";
      const mediaMap = await this._preparePdfMediaMaps(reviews);

      if (label) label.innerText = "Building PDF…";
      const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
      const pageW = 210;
      const pageH = 297;
      const margin = 15;
      const contentW = pageW - margin * 2;
      const pdfCtx = { y: margin, pageH, margin };

      const checkPage = (needed: number) => {
        this._pdfEnsureSpace(doc, pdfCtx, needed);
      };

      // ── HEADER ──
      doc.setFillColor(9, 13, 22);
      doc.rect(0, 0, pageW, 42, "F");
      doc.setFillColor(122, 211, 255);
      doc.rect(0, 38, pageW, 1.2, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(20);
      doc.setFont("helvetica", "bold");
      doc.text("SpaceCheck XR Report", margin, 16);
      doc.setFontSize(11);
      doc.setFont("helvetica", "normal");
      doc.text("Check your space from anywhere.", margin, 24);

      const dateStr = formatDateInFeatureTimeZone(new Date());
      const userName = (window as any).APP_USER?.email || "Guest";
      doc.setTextColor(191, 208, 236);
      doc.setFont("courier", "normal");
      doc.setFontSize(8);
      doc.text(`Date: ${dateStr}`, pageW - margin, 15, { align: "right" });
      doc.text(`${userName} Timezone ${getFeatureTimeZoneLabel()}`, pageW - margin, 20, { align: "right" });

      pdfCtx.y = 50;

      // ── STATS ROW ──
      const mins = Math.floor(detail.elapsedSeconds / 60);
      const secs = detail.elapsedSeconds % 60;
      const distM = detail.totalDistance.toFixed(1);
      const statW = contentW / 3 - 3;
      const stats = [
        { val: String(detail.totalPois), lbl: "Stops Visited" },
        { val: `${mins}m ${secs}s`, lbl: "Time Elapsed" },
        { val: `${distM}m`, lbl: "Distance Walked" },
      ];

      stats.forEach((s, i) => {
        const sx = margin + i * (statW + 4.5);
        doc.setFillColor(19, 27, 45);
        doc.setDrawColor(122, 211, 255);
        doc.roundedRect(sx, pdfCtx.y, statW, 22, 3, 3, "FD");
        doc.setTextColor(122, 211, 255);
        doc.setFontSize(16);
        doc.setFont("helvetica", "bold");
        doc.text(s.val, sx + statW / 2, pdfCtx.y + 10, { align: "center" });
        doc.setTextColor(191, 208, 236);
        doc.setFontSize(8);
        doc.setFont("courier", "normal");
        doc.text(s.lbl.toUpperCase(), sx + statW / 2, pdfCtx.y + 18, { align: "center" });
      });

      pdfCtx.y += 30;

      // ── SECTION TITLE ──
      doc.setTextColor(160, 124, 255);
      doc.setFontSize(14);
      doc.setFont("helvetica", "bold");
      doc.text("Detailed Stops & Snapshots", margin, pdfCtx.y);
      pdfCtx.y += 3;
      doc.setDrawColor(122, 211, 255);
      doc.setLineWidth(0.5);
      doc.line(margin, pdfCtx.y, margin + 80, pdfCtx.y);
      pdfCtx.y += 8;

      // ── REVIEWS (issue report layout per stop) ──
      for (let i = 0; i < reviews.length; i++) {
        const r = reviews[i];
        const poiName = r.pj_pois?.poi_name || "Unknown Location";
        const media = mediaMap.get(i);

        const commentText = this._pdfDisplayText(r.review_text, "No comment provided.");
        const commentLines = this._wrapText(doc, commentText, contentW - 8);

        checkPage(14);

        const recBlockH = media?.recording
          ? this._estimatePdfRecordingBlockHeight(contentW, media.recording)
          : 0;

        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(margin, pdfCtx.y, contentW, 10, 2, 2, "FD");
        doc.setTextColor(15, 23, 42);
        doc.setFontSize(11);
        doc.setFont("helvetica", "bold");
        doc.text(`Issue Report — ${i + 1}. ${poiName}`, margin + 4, pdfCtx.y + 7);
        doc.setTextColor(100, 116, 139);
        doc.setFontSize(8);
        doc.setFont("helvetica", "normal");
        const distReached = `Distance: ${Number(r.distance_to_poi).toFixed(2)}m`;
        doc.text(distReached, margin + contentW - 4, pdfCtx.y + 7, { align: "right" });
        pdfCtx.y += 14;

        if (media?.snapshotB64) {
          this._drawPdfSnapshotSection(
            doc,
            margin,
            contentW,
            pdfCtx,
            media.snapshotB64,
            media.snapshotUrl,
            media.snapshotUrlReachable,
            media.snapshotNaturalWidth,
            media.snapshotNaturalHeight,
            recBlockH,
          );
        }

        if (media?.recording) {
          this._drawPdfRecordingSection(
            doc,
            margin,
            contentW,
            pdfCtx,
            media.recording,
          );
        }

        const sentLabel = r.sentiment === "positive" ? "Positive" : "Needs Improvement";
        const ratingStr = `[${r.rating}/5]`;
        checkPage(12 + commentLines.length * 4.5 + 8);
        doc.setFontSize(9);
        if (r.sentiment === "positive") {
          doc.setTextColor(22, 101, 52);
        } else {
          doc.setTextColor(153, 27, 27);
        }
        doc.setFont("helvetica", "bold");
        doc.text(sentLabel, margin + 4, pdfCtx.y + 5);
        doc.setTextColor(245, 158, 11);
        doc.setFontSize(11);
        doc.text(`Rating: ${ratingStr}`, margin + 44, pdfCtx.y + 5);

        doc.setTextColor(51, 65, 85);
        doc.setFontSize(9);
        doc.setFont("helvetica", "normal");
        doc.text(commentLines, margin + 4, pdfCtx.y + 12);
        pdfCtx.y += 12 + commentLines.length * 4.5 + 6;

        if (i < reviews.length - 1) {
          checkPage(4);
          doc.setDrawColor(226, 232, 240);
          doc.setLineWidth(0.2);
          doc.line(margin + 10, pdfCtx.y, margin + contentW - 10, pdfCtx.y);
          pdfCtx.y += 6;
        }
      }

      if (reviews.length === 0) {
        doc.setTextColor(100, 116, 139);
        doc.setFontSize(11);
        doc.text("No reviews recorded for this journey.", pageW / 2, pdfCtx.y + 10, { align: "center" });
        pdfCtx.y += 20;
      }

      // ── ADDED COMMUNITY ISSUES (user-submitted points with snapshots) ──
      const extras = options?.extraIssues ?? [];
      if (extras.length > 0) {
        checkPage(28);
        pdfCtx.y += 6;
        doc.setTextColor(160, 124, 255);
        doc.setFontSize(14);
        doc.setFont("helvetica", "bold");
        doc.text("Added community issues", margin, pdfCtx.y);
        pdfCtx.y += 3;
        doc.setDrawColor(122, 211, 255);
        doc.setLineWidth(0.5);
        doc.line(margin, pdfCtx.y, margin + 95, pdfCtx.y);
        pdfCtx.y += 8;

        for (let ei = 0; ei < extras.length; ei++) {
          const ex = extras[ei];
          checkPage(14);
          const issueTitle = this._pdfDisplayText(ex.title, "Submitted issue");

          doc.setFillColor(241, 245, 249);
          doc.setDrawColor(226, 232, 240);
          doc.roundedRect(margin, pdfCtx.y, contentW, 9, 2, 2, "FD");
          doc.setTextColor(15, 23, 42);
          doc.setFontSize(10);
          doc.setFont("helvetica", "bold");
          doc.text(`Issue Report — ${issueTitle}`, margin + 4, pdfCtx.y + 6);
          pdfCtx.y += 12;

          const videoPathEx = String(ex.video_path || "").trim();
          const videoUrlEx = (videoPathEx
            ? storagePublicUrl("snap_videos", videoPathEx)
            : resolveStoragePublicUrl("snap_videos", null, ex.video_url)
          ).trim();
          const hasVideoEx = Boolean(videoUrlEx);
          const imagePathEx = String((ex as { image_path?: string }).image_path || "");
          const isPosterOnlyEx = hasVideoEx && imagePathEx.includes("_poster");

          let imageAssetEx: { dataUrl: string; naturalWidth: number; naturalHeight: number } | null = null;
          if (ex.image_url) {
            imageAssetEx = await this._imgToBase64(ex.image_url);
          }

          const durationEx = Number(ex.duration_seconds || 0);
          const recordingEx = hasVideoEx && (durationEx <= 0 || this._isValidRecordingDuration(durationEx))
            ? {
                url: videoUrlEx,
                urlReachable: await this._verifyPdfMediaUrl(videoUrlEx),
                storagePath: videoPathEx,
                durationLabel: durationEx > 0
                  ? this._formatPdfDuration(durationEx)
                  : "—",
                capturedAt: formatPdfCapturedAt(new Date()),
                name: issueTitle,
                thumbB64: imageAssetEx?.dataUrl ?? null,
                thumbNaturalWidth: imageAssetEx?.naturalWidth ?? 16,
                thumbNaturalHeight: imageAssetEx?.naturalHeight ?? 9,
              }
            : null;

          const recBlockHEx = recordingEx
            ? this._estimatePdfRecordingBlockHeight(contentW, recordingEx)
            : 0;

          if (imageAssetEx && !isPosterOnlyEx) {
            const snapshotUrlEx = String(ex.image_url || "").trim();
            const snapshotReachable = snapshotUrlEx
              ? await this._verifyPdfMediaUrl(snapshotUrlEx)
              : false;
            this._drawPdfSnapshotSection(
              doc,
              margin,
              contentW,
              pdfCtx,
              imageAssetEx.dataUrl,
              snapshotUrlEx || null,
              snapshotReachable,
              imageAssetEx.naturalWidth,
              imageAssetEx.naturalHeight,
              recBlockHEx,
            );
          }

          if (recordingEx) {
            this._drawPdfRecordingSection(doc, margin, contentW, pdfCtx, recordingEx);
          }

          doc.setTextColor(245, 158, 11);
          doc.setFontSize(10);
          doc.setFont("helvetica", "bold");
          doc.text(`Rating: [${ex.rating}/5]`, margin + 4, pdfCtx.y + 5);

          doc.setTextColor(51, 65, 85);
          doc.setFontSize(9);
          doc.setFont("helvetica", "normal");
          const linesEx = this._wrapText(
            doc,
            this._pdfDisplayText(ex.review_text, "No comment."),
            contentW - 8,
          );
          doc.text(linesEx, margin + 4, pdfCtx.y + 12);
          pdfCtx.y += 12 + linesEx.length * 4.5 + 8;

          if (ei < extras.length - 1) {
            checkPage(4);
            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.2);
            doc.line(margin + 10, pdfCtx.y, margin + contentW - 10, pdfCtx.y);
            pdfCtx.y += 6;
          }
        }
      }

      // ── FOOTER ──
      checkPage(20);
      pdfCtx.y += 8;
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.3);
      doc.line(margin, pdfCtx.y, margin + contentW, pdfCtx.y);
      pdfCtx.y += 6;
      doc.setTextColor(148, 163, 184);
      doc.setFontSize(8);
      doc.text("Generated automatically by SpaceCheck XR", pageW / 2, pdfCtx.y, { align: "center" });

      // 5️⃣ SAVE — blob download (works on mobile!)
      const pdfBlob = doc.output("blob");
      const blobUrl = URL.createObjectURL(pdfBlob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `SpaceCheck_XR_Report.pdf`;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();

      // Cleanup
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(blobUrl);
      }, 2000);

      if (label) label.innerText = "Downloaded ✓";
      const participant = getUser();
      const reportUserName = participant?.name || participant?.email || "Guest";
      const recipientEmail = (participant?.email || DEFAULT_ADMIN_EMAIL).trim();
      void this._sendPdfReportEmail({
        pdfBlob,
        detail: {
          totalPois: Number(detail.totalPois || 0),
          elapsedSeconds: Number(detail.elapsedSeconds || 0),
          totalDistance: Number(detail.totalDistance || 0),
        },
        reviewCount: reviews.length,
        userName: reportUserName,
        toEmail: recipientEmail,
      }).then(() => {
        if (label) label.innerText = "Downloaded · email sent ✓";
      }).catch((emailErr: unknown) => {
        console.warn("[PJUI] PDF generated, but email send failed:", emailErr);
        if (label) label.innerText = "Downloaded ✓";
      });
      setTimeout(() => {
        if (btn) btn.disabled = false;
        if (label) label.innerText = "Download SpaceCheck XR Report (PDF)";
      }, 3000);

    } catch (err: any) {
      console.error("[PJUI] PDF generation failed:", err);
      this._showToast(err.message || "Failed to generate PDF", "error");
      if (btn) btn.disabled = false;
      if (label) label.innerText = "Download SpaceCheck XR Report (PDF)";
    }
  }

  private _spawnConfetti(container: HTMLElement | null): void {
    if (!container) return;

    const colors = ["#FFD700", "#FF6B6B", "#4CAF50", "#2196F3", "#FF9800", "#E91E63", "#9C27B0"];
    for (let i = 0; i < 60; i++) {
      const particle = document.createElement("div");
      particle.className = "pj-confetti-particle";
      particle.style.cssText = `
        left: ${Math.random() * 100}%;
        background: ${colors[i % colors.length]};
        animation-delay: ${Math.random() * 1.5}s;
        animation-duration: ${2 + Math.random() * 2}s;
      `;
      container.appendChild(particle);
    }
  }

  // ─────────────────────────────────────────────────
  // Toast
  // ─────────────────────────────────────────────────
  private _showToast(message: string, type: "success" | "error" = "success"): void {
    document.querySelectorAll(".pj-toast").forEach(t => t.remove());

    const toast = document.createElement("div");
    toast.className = "pj-toast";
    toast.style.borderColor = type === "success" ? "rgba(74,222,128,.3)" : "rgba(239,68,68,.3)";
    toast.innerHTML = `
      <span class="pj-toast-dot" style="background:${type === "success" ? "#4ade80" : "#ef4444"}"></span>
      <span style="color:#fff;font-size:13px;font-family:'Inter',system-ui,sans-serif">${message}</span>
    `;
    document.body.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transition = "opacity .3s";
      setTimeout(() => toast.remove(), 350);
    }, 3200);
  }

  // ═══════════════════════════════════════════════
  // STYLES
  // ═══════════════════════════════════════════════
  private _injectStyles(): void {
    if (document.getElementById("pj-ui-styles")) return;
    const s = document.createElement("style");
    s.id = "pj-ui-styles";
    s.textContent = `
      /* ── Flash ─────────────────────────────────── */
      @keyframes pj-flash { 0%{opacity:.6} 100%{opacity:0} }
      body.pj-capture-clean #watermark {
        visibility: hidden !important;
      }

      .pj-pdf-export-inner {
        width: min(380px, 100%);
        margin: 0 auto;
        text-align: center;
      }
      .pj-pdf-export-inner { text-align:left; }
      .pj-pdf-export-inner .pj-stats-grid {
        margin-bottom: 18px;
      }
      .pj-pdf-export-blurb {
        margin-bottom: 16px !important;
      }
      .pj-pdf-export-overlay .pj-completion-card {
        transform: scale(1) translateY(0);
      }

      /* ═══════════════════════════════════════════
         LOCALIZATION INTRO
         ═══════════════════════════════════════════ */
      .pj-localize-overlay {
        position:fixed;inset:0;z-index:21000;
        display:flex;align-items:flex-end;justify-content:center;
        padding:0 20px 26px;
        background:transparent;
        opacity:0;transition:opacity .28s ease;
        pointer-events:none;
      }
      .pj-localize-overlay.pj-visible { opacity:1; }
      .pj-localize-card {
        width:min(420px,calc(100vw - 28px));
        border-radius:22px;
        padding:14px 20px 20px;
        background:#ffffff;
        border:1px solid rgba(29,36,43,.1);
        box-shadow:0 16px 40px rgba(0,0,0,.45);
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-localize-handle {
        width:38px;height:4px;border-radius:999px;
        background:rgba(255,255,255,.28);
        margin:0 auto 14px;
      }
      .pj-localize-title {
        margin:0 0 10px;
        text-align:center;
        color:#1d242b;
        font-size:28px;
        line-height:1;
        font-weight:700;
        letter-spacing:.2px;
      }
      .pj-localize-sub {
        margin:0 0 18px;
        color:#d4e0f4;
        text-align:center;
        font-size:14px;
        font-weight:500;
      }
      .pj-localize-progress-row {
        display:flex;align-items:center;gap:10px;
      }
      .pj-localize-track {
        flex:1;height:10px;border-radius:999px;
        background:rgba(255,255,255,.12);
        overflow:hidden;
      }
      .pj-localize-fill {
        width:64%;
        height:100%;
        border-radius:999px;
        background:linear-gradient(90deg,#3d4a56,#3d4a56);
      }
      .pj-localize-person,
      .pj-localize-pin {
        font-size:18px;
        line-height:1;
      }
      .pj-localize-fail-overlay {
        position:fixed;inset:0;z-index:22000;
        display:flex;align-items:center;justify-content:center;
        background:rgba(0,0,0,.5);
        backdrop-filter:blur(6px);
        opacity:0;
        transition:opacity .18s ease;
      }
      .pj-localize-fail-overlay.pj-visible { opacity:1; }
      .pj-localize-fail-card {
        width:min(360px,calc(100vw - 32px));
        border-radius:18px;
        padding:18px 16px 14px;
        background:linear-gradient(160deg,rgba(18,18,30,.97),rgba(12,12,22,.98));
        border:1px solid rgba(29,36,43,.22);
        box-shadow:0 20px 44px rgba(0,0,0,.45);
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-localize-fail-title {
        margin:0 0 8px;
        color:#1d242b;
        font-size:20px;
        font-weight:800;
      }
      .pj-localize-fail-desc {
        margin:0 0 14px;
        color:#a9bddf;
        font-size:13px;
        line-height:1.45;
      }
      .pj-localize-fail-actions {
        display:flex;
        gap:10px;
      }
      .pj-localize-fail-btn {
        flex:1;
        height:42px;
        border-radius:12px;
        border:none;
        font-size:14px;
        font-weight:700;
        font-family:'Inter',system-ui,sans-serif;
        cursor:pointer;
      }
      .pj-localize-fail-exit {
        background:rgba(255,255,255,.08);
        color:#d5e2f8;
        border:1px solid rgba(255,255,255,.16);
      }
      .pj-localize-fail-retry {
        background:linear-gradient(135deg,#1d242b,#1d242b);
        color:#fff;
      }

      /* ═══════════════════════════════════════════
         START OVERLAY
         ═══════════════════════════════════════════ */
      .pj-start-overlay {
        position:fixed;inset:0;z-index:20000;
        display:flex;align-items:center;justify-content:center;
        background:rgba(0,0,0,.7);
        backdrop-filter:blur(12px);
        opacity:0;transition:opacity .35s ease;
      }
      .pj-start-overlay.pj-visible,
      .pj-start-overlay.pj-start-overlay--force-show.pj-visible {
        opacity:1 !important;
        visibility:visible !important;
        pointer-events:auto !important;
      }
      #pj-start-overlay.pj-start-overlay--force-show {
        visibility:visible !important;
        pointer-events:auto !important;
      }
      .pj-start-card {
        width:min(420px,calc(100vw - 32px));
        padding:36px 28px;
        background:linear-gradient(180deg,#ffffff 0%,#f5f5f5 100%);
        border:1px solid rgba(29,36,43,.1);
        border-radius:28px;
        text-align:center;
        box-shadow:0 24px 80px rgba(0,0,0,.6);
      }
      .pj-start-brand {
        display:flex;
        flex-direction:column;
        align-items:center;
        justify-content:center;
        gap:10px;
        margin-bottom:12px;
      }
      .pj-start-icon {
        width:56px;
        height:56px;
        margin:0;
        display:flex;
        align-items:center;
        justify-content:center;
        flex-shrink:0;
      }
      .pj-start-icon svg {
        display:block;
        width:52px;
        height:52px;
      }
      .pj-start-title {
        font-size:28px;font-weight:800;color:#1d242b;
        margin:0;letter-spacing:-.5px;
        font-family:'Inter',system-ui,sans-serif;
        text-align:center;
        line-height:1.15;
      }
      .pj-start-desc {
        font-size:14px;color:rgba(29,36,43,.65);
        margin:0 0 24px;line-height:1.5;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-start-steps {
        display:flex;flex-wrap:wrap;align-items:center;gap:8px;
        margin-bottom:28px;text-align:left;
      }
      .pj-step {
        display:inline-flex;align-items:center;gap:6px;
        font-size:13px;color:rgba(29,36,43,.75);
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-step-num {
        color:#1d242b;
        font-weight:700;
        font-size:13px;
      }
      .pj-start-btn {
        width:100%;padding:16px;border-radius:16px;border:none;
        background:#1d242b;
        color:#fff;font-size:16px;font-weight:700;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;
        box-shadow:0 10px 36px rgba(29,36,43,.38);
        transition:transform .14s,box-shadow .14s;
      }
      .pj-start-btn-arrow { font-weight:900; }
      .pj-start-btn:active { transform:scale(.97); }

      /* ═══════════════════════════════════════════
         CAPTURE OVERLAY
         ═══════════════════════════════════════════ */
      .pj-capture-overlay {
        position:fixed;inset:0;z-index:15000;
        display:flex;flex-direction:column;justify-content:flex-end;
        padding:0;pointer-events:none;
        transition:opacity .2s ease;
      }
      .pj-capture-overlay.pj-visible { pointer-events:auto; }
      .pj-capture-overlay--above-sheet { z-index:25100 !important; }
      .pj-capture-prompt {
        display:flex;flex-direction:column;width:100%;
        justify-content:flex-end;padding:0 20px 24px;
      }
      .pj-capture-prompt--recording-only {
        padding-bottom:max(24px, env(safe-area-inset-bottom, 24px));
      }
      .pj-capture-prompt--recording-only .pj-capture-recording-ui {
        margin-bottom:0;
      }
      .pj-capture-bottom-dock {
        width:100%;padding:16px 20px max(28px, env(safe-area-inset-bottom, 28px));
        background:linear-gradient(to top, rgba(0,0,0,.82) 0%, rgba(0,0,0,.55) 70%, transparent 100%);
        pointer-events:auto;flex-shrink:0;
      }
      .pj-capture-bottom-dock .pj-capture-recording-complete-msg {
        margin:0 0 8px;
      }
      .pj-capture-snapshot-prompt {
        margin:0 0 12px;
        text-align:center;
        color:rgba(255,255,255,.92);
        font-size:14px;
        font-weight:600;
        line-height:1.35;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-capture-bottom-dock .pj-capture-actions {
        margin-top:0;
      }
      .pj-capture-bottom-dock .pj-capture-mode-btn {
        max-width:none;flex:1;
      }
      
      .pj-capture-header {
        text-align:center;background:rgba(0,0,0,.6);padding:24px 20px;
        border-radius:24px;backdrop-filter:blur(10px);
        border:1px solid rgba(255,255,255,.15);
      }
      .pj-capture-badge {
        display:inline-block;padding:4px 12px;border-radius:100px;
        background:rgba(255,255,255,.2);color:#fff;
        border:1px solid rgba(255,255,255,.35);
        font-size:12px;font-weight:700;text-transform:uppercase;margin-bottom:8px;
        font-family:'Inter',system-ui,sans-serif;
        letter-spacing:.04em;
      }
      .pj-capture-title { font-size:24px;font-weight:800;color:#fff;margin:0 0 6px;font-family:'Inter',system-ui,sans-serif; }
      .pj-capture-choice-hint {
        font-size:14px;line-height:1.45;color:#fff;margin:0 0 8px;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-capture-choice-hint strong { color:#fff;font-weight:700; }
      .pj-capture-desc { font-size:13px;color:rgba(255,255,255,.65);margin:0;font-family:'Inter',system-ui,sans-serif;white-space:pre-line; }
      .pj-capture-actions-label {
        text-align:center;margin:0 0 10px;font-size:12px;font-weight:600;
        letter-spacing:.04em;text-transform:uppercase;color:rgba(255,255,255,.55);
        font-family:'Inter',system-ui,sans-serif;
      }
      
      .pj-capture-frame {
        flex:1;position:relative;margin:30px 0;
      }
      .pj-capture-corners {
        position:absolute;inset:0;
        background:
          linear-gradient(to right, #fff 4px, transparent 4px) 0 0,
          linear-gradient(to right, #fff 4px, transparent 4px) 0 100%,
          linear-gradient(to left, #fff 4px, transparent 4px) 100% 0,
          linear-gradient(to left, #fff 4px, transparent 4px) 100% 100%,
          linear-gradient(to bottom, #fff 4px, transparent 4px) 0 0,
          linear-gradient(to bottom, #fff 4px, transparent 4px) 100% 0,
          linear-gradient(to top, #fff 4px, transparent 4px) 0 100%,
          linear-gradient(to top, #fff 4px, transparent 4px) 100% 100%;
        background-repeat:no-repeat;
        background-size:40px 40px;
        opacity:.6;
      }
      
      .pj-capture-btn {
        width:72px;height:72px;border-radius:50%;border:4px solid #fff;
        background:rgba(255,255,255,.2);color:#fff;
        display:flex;align-items:center;justify-content:center;
        margin:0 auto;cursor:pointer;backdrop-filter:blur(4px);
        box-shadow:0 8px 32px rgba(0,0,0,.4);transition:transform .15s;
        flex-shrink:0;font-size:0; /* Hide text, just show icon */
      }
      .pj-capture-btn:active { transform:scale(.92);background:rgba(255,255,255,.4);border-width:6px; }

      .pj-hidden { display:none !important; }
      .pj-capture-actions {
        display:flex;gap:14px;justify-content:center;align-items:center;
        flex-shrink:0;margin-top:8px;
      }
      .pj-capture-mode-btn {
        flex:1;max-width:160px;min-height:52px;border-radius:16px;
        border:2px solid rgba(255,255,255,.85);background:rgba(255,255,255,.18);
        color:#fff;font-size:13px;font-weight:700;font-family:'Inter',system-ui,sans-serif;
        display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;
        cursor:pointer;backdrop-filter:blur(4px);
      }
      .pj-capture-record-btn { border-color:#fca5a5;background:rgba(239,68,68,.25); }
      .pj-capture-save-btn {
        border-color:#86efac;background:rgba(34,197,94,.35);max-width:200px;
      }
      .pj-capture-mode-btn:active { transform:scale(.94); }
      .pj-capture-recording-complete-msg {
        text-align:center;margin:12px 0 4px;font-size:15px;font-weight:700;
        color:#86efac;font-family:'Inter',system-ui,sans-serif;
      }
      .pj-snapshot-preview-wrap {
        margin-top:12px;text-align:center;
      }
      .pj-snapshot-preview-img {
        max-width:min(220px, 70vw);max-height:140px;border-radius:12px;
        border:2px solid rgba(255,255,255,.5);object-fit:cover;
      }
      .pj-capture-recording-ui {
        text-align:center;background:rgba(0,0,0,.55);padding:18px 20px 16px;border-radius:20px;
        border:1px solid rgba(239,68,68,.45);flex-shrink:0;
        margin-bottom:8px;
      }
      .pj-capture-overlay.pj-recording-locked .pj-capture-prompt--recording-only {
        padding-bottom:max(28px, env(safe-area-inset-bottom, 28px));
      }
      .pj-recording-indicator {
        display:inline-flex;align-items:center;justify-content:center;gap:8px;
        margin-bottom:10px;
      }
      .pj-recording-dot {
        width:10px;height:10px;border-radius:999px;background:#ef4444;
        box-shadow:0 0 0 0 rgba(239,68,68,.55);
        animation:pj-recording-pulse 1.2s ease-in-out infinite;
      }
      @keyframes pj-recording-pulse {
        0% { box-shadow:0 0 0 0 rgba(239,68,68,.55); }
        70% { box-shadow:0 0 0 10px rgba(239,68,68,0); }
        100% { box-shadow:0 0 0 0 rgba(239,68,68,0); }
      }
      .pj-recording-status-text {
        font-size:14px;font-weight:700;color:#fecaca;
        font-family:'Inter',system-ui,sans-serif;letter-spacing:.02em;
      }
      .pj-capture-recording-sublabel {
        margin:0 0 4px;font-size:11px;font-weight:600;color:rgba(255,255,255,.72);
        text-transform:uppercase;letter-spacing:.08em;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-capture-recording-label {
        margin:0 0 6px;font-size:13px;font-weight:600;color:#fecaca;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-capture-recording-timer {
        margin:0 0 10px;font-size:34px;font-weight:800;color:#fff;
        font-family:'Inter',system-ui,sans-serif;letter-spacing:.06em;
        font-variant-numeric:tabular-nums;
        transition:transform .18s ease,color .18s ease;
      }
      .pj-capture-recording-message {
        margin:0 0 10px;font-size:12px;line-height:1.45;color:rgba(255,255,255,.82);
        font-family:'Inter',system-ui,sans-serif;
        max-width:280px;margin-left:auto;margin-right:auto;
      }
      .pj-capture-recording-message.pj-recording-message--ready {
        color:#bbf7d0;
      }
      .pj-capture-recording-complete {
        margin:0 0 12px;font-size:13px;font-weight:700;color:#86efac;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-capture-stop-btn {
        min-width:180px;min-height:48px;border-radius:999px;border:none;
        background:#ef4444;color:#fff;font-size:14px;font-weight:700;
        cursor:pointer;font-family:'Inter',system-ui,sans-serif;
        transition:opacity .2s,transform .14s,background .2s;
      }
      .pj-capture-stop-btn:disabled {
        opacity:.45;cursor:not-allowed;transform:none;background:#991b1b;
      }
      .pj-capture-overlay.pj-recording-locked .pj-capture-followup,
      .pj-capture-overlay.pj-recording-locked .pj-capture-actions,
      .pj-capture-overlay.pj-recording-locked .pj-capture-actions-label {
        pointer-events:none !important;
      }
      .pj-capture-followup {
        flex-shrink:0;margin-top:12px;
      }
      .pj-capture-followup-card {
        background:rgba(0,0,0,.72);border:1px solid rgba(255,255,255,.25);
        border-radius:20px;padding:20px 18px;text-align:center;
        backdrop-filter:blur(8px);
      }
      .pj-capture-followup-message {
        margin:0 0 18px;font-size:15px;line-height:1.45;font-weight:600;
        color:#fff;font-family:'Inter',system-ui,sans-serif;
      }
      .pj-capture-followup-actions {
        display:flex;flex-direction:column;gap:10px;
      }
      .pj-capture-followup-primary,
      .pj-capture-followup-secondary {
        width:100%;min-height:48px;border-radius:14px;border:none;
        font-size:14px;font-weight:700;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-capture-followup-primary {
        background:#fff;color:#1d242b;
      }
      .pj-capture-followup-secondary {
        background:rgba(255,255,255,.12);color:#fff;
        border:1px solid rgba(255,255,255,.35);
      }
      .pj-review-media-preview {
        position:relative;margin-bottom:8px;
      }
      .pj-review-media-retake-row {
        display:flex;
        justify-content:flex-end;
        align-items:center;
        margin-bottom:10px;
      }
      .pj-retake-btn--above {
        position:static;
        display:inline-flex;
        align-items:center;
        gap:8px;
        margin:0;
        height:38px;
        min-height:38px;
        max-height:40px;
        padding:0 14px;
        flex-direction:row;
        white-space:nowrap;
      }
      .pj-review-media-stack-inner {
        display:flex;flex-direction:column;gap:14px;
      }
      .pj-review-media-stack-inner .pj-review-preview-wrap,
      .pj-review-media-stack-inner .pj-review-media-block {
        margin-bottom:0;
      }
      .pj-review-media-block { margin-bottom:18px; }
      .pj-review-media-meta {
        display:flex;align-items:center;justify-content:space-between;gap:12px;
        margin-bottom:10px;
      }
      .pj-review-media-badge {
        display:inline-flex;align-items:center;padding:6px 12px;border-radius:8px;
        background:rgba(29,36,43,.12);border:1px solid rgba(29,36,43,.28);
        color:#5c6b78;font-size:11px;font-weight:600;letter-spacing:.02em;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-review-preview-wrap--video {
        position:relative;border-radius:14px;overflow:hidden;
        background:#f0f0f0;border:1px solid rgba(29,36,43,.1);
        box-shadow:0 8px 24px rgba(0,0,0,.35);
      }
      .pj-review-preview-video {
        width:100%;display:block;max-height:220px;min-height:140px;
        object-fit:contain;background:#e8e8e8;
      }
      .pj-review-preview-wrap--video,
      .pj-review-preview-wrap {
        position:relative;
      }
      .pj-retake-btn--inline {
        display:inline-flex;
        margin-top:12px;
        height:38px;
        min-height:38px;
        padding:0 14px;
      }
      .pj-retake-btn span {
        line-height:1;
      }
      .pj-field-error {
        color:#b91c1c;font-size:12px;margin:0 0 14px;
        font-family:'Inter',system-ui,sans-serif;
        min-height:0;
      }
      .pj-field-error:not(:empty) {
        min-height:18px;
      }
      .pj-field-helper {
        font-size:11px;color:rgba(29,36,43,.5);margin:8px 0 0;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-field-invalid.pj-review-media-preview,
      .pj-field-invalid.pj-review-no-img,
      #pj-custom-point-media.pj-field-invalid {
        outline:2px solid #b91c1c;
        outline-offset:2px;
        border-radius:14px;
      }

      /* ═══════════════════════════════════════════
         PROGRESS BAR
         ═══════════════════════════════════════════ */
      body.pj-journey-active:not(.navme-surface-scanning):not(.pj-awaiting-world-localize) #pj-progress-bar.pj-journey-chrome--visible,
      body.pj-journey-active:not(.navme-surface-scanning):not(.pj-awaiting-world-localize) #pj-distance-bar.pj-journey-chrome--visible {
        visibility:visible !important;
        opacity:1 !important;
        pointer-events:auto !important;
        display:block !important;
      }
      .pj-progress-bar {
        position:fixed;top:0;left:0;right:0;z-index:11080;
        padding:12px 16px 10px;
        background:linear-gradient(180deg,rgba(0,0,0,.85) 0%,rgba(0,0,0,.4) 80%,transparent 100%);
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-progress-header {
        display:flex;justify-content:space-between;align-items:center;
        margin-bottom:8px;
      }
      .pj-progress-label {
        font-size:11px;font-weight:600;text-transform:uppercase;
        letter-spacing:.8px;color:rgba(255,255,255,.5);
      }
      .pj-progress-pct {
        font-size:13px;font-weight:700;color:#3d4a56;
      }
      .pj-segments {
        display:flex;gap:0;width:100%;
        height:6px;
        border-radius:999px;
        overflow:hidden;
      }
      .pj-seg {
        flex:1;height:100%;border-radius:0;position:relative;
        background:rgba(255,255,255,.12);overflow:hidden;
        display:flex;align-items:center;justify-content:center;
      }
      .pj-seg-fill {
        position:absolute;inset:0;border-radius:3px;
        transition:background .3s ease;
      }
      .pj-seg-done .pj-seg-fill { background:#1d242b; }
      .pj-seg-active .pj-seg-fill {
        background:linear-gradient(90deg,#1d242b,#3d4a56);
        animation:pj-pulse 1.5s ease-in-out infinite;
      }
      .pj-seg-dot {
        display:none;
      }
      .pj-seg-done .pj-seg-dot { color:#4ade80;font-size:10px; }
      .pj-seg-active .pj-seg-dot { color:#3d4a56;font-size:10px;font-weight:800; }
      @keyframes pj-pulse {
        0%,100%{opacity:.7} 50%{opacity:1}
      }
      .pj-progress-meta {
        display:flex;justify-content:space-between;align-items:center;
        margin-top:6px;font-size:11px;color:rgba(255,255,255,.4);
      }
      .pj-current-name { color:#3d4a56;font-weight:600; }

      /* ═══════════════════════════════════════════
         DISTANCE BAR
         ═══════════════════════════════════════════ */
      .pj-distance-bar {
        position:fixed;top:80px;left:50%;transform:translateX(-50%);
        z-index:10045;
      }
      .pj-additional-issue-overlay,
      .pj-pdf-export-overlay {
        position: fixed;
        inset: 0;
        z-index: 21950;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
        background: rgba(0,0,0,.55);
        backdrop-filter: blur(8px);
        opacity: 0;
        pointer-events: none;
        transition: opacity .28s ease;
      }
      .pj-additional-issue-overlay.pj-visible,
      .pj-pdf-export-overlay.pj-visible {
        opacity: 1;
        pointer-events: auto;
      }
      .pj-pdf-export-overlay {
        z-index: 21960;
      }
      .pj-additional-issue-card {
        width: min(340px, 100%);
        padding: 22px 20px 18px;
        border-radius: 20px;
        background: #ffffff;
        border: 1px solid rgba(29,36,43,.1);
        box-shadow: 0 16px 48px rgba(0,0,0,.1);
        font-family: 'Inter', system-ui, sans-serif;
      }
      .pj-additional-issue-title {
        margin: 0 0 10px;
        font-size: 18px;
        font-weight: 700;
        color: #1d242b;
        letter-spacing: -0.2px;
      }
      .pj-additional-issue-desc {
        margin: 0 0 18px;
        font-size: 13px;
        line-height: 1.45;
        color: rgba(29,36,43,.65);
      }
      .pj-additional-issue-actions {
        display: flex;
        gap: 10px;
        flex-direction: column;
      }
      .pj-additional-issue-actions--single {
        justify-content: center;
      }
      .pj-additional-issue-actions--single .pj-additional-issue-primary {
        width: 100%;
        max-width: 100%;
      }
      .pj-pdf-export-download {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 10px;
        min-height: 50px;
        padding: 0 18px;
        white-space: nowrap;
      }
      .pj-pdf-export-download svg {
        flex-shrink: 0;
      }
      .pj-pdf-export-download span {
        line-height: 1.2;
      }
      @media (min-width: 380px) {
        .pj-additional-issue-actions {
          flex-direction: row;
          justify-content: flex-end;
        }
        .pj-additional-issue-secondary { flex: 0 1 auto; }
        .pj-additional-issue-primary { flex: 1 1 auto; min-width: 120px; }
        .pj-additional-issue-actions--single {
          justify-content: center;
        }
      }
      .pj-additional-issue-secondary {
        padding: 12px 16px;
        border-radius: 14px;
        border: 1px solid rgba(255,255,255,.2);
        background: rgba(255,255,255,.06);
        color: #e8eef8;
        font-size: 14px;
        font-weight: 600;
        font-family: inherit;
        cursor: pointer;
      }
      .pj-additional-issue-primary {
        padding: 12px 16px;
        border-radius: 14px;
        border: none;
        background: linear-gradient(135deg,#1d242b,#1d242b);
        color: #fff;
        font-size: 14px;
        font-weight: 700;
        font-family: inherit;
        cursor: pointer;
        box-shadow: 0 8px 24px rgba(29,36,43,.35);
      }
      .pj-additional-issue-secondary:active,
      .pj-additional-issue-primary:active { transform: scale(.98); }

      .pj-custom-point-sheet {
        position: fixed;
        left: 0;
        right: 0;
        bottom: 0;
        z-index: 25000;
        display: flex;
        flex-direction: column;
        background: linear-gradient(180deg,#ffffff 0%,#fafafa 100%);
        border: 1px solid rgba(29,36,43,.1);
        border-bottom: none;
        border-radius: 24px 24px 0 0;
        padding: 0;
        max-height: 92svh;
        overflow: hidden;
        transform: translateY(100%);
        transition: transform .3s cubic-bezier(.32,1,.6,1);
        pointer-events: auto;
        touch-action: manipulation;
      }
      .pj-custom-point-scroll {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        -webkit-overflow-scrolling: touch;
        padding: 0 20px 8px;
      }
      .pj-custom-point-header { margin-bottom: 14px; }
      .pj-custom-point-input {
        width: 100%;
        background: rgba(0,0,0,.04);
        border: 1.5px solid rgba(29,36,43,.12);
        border-radius: 12px;
        color: #1d242b;
        font-size: 14px;
        font-family: 'Inter',system-ui,sans-serif;
        padding: 12px 14px;
        margin-bottom: 14px;
        outline: none;
        box-sizing: border-box;
      }
      .pj-custom-point-input:focus {
        border-color: rgba(29,36,43,.55);
        background: rgba(29,36,43,.06);
      }
      .pj-custom-point-media { margin-bottom: 10px; }
      .pj-custom-point-actions-row {
        display: flex;
        gap: 10px;
        margin-bottom: 16px;
      }
      .pj-custom-point-media-btn {
        flex: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        background: rgba(255,255,255,.08);
        border: 1px solid rgba(255,255,255,.12);
        color: #fff;
        border-radius: 12px;
        min-height: 44px;
        padding: 0 14px;
        font-size: 13px;
        font-weight: 600;
        font-family: 'Inter',system-ui,sans-serif;
        cursor: pointer;
      }
      .pj-custom-media-status {
        display: flex;
        gap: 8px;
        margin: 0 0 8px;
      }
      .pj-custom-media-chip {
        flex: 1;
        text-align: center;
        padding: 6px 8px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: .03em;
        text-transform: uppercase;
        color: rgba(255,255,255,.45);
        border: 1px solid rgba(255,255,255,.12);
        background: rgba(255,255,255,.04);
      }
      .pj-custom-media-chip--done {
        color: #86efac;
        border-color: rgba(134,239,172,.45);
        background: rgba(34,197,94,.12);
      }
      .pj-custom-point-bottom-row {
        display: flex;
        flex-shrink: 0;
        gap: 10px;
        margin-top: 0;
        padding: 12px 20px max(16px, env(safe-area-inset-bottom, 16px));
        background: #ffffff;
        border-top: 1px solid rgba(29,36,43,.08);
        box-shadow: 0 -10px 28px rgba(0,0,0,.06);
        position: relative;
        z-index: 3;
        pointer-events: auto;
      }
      .pj-custom-point-bottom-row .pj-submit-btn {
        flex: 1 1 auto;
        min-height: 48px;
        touch-action: manipulation;
        pointer-events: auto;
      }
      .pj-custom-point-cancel-btn {
        width: 108px;
        min-height: 48px;
        border-radius: 14px;
        border: 1px solid rgba(29,36,43,.12);
        background: #fafafa;
        color: #1d242b;
        font-size: 14px;
        font-weight: 600;
        font-family: 'Inter',system-ui,sans-serif;
        cursor: pointer;
        touch-action: manipulation;
        pointer-events: auto;
      }
      .pj-custom-point-media .pj-review-media-preview {
        margin-bottom: 0;
      }
      .pj-custom-point-sheet .pj-review-preview-video {
        width: 100%;
        display: block;
        max-height: 220px;
        min-height: 140px;
        object-fit: contain;
        background: #e8e8e8;
      }
      .pj-dist-content {
        display:inline-flex;align-items:center;gap:10px;
        padding:10px 20px;border-radius:16px;
        backdrop-filter:blur(20px);
        border:1px solid rgba(255,255,255,.15);
        font-family:'Inter',system-ui,sans-serif;
        color:#fff;white-space:nowrap;
        transition:background .3s,border-color .3s;
      }
      .pj-dist-far { background:rgba(29,36,43,.25);border-color:rgba(29,36,43,.4); }
      .pj-dist-mid { background:rgba(234,179,8,.25);border-color:rgba(234,179,8,.4); }
      .pj-dist-close { background:rgba(34,197,94,.25);border-color:rgba(34,197,94,.4); }
      .pj-dist-name {
        font-weight:600;font-size:13px;
        max-width:min(42vw, 160px);
        overflow:hidden;text-overflow:ellipsis;
      }
      .pj-dist-sep { opacity:.45;font-weight:700;font-size:12px; }
      .pj-dist-value { font-weight:800;font-size:18px; }
      .pj-dist-unit { font-size:11px;color:rgba(255,255,255,.5);font-weight:600; }

      /* ═══════════════════════════════════════════
         REVIEW SHEET
         ═══════════════════════════════════════════ */
      .pj-review-sheet {
        position:fixed;bottom:0;left:0;right:0;z-index:10060;
        background:linear-gradient(180deg,#ffffff 0%,#fafafa 100%);
        border:1px solid rgba(29,36,43,.1);border-bottom:none;
        border-radius:24px 24px 0 0;
        padding:0 20px 32px;
        max-height:90vh;overflow-y:auto;
        transform:translateY(100%);
        transition:transform .32s cubic-bezier(.32,1,.6,1);
        overscroll-behavior:contain;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-review-visible { transform:translateY(0); }

      .pj-review-handle-row { display:flex;justify-content:center;padding:12px 0 8px; }
      .pj-review-handle { width:38px;height:4px;border-radius:100px;background:rgba(255,255,255,.18); }

      .pj-review-header { margin-bottom:16px; }
      .pj-review-badge {
        display:inline-block;padding:4px 10px;border-radius:8px;
        background:rgba(29,36,43,.2);border:1px solid rgba(29,36,43,.3);
        color:#3d4a56;font-size:11px;font-weight:700;
        text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;
      }
      .pj-review-title {
        font-size:20px;font-weight:700;color:#1d242b;
        margin:0;letter-spacing:-.3px;
      }
      .pj-review-desc {
        font-size:13px;color:rgba(29,36,43,.55);margin:4px 0 0;
      }

      .pj-review-preview-wrap {
        position:relative;border-radius:14px;overflow:hidden;
        margin-bottom:18px;background:#f0f0f0;
        border:1px solid rgba(29,36,43,.1);
        box-shadow:0 8px 24px rgba(0,0,0,.35);
      }
      .pj-review-preview-img {
        width:100%;display:block;max-height:200px;object-fit:cover;
      }
      .pj-retake-btn {
        background:rgba(0,0,0,.72);color:rgba(255,255,255,.95);
        font-size:12px;font-weight:600;
        border-radius:20px;border:1px solid rgba(255,255,255,.28);
        backdrop-filter:blur(10px);cursor:pointer;
        display:inline-flex;align-items:center;justify-content:center;gap:6px;
        flex-direction:row;
        font-family:'Inter',system-ui,sans-serif;
        transition:background .2s,transform .14s;
        box-shadow:0 4px 16px rgba(0,0,0,.35);
        box-sizing:border-box;
      }
      .pj-retake-btn:hover { background:rgba(0,0,0,.8);color:#fff; }
      .pj-retake-btn:active { transform:scale(.96); }
      .pj-review-no-img {
        padding:32px;text-align:center;border-radius:16px;
        background:rgba(255,255,255,.04);color:rgba(255,255,255,.3);
        margin-bottom:18px;font-size:14px;
      }

      /* COMPLETION SCREEN */
      .pj-completion-overlay {
        position:fixed;inset:0;z-index:20000;
        background:rgba(0,0,0,.6);backdrop-filter:blur(10px);
        display:flex;align-items:center;justify-content:center;
        opacity:0;pointer-events:none;transition:opacity .4s ease;
        padding:20px;
      }
      .pj-completion-overlay.pj-visible { opacity:1;pointer-events:auto; }
      
      .pj-completion-card {
        background:linear-gradient(180deg,#ffffff 0%,#f5f5f5 100%);
        border:1px solid rgba(29,36,43,.1);
        border-radius:20px;padding:28px 24px 24px;text-align:left;
        width:min(400px,100%);position:relative;overflow:hidden;
        box-shadow:0 24px 48px rgba(0,0,0,.45);
        transform:scale(.98) translateY(12px);transition:transform .35s cubic-bezier(0.16,1,0.3,1);
      }
      .pj-completion-overlay.pj-visible .pj-completion-card { transform:scale(1) translateY(0); }
      .pj-completion-accent {
        position:absolute;top:0;left:0;right:0;height:3px;
        background:linear-gradient(90deg,#1d242b,#3d4a56,#22d3ee);
      }
      .pj-completion-eyebrow {
        margin:0 0 6px;font-size:11px;font-weight:600;letter-spacing:.12em;
        text-transform:uppercase;color:#64748b;font-family:'Inter',system-ui,sans-serif;
      }
      .pj-completion-title {
        font-size:22px;font-weight:700;color:#1d242b;margin:0 0 8px;
        letter-spacing:-.02em;font-family:'Inter',system-ui,sans-serif;
      }
      .pj-completion-subtitle {
        font-size:14px;line-height:1.5;color:rgba(29,36,43,.6);margin:0 0 22px;
        font-family:'Inter',system-ui,sans-serif;
      }
      
      .pj-stats-grid { display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:30px; }
      .pj-stat {
        background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.06);
        border-radius:12px;padding:16px 8px;
      }
      .pj-stat-value { font-size:20px;font-weight:700;color:#3d4a56;margin-bottom:4px;font-family:'Inter',system-ui,sans-serif; }
      .pj-stat-label { font-size:11px;font-weight:600;color:rgba(255,255,255,.4);text-transform:uppercase;letter-spacing:.5px; }
      
      .pj-completion-actions { display:flex;flex-direction:column;gap:12px; }

      .pj-done-btn {
        width:100%;height:50px;background:#1d242b;color:#fff;
        border:none;border-radius:14px;font-size:16px;font-weight:600;
        cursor:pointer;transition:background .2s,transform .1s;
        font-family:'Inter',system-ui,sans-serif;
        display:flex;align-items:center;justify-content:center;
      }
      .pj-done-btn:hover { background:#1d242b; }
      .pj-done-btn:active { transform:scale(.97); }

      .pj-pdf-btn {
        background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.1);
        gap:8px;
      }
      .pj-pdf-btn:hover { background:rgba(255,255,255,.15); }
      .pj-pdf-btn:disabled { opacity:0.6; pointer-events:none; }

      .pj-completion-confetti { position:absolute;inset:0;pointer-events:none;overflow:hidden; }

      /* stars */
      .pj-review-label {
        font-size:12px;font-weight:600;color:rgba(29,36,43,.55);
        margin:0 0 10px;text-transform:uppercase;letter-spacing:.6px;
      }
      .pj-optional { font-weight:400;color:rgba(255,255,255,.25);text-transform:none;letter-spacing:0; }
      .pj-star-row { display:flex;gap:6px;margin-bottom:16px; }
      .pj-star-btn {
        border:none;
        background:transparent;
        color:rgba(255,255,255,.45);
        font-size:32px;
        font-weight:800;
        line-height:1;
        cursor:pointer;
        transition:transform .15s,color .15s,text-shadow .15s;
        padding:0 3px;
      }
      .pj-star-btn.pj-star-active {
        color:#1d242b;
        text-shadow:none;
      }

      /* sentiment */
      .pj-sent-row { display:flex;gap:16px;margin-bottom:20px; }
      .pj-sent-btn {
        border:none;
        background:transparent;
        color:rgba(255,255,255,.58);
        font-size:30px;
        line-height:1;
        padding:0;
        cursor:pointer;
        transition:transform .18s,color .18s,filter .18s;
      }
      .pj-sent-btn.pj-sent-active {
        color:#ffffff;
        filter:drop-shadow(0 0 10px rgba(255,255,255,.22));
        transform:scale(1.06);
      }
      .pj-sent-btn.pj-sent-neg-active {
        color:#ffffff;
        filter:drop-shadow(0 0 10px rgba(255,255,255,.22));
        transform:scale(1.06);
      }

      /* textarea */
      .pj-review-textarea {
        width:100%;background:rgba(0,0,0,.04);
        border:1.5px solid rgba(29,36,43,.12);border-radius:14px;
        color:#1d242b;font-size:14px;font-family:'Inter',system-ui,sans-serif;
        padding:14px 16px;resize:none;outline:none;box-sizing:border-box;
        line-height:1.5;transition:border-color .18s;
      }
      .pj-review-textarea:focus { border-color:rgba(29,36,43,.55);background:rgba(29,36,43,.06); }
      .pj-review-textarea::placeholder { color:rgba(29,36,43,.4); }
      .pj-char-count {
        text-align:right;font-size:11px;color:rgba(255,255,255,.25);margin:4px 2px 18px;
      }

      /* submit */
      .pj-submit-btn {
        width:100%;padding:16px;border-radius:16px;border:none;
        background:linear-gradient(135deg,#1d242b,#1d242b);
        color:#fff;font-size:15px;font-weight:700;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;
        box-shadow:0 6px 24px rgba(29,36,43,.4);
        display:flex;align-items:center;justify-content:center;gap:10px;
        transition:transform .14s,box-shadow .14s;
      }
      .pj-submit-btn:active { transform:scale(.97); }
      .pj-submit-btn:disabled { opacity:.6;cursor:not-allowed;transform:none; }

      .pj-spinner {
        width:16px;height:16px;border-radius:50%;
        border:2px solid rgba(255,255,255,.25);border-top-color:#fff;
        animation:pj-spin .65s linear infinite;flex-shrink:0;
      }
      .pj-spinner-hidden { display:none; }
      @keyframes pj-spin { to{transform:rotate(360deg)} }

      /* ═══════════════════════════════════════════
         COMPLETION SCREEN
         ═══════════════════════════════════════════ */
      .pj-completion-overlay {
        position:fixed;inset:0;z-index:20000;
        display:flex;align-items:center;justify-content:center;
        background:rgba(0,0,0,.8);
        backdrop-filter:blur(16px);
        opacity:0;transition:opacity .4s ease;
      }
      .pj-completion-overlay.pj-visible { opacity:1; }
      .pj-completion-card {
        width:min(420px,calc(100vw - 32px));
        padding:40px 28px;position:relative;overflow:hidden;
        background:linear-gradient(180deg,#ffffff 0%,#f5f5f5 100%);
        border:1px solid rgba(29,36,43,.1);
        border-radius:28px;text-align:center;
        box-shadow:0 16px 48px rgba(0,0,0,.1);
      }
      .pj-completion-confetti {
        position:absolute;inset:0;pointer-events:none;overflow:hidden;
      }
      .pj-confetti-particle {
        position:absolute;top:-10px;
        width:8px;height:8px;border-radius:2px;
        animation:pj-confetti-fall linear forwards;
        opacity:.9;
      }
      @keyframes pj-confetti-fall {
        0% { transform:translateY(0) rotate(0deg);opacity:1; }
        100% { transform:translateY(500px) rotate(720deg);opacity:0; }
      }
      .pj-completion-icon { font-size:56px;margin-bottom:8px; }
      .pj-completion-title {
        font-size:28px;font-weight:800;color:#1d242b;
        margin:0 0 8px;letter-spacing:-.5px;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-completion-subtitle {
        font-size:14px;color:rgba(29,36,43,.6);
        margin:0 0 28px;font-family:'Inter',system-ui,sans-serif;
      }
      .pj-stats-grid {
        display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;
        margin-bottom:28px;
      }
      .pj-stat {
        padding:16px 8px;border-radius:16px;
        background:rgba(255,255,255,.06);
        border:1px solid rgba(255,255,255,.08);
      }
      .pj-stat-value {
        font-size:22px;font-weight:800;color:#3d4a56;
        margin-bottom:4px;font-family:'Inter',system-ui,sans-serif;
      }
      .pj-stat-label {
        font-size:10px;text-transform:uppercase;letter-spacing:.6px;
        color:rgba(255,255,255,.4);font-weight:600;
        font-family:'Inter',system-ui,sans-serif;
      }
      .pj-done-btn {
        width:100%;padding:16px;border-radius:16px;border:none;
        background:#1d242b;
        color:#fff;font-size:16px;font-weight:700;cursor:pointer;
        font-family:'Inter',system-ui,sans-serif;
        box-shadow:0 8px 24px rgba(29,36,43,.18);
        transition:transform .14s;
      }
      .pj-done-btn:active { transform:scale(.97); }

      /* ═══════════════════════════════════════════
         TOAST
         ═══════════════════════════════════════════ */
      .pj-toast {
        position:fixed;bottom:32px;left:50%;transform:translateX(-50%);
        z-index:10070;display:flex;align-items:center;gap:10px;
        padding:13px 20px;border-radius:16px;
        background:rgba(22,22,22,.94);border:1px solid;
        backdrop-filter:blur(16px);
        box-shadow:0 8px 32px rgba(0,0,0,.5);
        white-space:nowrap;animation:pj-toast-in .28s ease-out;
      }
      .pj-toast-dot { width:8px;height:8px;border-radius:50%;flex-shrink:0; }
      @keyframes pj-toast-in {
        from{transform:translateX(-50%) translateY(16px);opacity:0}
        to{transform:translateX(-50%) translateY(0);opacity:1}
      }

      /* Enterprise light theme — final overrides (no blue) */
      .pj-start-overlay,
      .pj-completion-overlay,
      .pj-additional-issue-overlay,
      .pj-pdf-export-overlay {
        background: rgba(250,250,250,.78) !important;
        backdrop-filter: blur(14px);
      }
      .pj-start-card,
      .pj-completion-card,
      .pj-additional-issue-card,
      .pj-review-sheet,
      .pj-custom-point-sheet,
      .pj-localize-card,
      .pj-localize-fail-card {
        background: #ffffff !important;
        border: 1px solid rgba(29,36,43,.1) !important;
        box-shadow: 0 16px 48px rgba(0,0,0,.1) !important;
      }
      .pj-start-title,
      .pj-review-title,
      .pj-completion-title,
      .pj-additional-issue-title,
      .pj-localize-fail-title {
        color: #1d242b !important;
      }
      .pj-start-desc,
      .pj-review-desc,
      .pj-completion-subtitle,
      .pj-additional-issue-desc,
      .pj-localize-sub,
      .pj-localize-fail-desc {
        color: rgba(29,36,43,.65) !important;
      }
      .pj-start-btn,
      .pj-submit-btn,
      .pj-done-btn,
      .pj-additional-issue-primary,
      .pj-localize-fail-retry {
        background: #1d242b !important;
        color: #ffffff !important;
        box-shadow: 0 8px 24px rgba(29,36,43,.18) !important;
      }
      .pj-pdf-btn,
      .pj-custom-point-media-btn,
      .pj-custom-point-cancel-btn,
      .pj-additional-issue-secondary,
      .pj-localize-fail-exit {
        background: #fafafa !important;
        color: #1d242b !important;
        border: 1px solid rgba(29,36,43,.12) !important;
      }
      .pj-review-textarea,
      .pj-custom-point-input {
        background: #fafafa !important;
        color: #1d242b !important;
        border: 1px solid rgba(29,36,43,.12) !important;
      }
      .pj-review-textarea:focus,
      .pj-custom-point-input:focus {
        border-color: rgba(29,36,43,.35) !important;
        box-shadow: 0 0 0 3px rgba(29,36,43,.08) !important;
      }
      .pj-custom-media-chip {
        color: rgba(29,36,43,.45) !important;
        border-color: rgba(29,36,43,.12) !important;
        background: rgba(29,36,43,.04) !important;
      }
      .pj-custom-media-chip--done {
        color: #15803d !important;
        border-color: rgba(21,128,61,.35) !important;
        background: rgba(34,197,94,.1) !important;
      }
      .pj-progress-bar {
        background: linear-gradient(180deg,#ffffff 0%,rgba(255,255,255,.95) 88%,transparent 100%) !important;
        border-bottom: 1px solid rgba(29,36,43,.08);
      }
      .pj-progress-label,
      .pj-progress-meta {
        color: rgba(29,36,43,.55) !important;
      }
      .pj-progress-pct,
      .pj-current-name {
        color: #1d242b !important;
      }
      .pj-seg {
        background: rgba(29,36,43,.08) !important;
      }
      .pj-seg-done .pj-seg-fill {
        background: #1d242b !important;
      }
      .pj-seg-active .pj-seg-fill {
        background: #1d242b !important;
        animation: none !important;
      }
      .pj-review-handle {
        background: rgba(29,36,43,.15) !important;
      }
      .pj-review-badge,
      .pj-review-media-badge {
        background: rgba(29,36,43,.06) !important;
        color: #1d242b !important;
        border: 1px solid rgba(29,36,43,.1) !important;
      }
      .pj-review-label,
      .pj-char-count {
        color: rgba(29,36,43,.5) !important;
      }
      .pj-star-btn {
        color: rgba(29,36,43,.22) !important;
        text-shadow: none !important;
        font-size: 0 !important;
        width: 36px;
        height: 36px;
        padding: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .pj-star-btn.pj-star-active {
        color: #1d242b !important;
      }
      .pj-star-btn svg {
        width: 22px;
        height: 22px;
      }
      .pj-sent-btn {
        flex: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        min-height: 44px;
        padding: 0 14px;
        border-radius: 12px !important;
        border: 1px solid rgba(29,36,43,.12) !important;
        background: #fafafa !important;
        color: #1d242b !important;
        font-size: 13px !important;
        font-weight: 600 !important;
      }
      .pj-sent-btn svg {
        width: 18px;
        height: 18px;
        flex-shrink: 0;
      }
      .pj-sent-btn.pj-sent-active {
        background: #1d242b !important;
        color: #ffffff !important;
        border-color: #1d242b !important;
      }
      .pj-sent-btn.pj-sent-active svg {
        stroke: #ffffff;
      }
      .pj-review-preview-wrap,
      .pj-review-preview-wrap--video {
        background: #f5f5f5 !important;
        border: 1px solid rgba(29,36,43,.1) !important;
        box-shadow: none !important;
      }
      .pj-review-preview-video {
        background: #ebebeb !important;
      }
      .pj-retake-btn {
        background: #ffffff !important;
        color: #1d242b !important;
        border: 1px solid rgba(29,36,43,.14) !important;
        box-shadow: 0 2px 8px rgba(0,0,0,.08) !important;
      }
      .pj-review-no-img {
        background: #fafafa !important;
        color: rgba(29,36,43,.45) !important;
        border: 1px dashed rgba(29,36,43,.15);
      }
      .pj-start-brand {
        display: flex !important;
        flex-direction: column !important;
        align-items: center !important;
        gap: 10px !important;
        margin-bottom: 16px !important;
      }
      .pj-start-icon {
        width: 56px !important;
        height: 56px !important;
        margin: 0 !important;
        animation: none !important;
      }
      .pj-start-icon svg {
        display: block !important;
        width: 52px !important;
        height: 52px !important;
      }
      .pj-start-title {
        margin: 0 !important;
        text-align: center !important;
      }
      .pj-start-steps {
        flex-direction: column !important;
        align-items: stretch !important;
        gap: 10px !important;
        margin-bottom: 24px !important;
      }
      .pj-step {
        display: flex !important;
        align-items: center !important;
        gap: 12px !important;
        padding: 12px 14px !important;
        background: #fafafa !important;
        border: 1px solid rgba(29,36,43,.08) !important;
        border-radius: 12px !important;
        width: 100% !important;
      }
      .pj-step-icon {
        flex-shrink: 0;
        width: 32px;
        height: 32px;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 8px;
        background: #ffffff;
        border: 1px solid rgba(29,36,43,.08);
        color: #1d242b;
      }
      .pj-step-text {
        flex: 1;
        min-width: 0;
        margin: 0;
        padding: 0;
        font-size: 13px;
        line-height: 1.4;
        color: rgba(29,36,43,.75);
        text-align: left;
        white-space: normal;
      }
      .pj-step-text strong {
        display: inline;
        color: #1d242b;
        font-weight: 600;
      }
      .pj-start-btn {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 8px !important;
      }
      .pj-start-btn-arrow {
        font-size: 0 !important;
      }
      .pj-localize-card,
      .pj-localize-fail-card {
        border: 1px solid rgba(29,36,43,.1) !important;
      }
      .pj-localize-title {
        color: #1d242b !important;
        font-size: 28px !important;
      }
      .pj-localize-fill {
        background: #1d242b !important;
      }
      .pj-dist-far {
        background: rgba(29,36,43,.08) !important;
        border-color: rgba(29,36,43,.15) !important;
        color: #1d242b !important;
      }
      .pj-toast {
        background: #ffffff !important;
        border: 1px solid rgba(29,36,43,.1) !important;
        box-shadow: 0 8px 32px rgba(0,0,0,.12) !important;
      }
      .pj-toast span:last-child {
        color: #1d242b !important;
      }
      .pj-review-sheet {
        max-height: 86svh !important;
        padding: 0 14px 18px !important;
      }
      .pj-custom-point-sheet {
        max-height: 86svh !important;
        padding: 0 !important;
      }
      .pj-custom-point-scroll {
        padding: 0 14px 8px !important;
      }
      .pj-custom-point-bottom-row {
        padding: 12px 14px max(16px, env(safe-area-inset-bottom, 16px)) !important;
      }
      .pj-review-preview-wrap {
        max-height: 200px;
        position: relative !important;
      }
      .pj-review-preview-wrap--video {
        position: relative !important;
      }
      .pj-review-preview-img {
        width: 100%;
        max-height: 200px;
        object-fit: contain !important;
        background: #f0f0f0;
      }
      .pj-retake-btn--above {
        position: static !important;
        display: inline-flex !important;
        flex-direction: row !important;
        align-items: center !important;
        gap: 8px !important;
        height: 38px !important;
        min-height: 38px !important;
        max-height: 40px !important;
        width: auto !important;
        padding: 0 14px !important;
      }
      .pj-distance-bar {
        top: 70px !important;
      }
      .pj-progress-bar {
        padding: 10px 12px 8px !important;
      }
      @media (max-width: 430px) {
        .pj-sent-row,
        .pj-custom-point-actions-row {
          gap: 8px !important;
        }
        .pj-sent-btn,
        .pj-custom-point-media-btn {
          font-size: 12px !important;
          min-height: 38px;
        }
      }
    `;
    document.head.appendChild(s);
  }

  // ─────────────────────────────────────────────────
  // Cleanup
  // ─────────────────────────────────────────────────
  dispose(): void {
    this._abortActiveRecording();
    this._finishRecordingUiRestore();
    if (this._smoothRAF) {
      cancelAnimationFrame(this._smoothRAF);
      this._smoothRAF = null;
    }
    this._captureOverlay?.remove();
    this._captureOverlay = null;
    this._progressBar?.remove();
    this._distanceBar?.remove();
    this._reviewSheet?.remove();
    this._additionalIssuePrompt?.remove();
    this._additionalIssuePrompt = null;
    this._pdfExportPopup?.remove();
    this._pdfExportPopup = null;
    this._customPointSheet?.remove();
    this._completionOverlay?.remove();
    this._startOverlay?.remove();
    this._localizeOverlay?.remove();
    this._clearCapturedMedia();
    this._clearCustomPointVideoOnly();
    if (this._customPointPreviewUrl) URL.revokeObjectURL(this._customPointPreviewUrl);
    this._customPointPreviewUrl = null;
    this._customPointBlob = null;
    this._sessionExtraIssues = [];
    this._pdfCompletionDetail = null;
    _renderer = null;
    _scene = null;
    _camera = null;
    document.getElementById("pj-ui-styles")?.remove();
  }
}

// ─────────────────────────────────────────────────
// Singleton
// ─────────────────────────────────────────────────
let _uiInstance: PoisJourneyUI | null = null;
export function initPoisJourneyUI(): PoisJourneyUI {
  if (!_uiInstance) {
    _uiInstance = new PoisJourneyUI();
    console.log("[PoisJourneyUI] Initialized");
  }
  return _uiInstance;
}

export function disposePoisJourneyUI(): void {
  if (!_uiInstance) return;
  _uiInstance.dispose();
  _uiInstance = null;
  console.log("[PoisJourneyUI] Disposed");
}

window.addEventListener("pj-user-logout", () => {
  disposePoisJourneyUI();
});
