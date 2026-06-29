import { Behavior, ContextManager, registerBehaviorRunAtDesignTime } from "@zcomponent/core";
import { WorldTrackingUI } from "@zcomponent/zappar-three/lib/components/WorldTrackingUI";
import { default as Scene } from "./Scene.zcomp";

/** True when Zappar world tracking has localized and surface scan UI is not active. */
export function isWorldLocalizationReady(): boolean {
	if (typeof document === "undefined" || !document.body) return false;
	if (!document.body.classList.contains("zcomponent-localized")) return false;
	if (document.body.classList.contains("navme-surface-scanning")) return false;
	return true;
}

/** Hide nav arrows during room scan / re-localize (same rules as journey chrome). */
export function isNavGuidanceUiSuppressed(): boolean {
	if (typeof document === "undefined" || !document.body) return true;
	if (!document.body.classList.contains("zcomponent-localized")) return true;
	if (document.body.classList.contains("navme-surface-scanning")) return true;
	if (document.body.classList.contains("pj-awaiting-world-localize")) return true;
	return false;
}

interface ConstructionProps { }

/**
 * @zbehavior
 **/
export class customtrackingui extends Behavior<WorldTrackingUI> {

	protected zcomponent = this.getZComponentInstance(Scene);

	private _styleEl: HTMLStyleElement | null = null;
	private _observer: MutationObserver | null = null;
	private _resizeObserver: ResizeObserver | null = null;
	private _debounceTimer: ReturnType<typeof setTimeout> | null = null;
	private _panelFound = false;
	private _watchedPanels = new Set<HTMLElement>();
	private _localizationHintTimer: ReturnType<typeof setTimeout> | null = null;
	private _localizationFailedTimer: ReturnType<typeof setTimeout> | null = null;
	private _bottomNavVisibleClipPlayed = false;
	private _wasSurfaceScanning = false;
	/** True after the first post-localization search auto-open (never again until page reload). */
	private _searchAutoOpenDone = false;
	/** PoisJourneyUI is waiting for pj-localization-complete after pj-localization-start. */
	private _pjLocalizationAwaiting = false;
	private readonly _onBottomNavDisplaySync = () => {
		this._maybeActivateBottomNavVisibleClip();
		this._maybeShowProjectMediaAfterScan();
		this._maybeAutoOpenSearchPanel();
		this._maybeCompletePjLocalization();
	};
	private readonly _onPjLocalizationStart = () => {
		this._pjLocalizationAwaiting = true;
		document.body.classList.add("pj-awaiting-world-localize");
		this._onRelocalizationScanStarted();
		this._scheduleTrackerUiSync();
		window.setTimeout(() => this._maybeCompletePjLocalization(), 0);
	};

	constructor(
		contextManager: ContextManager,
		instance: WorldTrackingUI,
		protected constructorProps: ConstructionProps
	) {
		super(contextManager, instance);

		this._injectStyles();
		this._applyTextOverride();
		this._startTrackerMessageObserver();
		this._startLocalizationMessageTimers();
		window.addEventListener("zcomponent-localized", this._onBottomNavDisplaySync);
		window.addEventListener("pj-localization-start", this._onPjLocalizationStart);
	}

	private _injectStyles(): void {
		if (this._styleEl) return;

		const style = document.createElement("style");
		style.id = "navme-worldtracking-style-override";
		style.textContent = `
			/* Hide SDK shell */
			.zappar-placement-ui,
			.zappar-world-tracker-ui {
				background: transparent !important;
				box-shadow: none !important;
				border: none !important;
			}

			/* Hide default Zappar SVGs */
			.zappar-placement-ui svg,
			.zappar-world-tracker-ui svg,
			.navme-tracker-message svg {
				display: none !important;
				width: 0 !important;
				height: 0 !important;
			}

			/* ── Card ── */
			.navme-tracker-message {
				position: fixed !important;
				top: 50% !important;
				left: 50% !important;
				transform: translate(-50%, -50%) !important;
				box-sizing: border-box !important;
				width: min(80vw, 270px) !important;
				max-width: 80vw !important;
				height: auto !important;
				min-height: 0 !important;
				max-height: none !important;
				padding: 24px 22px 20px !important;
				border-radius: 16px !important;
				background: rgba(255, 255, 255, 0.96) !important;
				backdrop-filter: blur(16px) saturate(150%);
				-webkit-backdrop-filter: blur(16px) saturate(150%);
				border: 0.5px solid rgba(60, 60, 67, 0.10) !important;
				box-shadow: 0 8px 28px rgba(0,0,0,0.10), 0 2px 8px rgba(0,0,0,0.05) !important;
				color: rgba(0,0,0,0.90) !important;
				font-family: -apple-system, "SF Pro Text", BlinkMacSystemFont, "Inter", system-ui, sans-serif !important;
				text-align: center !important;
				z-index: 99999 !important;
				display: flex !important;
				flex-direction: column !important;
				align-items: center !important;
				justify-content: flex-start !important;
				gap: 0 !important;
				overflow: hidden !important;
				pointer-events: none !important;
				animation: navme-fadein 0.3s ease-out forwards;
				will-change: opacity, transform;
			}
			@keyframes navme-fadein {
				from { opacity: 0; transform: translate(-50%, calc(-50% + 10px)) scale(0.97); }
				to   { opacity: 1; transform: translate(-50%, -50%) scale(1); }
			}

			/* Hide SDK text */
			.navme-tracker-message > p,
			.navme-tracker-message > span,
			.navme-tracker-message > div:not(.navme-scanner-ui) {
				display: none !important;
			}

			/* Also hide any SDK sibling text that sits outside our UI */
			.navme-tracker-message > *:not(.navme-scanner-ui) {
				display: none !important;
			}

			/* ── Scanner wrapper ── */
			.navme-scanner-ui {
				display: flex !important;
				flex-direction: column !important;
				align-items: center !important;
				width: 100% !important;
			}

			/* ── Bracket frame ── */
			.navme-scanner-frame {
				position: relative;
				width: 100px;
				height: 100px;
				margin: 0 0 14px 0;
			}
			.navme-scanner-frame .corner {
				position: absolute;
				width: 16px;
				height: 16px;
				border-color: rgba(0,0,0,0.65);
				border-style: solid;
				border-width: 0;
			}
			.navme-scanner-frame .corner.tl {
				top: 0; left: 0;
				border-top-width: 2px;
				border-left-width: 2px;
				border-top-left-radius: 3px;
			}
			.navme-scanner-frame .corner.tr {
				top: 0; right: 0;
				border-top-width: 2px;
				border-right-width: 2px;
				border-top-right-radius: 3px;
			}
			.navme-scanner-frame .corner.bl {
				bottom: 0; left: 0;
				border-bottom-width: 2px;
				border-left-width: 2px;
				border-bottom-left-radius: 3px;
			}
			.navme-scanner-frame .corner.br {
				bottom: 0; right: 0;
				border-bottom-width: 2px;
				border-right-width: 2px;
				border-bottom-right-radius: 3px;
			}

			/* ── Phone scan UI (Google Pay-like feel) ── */
			.navme-phone-scan {
				position: absolute;
				top: 50%; left: 50%;
				transform: translate(-50%, -50%);
				width: 88px;
				height: 88px;
				display: flex;
				align-items: center;
				justify-content: center;
			}
			.navme-phone-shell {
				position: absolute;
				width: 38px;
				height: 62px;
				border-radius: 10px;
				border: 2px solid rgba(0,0,0,0.55);
				background: linear-gradient(
					180deg,
					rgba(255,255,255,0.8) 0%,
					rgba(247,247,247,0.92) 100%
				);
				box-shadow: inset 0 1px 0 rgba(255,255,255,0.6);
				overflow: hidden;
			}
			.navme-phone-notch {
				position: absolute;
				top: 5px;
				left: 50%;
				transform: translateX(-50%);
				width: 14px;
				height: 3px;
				border-radius: 3px;
				background: rgba(0,0,0,0.28);
			}
			.navme-phone-wave {
				position: absolute;
				left: 4px;
				right: 4px;
				top: -26px;
				height: 22px;
				border-radius: 8px;
				background: linear-gradient(
					180deg,
					rgba(66, 133, 244, 0.00) 0%,
					rgba(66, 133, 244, 0.18) 28%,
					rgba(66, 133, 244, 0.52) 50%,
					rgba(66, 133, 244, 0.18) 72%,
					rgba(66, 133, 244, 0.00) 100%
				);
				animation: navme-scan-down 1.5s ease-in-out infinite;
			}
			.navme-phone-wave::after {
				content: "";
				position: absolute;
				left: 0;
				right: 0;
				bottom: 0;
				height: 1px;
				background: rgba(66, 133, 244, 0.65);
			}
			.navme-phone-glow {
				position: absolute;
				inset: -8px;
				border-radius: 16px;
				background: radial-gradient(circle, rgba(66,133,244,0.20) 0%, rgba(66,133,244,0.00) 70%);
				animation: navme-glow-pulse 1.5s ease-in-out infinite;
				pointer-events: none;
			}
			@keyframes navme-scan-down {
				0%   { transform: translateY(0); opacity: 0.20; }
				15%  { opacity: 0.85; }
				85%  { opacity: 0.85; }
				100% { transform: translateY(74px); opacity: 0.18; }
			}
			@keyframes navme-glow-pulse {
				0%, 100% { opacity: 0.45; transform: scale(0.96); }
				50%      { opacity: 0.80; transform: scale(1); }
			}
			.navme-phone-home {
				position: absolute;
				bottom: 5px;
				left: 50%;
				transform: translateX(-50%);
				width: 12px;
				height: 2px;
				border-radius: 2px;
				background: rgba(0,0,0,0.22);
			}

			/* Hide legacy radar nodes if still present */
			.navme-radar,
			.navme-radar-circle,
			.navme-radar-cross,
			.navme-radar-sweep,
			.navme-radar-center {
				display: none !important;
			}

			/* Keep reduced motion accessible */
			@media (prefers-reduced-motion: reduce) {
				.navme-phone-wave,
				.navme-phone-glow {
					animation: none !important;
				}
			}

			/* ── Text ── */
			.navme-scanner-title {
				font-size: 15px !important;
				font-weight: 700 !important;
				color: rgba(0,0,0,0.85) !important;
				letter-spacing: -0.02em;
				margin: 0 0 4px 0 !important;
				line-height: 1.3 !important;
			}
			.navme-scanner-subtitle {
				font-size: 12px !important;
				font-weight: 400 !important;
				color: rgba(0,0,0,0.40) !important;
				letter-spacing: -0.01em;
				margin: 0 !important;
				line-height: 1.3 !important;
			}

			.navme-tracker-message.navme-tracker-failed {
				pointer-events: auto !important;
			}

			.navme-scanner-retry {
				display: none;
				margin-top: 16px;
				padding: 10px 18px;
				border: none;
				border-radius: 999px;
				background: rgba(0, 0, 0, 0.88);
				color: #fff;
				font-family: inherit;
				font-size: 14px;
				font-weight: 600;
				line-height: 1.2;
				cursor: pointer;
				pointer-events: auto;
				-webkit-tap-highlight-color: transparent;
			}

			.navme-tracker-message.navme-tracker-failed .navme-scanner-retry {
				display: inline-flex;
				align-items: center;
				justify-content: center;
			}

			.navme-scanner-retry:active {
				transform: scale(0.98);
			}

			/* SpaceCheck XR journey chrome — hide during scan / re-localization */
			body.navme-surface-scanning #pj-progress-bar,
			body.navme-surface-scanning #pj-progress-bar.pj-journey-chrome--visible,
			body.navme-surface-scanning #pj-distance-bar,
			body.navme-surface-scanning #pj-distance-bar.pj-journey-chrome--visible,
			body.navme-surface-scanning .offscreen-arrow,
			body.navme-surface-scanning .arwa,
			body.navme-surface-scanning #pj-localize-overlay,
			body.navme-surface-scanning #pj-capture-overlay,
			body.navme-surface-scanning #pj-review-sheet,
			body.navme-surface-scanning #pj-custom-point-sheet,
			body.navme-surface-scanning #pj-additional-issue-prompt,
			body.navme-surface-scanning #pj-pdf-export-popup,
			body.navme-surface-scanning #pj-journey-restart-prompt,
			body.navme-surface-scanning #pj-custom-capture-overlay,
			body.navme-surface-scanning #nav-search-fab,
			body.navme-surface-scanning #spatial-app,
			body.navme-surface-scanning .fab-menu-container,
			body.navme-surface-scanning .fab-menu-backdrop,
			body.navme-surface-scanning .chatbot-fab,
			body.navme-surface-scanning .bottom-nav,
			body.pj-awaiting-world-localize #pj-progress-bar,
			body.pj-awaiting-world-localize #pj-progress-bar.pj-journey-chrome--visible,
			body.pj-awaiting-world-localize #pj-distance-bar,
			body.pj-awaiting-world-localize #pj-distance-bar.pj-journey-chrome--visible,
			body.pj-awaiting-world-localize .offscreen-arrow,
			body.pj-awaiting-world-localize .arwa,
			body.pj-awaiting-world-localize #pj-localize-overlay,
			body.pj-awaiting-world-localize #pj-capture-overlay,
			body.pj-awaiting-world-localize #pj-review-sheet,
			body.pj-awaiting-world-localize #pj-custom-point-sheet,
			body.pj-awaiting-world-localize #pj-additional-issue-prompt,
			body.pj-awaiting-world-localize #pj-pdf-export-popup,
			body.pj-awaiting-world-localize #pj-journey-restart-prompt,
			body.pj-awaiting-world-localize #pj-custom-capture-overlay,
			body.pj-awaiting-world-localize #nav-search-fab,
			body.pj-awaiting-world-localize #spatial-app,
			body.pj-awaiting-world-localize .fab-menu-container,
			body.pj-awaiting-world-localize .fab-menu-backdrop,
			body.pj-awaiting-world-localize .chatbot-fab,
			body.pj-awaiting-world-localize .bottom-nav,
			body:not(.zcomponent-localized) .offscreen-arrow,
			body:not(.zcomponent-localized) .arwa,
			body.pj-awaiting-world-localize #pj-localize-overlay {
				visibility: hidden !important;
				opacity: 0 !important;
				pointer-events: none !important;
			}

			/* Journey HUD visible during tour, except when scan / re-localize UI is active */
			body.pj-journey-active:not(.navme-surface-scanning):not(.pj-awaiting-world-localize) #pj-progress-bar,
			body.pj-journey-active:not(.navme-surface-scanning):not(.pj-awaiting-world-localize) #pj-distance-bar {
				visibility: visible !important;
				opacity: 1 !important;
				pointer-events: auto !important;
			}

			/* Nav arrows may show again once scan UI is gone (opacity still controlled in JS) */
			body.pj-journey-active:not(.navme-surface-scanning):not(.pj-awaiting-world-localize) .offscreen-arrow.offscreen-arrow--shown,
			body.pj-journey-active.zcomponent-localized:not(.navme-surface-scanning):not(.pj-awaiting-world-localize) .offscreen-arrow,
			body.pj-journey-active.zcomponent-localized:not(.navme-surface-scanning):not(.pj-awaiting-world-localize) .arwa,
			body.zcomponent-localized:not(.navme-surface-scanning):not(.pj-awaiting-world-localize) .offscreen-arrow.offscreen-arrow--shown {
				visibility: visible !important;
				opacity: 1 !important;
			}

		`;

		document.head.appendChild(style);
		this._styleEl = style;
	}

	/** Build the scanner UI: brackets + phone scan + text */
	private _ensureScannerUI(panel: HTMLElement): void {
		if (panel.querySelector(":scope > .navme-scanner-ui")) return;

		const ui = document.createElement("div");
		ui.className = "navme-scanner-ui";
		ui.setAttribute("aria-hidden", "true");

		ui.innerHTML = `
			<div class="navme-scanner-frame">
				<div class="corner tl"></div>
				<div class="corner tr"></div>
				<div class="corner bl"></div>
				<div class="corner br"></div>
				<div class="navme-phone-scan">
					<div class="navme-phone-glow"></div>
					<div class="navme-phone-shell">
						<div class="navme-phone-notch"></div>
						<div class="navme-phone-wave"></div>
						<div class="navme-phone-home"></div>
					</div>
				</div>
			</div>
			<div class="navme-scanner-title">Scanning Surroundings</div>
			<div class="navme-scanner-subtitle">Slowly scan your environment to begin navigation</div>
			<button type="button" class="navme-scanner-retry" hidden>Retry</button>
		`;

		panel.insertBefore(ui, panel.firstChild);

		const retryButton = ui.querySelector(".navme-scanner-retry") as HTMLButtonElement | null;
		retryButton?.addEventListener("click", () => {
			window.location.reload();
		});
	}

	private _startLocalizationMessageTimers(): void {
		this._clearLocalizationMessageTimers();

		this._localizationHintTimer = setTimeout(() => {
			this._updateScannerText(
				"Still scanning",
				"Please move slowly or try scanning in better lighting"
			);
		}, 20000);

		this._localizationFailedTimer = setTimeout(() => {
			this._showLocalizationFailedUi();
			if (this._pjLocalizationAwaiting) {
				this._pjLocalizationAwaiting = false;
				document.body.classList.remove("pj-awaiting-world-localize");
				window.dispatchEvent(new CustomEvent("pj-localization-failed"));
			}
		}, 40000);
	}

	private _updateScannerText(title: string, subtitle: string): void {
		this._hideLocalizationRetryButton();

		document.querySelectorAll(".navme-tracker-message").forEach((node) => {
			const panel = node as HTMLElement;
			const titleEl = panel.querySelector(".navme-scanner-title");
			const subtitleEl = panel.querySelector(".navme-scanner-subtitle");
			if (titleEl) titleEl.textContent = title;
			if (subtitleEl) subtitleEl.textContent = subtitle;
		});
	}

	private _ensureRetryButton(ui: HTMLElement): HTMLButtonElement {
		let retryButton = ui.querySelector(".navme-scanner-retry") as HTMLButtonElement | null;
		if (retryButton) return retryButton;

		retryButton = document.createElement("button");
		retryButton.type = "button";
		retryButton.className = "navme-scanner-retry";
		retryButton.textContent = "Retry";
		retryButton.hidden = true;
		retryButton.addEventListener("click", () => {
			window.location.reload();
		});
		ui.appendChild(retryButton);
		return retryButton;
	}

	private _showLocalizationFailedUi(): void {
		document.querySelectorAll(".navme-tracker-message").forEach((node) => {
			const panel = node as HTMLElement;
			const ui = panel.querySelector(".navme-scanner-ui") as HTMLElement | null;
			if (!ui) return;

			const titleEl = ui.querySelector(".navme-scanner-title");
			const subtitleEl = ui.querySelector(".navme-scanner-subtitle");
			const retryButton = this._ensureRetryButton(ui);

			if (titleEl) titleEl.textContent = "Scan didn't finish";
			if (subtitleEl) subtitleEl.textContent = "Please move to a brighter area and try again";

			retryButton.hidden = false;
			panel.classList.add("navme-tracker-failed");
		});
	}

	private _hideLocalizationRetryButton(): void {
		document.querySelectorAll(".navme-tracker-message").forEach((node) => {
			const panel = node as HTMLElement;
			panel.classList.remove("navme-tracker-failed");

			const retryButton = panel.querySelector(".navme-scanner-retry") as HTMLButtonElement | null;
			if (retryButton) retryButton.hidden = true;
		});
	}

	private _clearLocalizationMessageTimers(): void {
		if (this._localizationHintTimer) {
			clearTimeout(this._localizationHintTimer);
			this._localizationHintTimer = null;
		}
		if (this._localizationFailedTimer) {
			clearTimeout(this._localizationFailedTimer);
			this._localizationFailedTimer = null;
		}
	}

	private _getAnimationLayers(): Record<string, { clips?: Record<string, { play(): void }> }> | undefined {
		return (this.zcomponent as { animation?: { layers?: Record<string, { clips?: Record<string, { play(): void }> }> } }).animation?.layers;
	}

	private _playAnimationClip(clipNames: string[]): boolean {
		const layers = this._getAnimationLayers();
		if (!layers) return false;

		for (const layerName of Object.keys(layers)) {
			const clips = layers[layerName]?.clips;
			if (!clips) continue;

			for (let i = 0; i < clipNames.length; i++) {
				const clip = clips[clipNames[i]];
				if (!clip) continue;

				clip.play();
				return true;
			}
		}

		return false;
	}

	private _isPanelVisuallyHidden(el: HTMLElement): boolean {
		const style = window.getComputedStyle(el);
		if (style.display === "none" || style.visibility === "hidden") return true;
		if (parseFloat(style.opacity) < 0.05) return true;
		return false;
	}

	private _isMarkedTrackerPanelVisible(): boolean {
		const markers = document.querySelectorAll(".navme-tracker-message");
		for (let i = 0; i < markers.length; i++) {
			const el = markers[i] as HTMLElement;
			if (el.offsetWidth > 8 && el.offsetHeight > 8 && !this._isPanelVisuallyHidden(el)) {
				return true;
			}
		}
		return false;
	}

	private _isZapparTrackerPanelVisible(): boolean {
		const sdkPanels = document.querySelectorAll(
			".zappar-placement-ui__text, [class*='zappar'][class*='ui'], [class*='zappar'][class*='tracker']"
		);

		for (let i = 0; i < sdkPanels.length; i++) {
			const el = sdkPanels[i] as HTMLElement;
			if (el.offsetWidth >= 80 && el.offsetHeight >= 40 && !this._isPanelVisuallyHidden(el)) {
				return true;
			}
		}

		return false;
	}

	private _isScanningPanelVisible(): boolean {
		return this._isMarkedTrackerPanelVisible() || this._isZapparTrackerPanelVisible();
	}

	/** Scan card hidden from layout — used when zcomponent-localized is delayed. */
	private _isScanUiDismissed(): boolean {
		return !this._isScanningPanelVisible() && !document.body.classList.contains("navme-surface-scanning");
	}

	private _resetScannerTextToDefault(): void {
		this._updateScannerText(
			"Scanning Surroundings",
			"Slowly scan your environment to begin navigation"
		);
	}

	private _onRelocalizationScanStarted(): void {
		this._bottomNavVisibleClipPlayed = false;
		const searchApi = (window as unknown as { NavMeSearch?: { close?: () => void } }).NavMeSearch;
		if (searchApi && typeof searchApi.close === "function") {
			searchApi.close();
		}
		document.body.classList.add("pj-awaiting-world-localize");
		this._playAnimationClip(["Off0", "Off", "turnoff"]);
		window.dispatchEvent(new CustomEvent("pj-media-hidden"));
		this._resetScannerTextToDefault();
		this._startLocalizationMessageTimers();
	}

	/**
	 * Keep bottom nav hidden while the scanning panel is visible.
	 */
	private _syncSurfaceScanningBodyClass(): void {
		const scanning = this._isScanningPanelVisible();

		if (scanning && !this._wasSurfaceScanning) {
			if (this._bottomNavVisibleClipPlayed || this._isBottomNavDisplayed()) {
				this._onRelocalizationScanStarted();
			}
		}

		if (scanning) {
			document.body.classList.add("navme-surface-scanning");
		} else {
			document.body.classList.remove("navme-surface-scanning");
			if (this._wasSurfaceScanning && document.body.classList.contains("zcomponent-localized")) {
				document.body.classList.remove("pj-awaiting-world-localize");
				this._clearLocalizationMessageTimers();
			}
			this._maybeActivateBottomNavVisibleClip();
			this._maybeShowProjectMediaAfterScan();
			this._maybeAutoOpenSearchPanel();
			this._maybeCompletePjLocalization();
		}

		this._wasSurfaceScanning = scanning;
		window.dispatchEvent(new CustomEvent("pj-journey-chrome-sync"));
	}

	private _maybeCompletePjLocalization(): void {
		const journeyAwaiting = (window as unknown as { __pjJourneyAwaitingLocalize?: boolean }).__pjJourneyAwaitingLocalize;
		if (!this._pjLocalizationAwaiting && !journeyAwaiting) return;
		if (!document.body.classList.contains("zcomponent-localized") && !this._isScanUiDismissed()) return;
		if (this._isScanningPanelVisible()) return;
		if (document.body.classList.contains("navme-surface-scanning")) return;

		this._pjLocalizationAwaiting = false;
		(window as unknown as { __pjJourneyAwaitingLocalize?: boolean }).__pjJourneyAwaitingLocalize = false;
		document.body.classList.remove("pj-awaiting-world-localize");
		window.dispatchEvent(new CustomEvent("pj-localization-complete"));
	}

	/**
	 * When the world-tracking card dismisses, open the destination search panel
	 * (same as tapping the Search tab) so products/locations appear immediately.
	 */
	private _maybeAutoOpenSearchPanel(): void {
		if ((window as unknown as { __pjSuppressNavSearch?: boolean }).__pjSuppressNavSearch) return;
		if (this._searchAutoOpenDone) return;
		if (this._isScanningPanelVisible()) return;
		if (!document.body.classList.contains("zcomponent-localized")) return;
		if (document.body.classList.contains("navme-surface-scanning")) return;

		window.setTimeout(() => {
			if (this._searchAutoOpenDone) return;
			if (this._isScanningPanelVisible()) return;
			if (!document.body.classList.contains("zcomponent-localized")) return;
			if (document.body.classList.contains("navme-surface-scanning")) return;

			this._searchAutoOpenDone = true;
			window.dispatchEvent(new CustomEvent("navme-auto-open-search"));
		}, 200);
	}

	private _isBottomNavDisplayed(): boolean {
		const body = document.body;
		if (!body.classList.contains("zcomponent-localized")) return false;
		if (body.classList.contains("navme-surface-scanning")) return false;

		const nav = document.querySelector(".bottom-nav") as HTMLElement | null;
		if (!nav) return false;

		return window.getComputedStyle(nav).display !== "none";
	}

	private _maybeActivateBottomNavVisibleClip(): void {
		if (this._bottomNavVisibleClipPlayed || !this._isBottomNavDisplayed()) return;

		if (this._playAnimationClip(["Visible0", "Visible"])) {
			this._bottomNavVisibleClipPlayed = true;
			window.dispatchEvent(new CustomEvent("pj-media-visible"));
			this._maybeAutoOpenSearchPanel();
		}
	}

	/** Show dashboard media once surface scan UI is gone. */
	private _maybeShowProjectMediaAfterScan(): void {
		if (document.body.classList.contains("navme-surface-scanning")) return;
		window.dispatchEvent(new CustomEvent("pj-media-visible"));
	}

	private _decorateTrackerPanels(): void {
		document.querySelectorAll(".navme-tracker-message").forEach((node) => {
			const panel = node as HTMLElement;
			this._ensureScannerUI(panel);
			this._watchTrackerPanel(panel);
		});
	}

	private _watchTrackerPanel(panel: HTMLElement): void {
		if (!this._resizeObserver || this._watchedPanels.has(panel)) return;

		this._watchedPanels.add(panel);
		this._resizeObserver.observe(panel);
	}

	private _scheduleTrackerUiSync(): void {
		if (this._debounceTimer) return;

		this._debounceTimer = setTimeout(() => {
			this._debounceTimer = null;
			this._findAndMarkPanel();
		}, 60);
	}

	/**
	 * Quickly find the SDK tracker panel via class-name selectors.
	 * Only falls back to text-content scanning if class-based search fails.
	 */
	private _findAndMarkPanel(): boolean {
		if (this._panelFound && document.querySelector(".navme-tracker-message .navme-scanner-ui")) {
			this._syncSurfaceScanningBodyClass();
			if (this._isMarkedTrackerPanelVisible()) {
				return true;
			}
		}

		/* Method 1: Find by SDK class names directly — fast selector-based lookup */
		const sdkPanels = document.querySelectorAll(
			".zappar-placement-ui__text, [class*='zappar'][class*='ui'], [class*='zappar'][class*='tracker']"
		);

		for (let i = 0; i < sdkPanels.length; i++) {
			const el = sdkPanels[i] as HTMLElement;
			if (el.offsetWidth >= 80 && el.offsetHeight >= 40 && !el.classList.contains("navme-tracker-message")) {
				/* Walk up to find the card-like container */
				let card: HTMLElement | null = el;
				const vh = window.innerHeight;
				for (let d = 0; d < 6 && card; d++) {
					if (card.offsetWidth >= 140 && card.offsetHeight >= 56 && card.offsetHeight < vh * 0.55) {
						card.classList.add("navme-tracker-message");
						this._panelFound = true;
						this._decorateTrackerPanels();
						this._syncSurfaceScanningBodyClass();
						return true;
					}
					card = card.parentElement;
				}
			}
		}

		/* Method 2: Targeted text-content scan — only check direct children of body
		   and their immediate children to minimize DOM traversal */
		if (!this._panelFound) {
			const candidates = document.querySelectorAll(
				"div[style], div[class]"
			) as NodeListOf<HTMLElement>;

			for (let i = 0; i < candidates.length; i++) {
				const el = candidates[i];
				// Skip our own elements
				if (el.closest(".splash") || el.closest(".navme-scanner-ui") || el.closest("#watermark")) continue;

				const text = (el.textContent || "").trim().toLowerCase();
				if (!text) continue;

				if (
					text.includes("move forward and back") ||
					text.includes("find a surface") ||
					text.includes("detect surface") ||
					text.includes("move phone slowly") ||
					text.includes("point your device")
				) {
					const vh = window.innerHeight;
					let node: HTMLElement | null = el;
					for (let d = 0; d < 8 && node; d++) {
						if (node.offsetWidth >= 140 && node.offsetHeight >= 56 && node.offsetHeight < vh * 0.55) {
							node.classList.add("navme-tracker-message");
							this._panelFound = true;
							this._decorateTrackerPanels();
							this._syncSurfaceScanningBodyClass();
							return true;
						}
						node = node.parentElement;
					}
				}
			}
		}

		this._decorateTrackerPanels();
		this._syncSurfaceScanningBodyClass();
		return this._panelFound;
	}

	private _startTrackerMessageObserver(): void {
		this._findAndMarkPanel();

		if (typeof ResizeObserver !== "undefined") {
			this._resizeObserver = new ResizeObserver(() => {
				this._scheduleTrackerUiSync();
			});
		}

		this._observer = new MutationObserver(() => {
			this._scheduleTrackerUiSync();
		});

		this._observer.observe(document.body, {
			childList: true,
			subtree: true
		});
	}

	private _disconnectTrackerUiObservers(): void {
		this._observer?.disconnect();
		this._observer = null;
		this._resizeObserver?.disconnect();
		this._resizeObserver = null;
		this._watchedPanels.clear();
	}

	private _applyTextOverride(): void {
		try {
			const trackerUI = this.instance as any;
			if (trackerUI.initializingText?.value !== undefined) {
				trackerUI.initializingText.value = "Slowly scan your environment to begin navigation";
			}
		} catch {
			/* safe fallback */
		}
	}

	dispose() {
		if (this._debounceTimer) {
			clearTimeout(this._debounceTimer);
			this._debounceTimer = null;
		}
		this._clearLocalizationMessageTimers();
		this._disconnectTrackerUiObservers();
		window.removeEventListener("zcomponent-localized", this._onBottomNavDisplaySync);
		window.removeEventListener("pj-localization-start", this._onPjLocalizationStart);
		document.body.classList.remove("navme-surface-scanning");
		document.body.classList.remove("pj-awaiting-world-localize");
		this._styleEl?.remove();
		this._styleEl = null;
		return super.dispose();
	}
}

registerBehaviorRunAtDesignTime(customtrackingui);
