import {
  Behavior,
  ContextManager,
  registerBehaviorRunAtDesignTime,
  useOnBeforeRender,
} from "@zcomponent/core";
import { useCamera } from "@zcomponent/three";
import { NavigationRoute } from "@zcomponent/three-navigation/lib/components/NavigationRoute";
import { default as Scene } from "./Scene.zcomp";
import { isNavGuidanceUiSuppressed, isWorldLocalizationReady } from "./src/utils/utils";

/**
 * @zbehavior
 * @zparents three/Curve3/NavigationRoute
 * @zparents three/PointHost/NavigationRoute
 *
 * OffScreenArrowBehaviour
 * ───────────────────────
 * Shows a left / right triangular arrow on the screen edge when the
 * navigation destination (or the last visible breadcrumb) is off-screen.
 * Hides automatically once the destination re-enters the viewport.
 *
 * Works alongside distanceroute.ts — attach both to the same NavigationRoute.
 *
 * Global state it reads (set by DestinationSearchUI / DynamicPoisBehaviour):
 *   window.globalX / globalY / globalZ  — world-space position of the target POI
 *   window.navigationActive (boolean)   — true while a route is active
 */
export class OffScreenArrowBehaviour extends Behavior<NavigationRoute> {

  // ─────────────────────────────────────────────────
  // Config
  // ─────────────────────────────────────────────────

  /** How far from the screen centre-edge the arrow sits (px from edge) */
  private readonly EDGE_MARGIN = 16;

  /** NDC margin: route crumb counts as on-screen inside this box (±0.72 ≈ central ~72% of view). */
  private readonly CRUMB_ON_SCREEN_NDC = 0.72;

  /**
   * Dot-product threshold below which we consider the target "in front".
   * cos(60°) ≈ 0.5  →  arrows appear once target is >60° off-axis.
   * Reduce to 0.2 to make arrows appear sooner.
   */
  private readonly FOV_THRESHOLD = 0.15;

  /**
   * If the last breadcrumb of the route is visible on screen we hide the
   * arrows.  We check the route curve's last point instead of a DOM element,
   * but you can flip this to `false` to always show when off-axis.
   */
  private readonly HIDE_WHEN_LAST_CRUMB_VISIBLE = true;

  // ─────────────────────────────────────────────────
  // Private state
  // ─────────────────────────────────────────────────

  private leftArrow!: HTMLDivElement;
  private rightArrow!: HTMLDivElement;
  private _stylesInjected = false;
  private _rafId = 0;

  constructor(
    contextManager: ContextManager,
    instance: NavigationRoute,
    protected constructorProps: {}
  ) {
    super(contextManager, instance);

    this.injectStyles();
    this.createArrows();
    this.setupUpdateLoop();

    // Also react to route changes so we can immediately re-evaluate
    this.register(this.instance.onRouteChange, () => {
      this.evaluateVisibility();
    });

    const onScanSync = () => this.evaluateVisibility();
    window.addEventListener("pj-journey-chrome-sync", onScanSync);
    window.addEventListener("global-coords-changed", onScanSync);
    window.addEventListener("pj-journey-started", onScanSync);
    window.addEventListener("camera-position-updated", onScanSync);

    const rafLoop = () => {
      this.evaluateVisibility();
      this._rafId = requestAnimationFrame(rafLoop);
    };
    this._rafId = requestAnimationFrame(rafLoop);

    console.log("[OffScreenArrow] Behaviour attached to NavigationRoute");
  }

  // ─────────────────────────────────────────────────
  // Update Loop
  // ─────────────────────────────────────────────────

  private setupUpdateLoop(): void {
    const onBeforeRender = useOnBeforeRender(this.contextManager);
    this.register(onBeforeRender, () => {
      this.evaluateVisibility();
    });
  }

  private _hasActiveNavigationTarget(): boolean {
    const tx = (window as any).globalX;
    const ty = (window as any).globalY;
    const tz = (window as any).globalZ;
    if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz)) return false;
    return Math.abs(tx) > 0.001 || Math.abs(ty) > 0.001 || Math.abs(tz) > 0.001;
  }

  private _isNavigationActive(): boolean {
    if ((window as any).navigationActive === true) return true;
    return document.body.classList.contains("pj-journey-active") && this._hasActiveNavigationTarget();
  }

  private getCameraWorldPosition(camera: any): { x: number; y: number; z: number } {
    const cached = (window as any).cameraWorldPos as { x?: number; y?: number; z?: number } | undefined;
    if (cached && Number.isFinite(cached.x) && Number.isFinite(cached.y) && Number.isFinite(cached.z)) {
      return { x: cached.x!, y: cached.y!, z: cached.z! };
    }
    if (typeof camera.getWorldPosition === "function") {
      const out = { x: 0, y: 0, z: 0 };
      camera.getWorldPosition(out);
      return out;
    }
    return { x: camera.position.x, y: camera.position.y, z: camera.position.z };
  }

  private getGuidanceLayer(): HTMLElement {
    let layer = document.getElementById("nav-guidance-layer");
    if (!layer) {
      layer = document.createElement("div");
      layer.id = "nav-guidance-layer";
      layer.style.cssText =
        "position:fixed;inset:0;z-index:2147483000;pointer-events:none;overflow:visible;";
      document.body.appendChild(layer);
    }
    return layer;
  }

  // ─────────────────────────────────────────────────
  // Core Logic
  // ─────────────────────────────────────────────────

  private evaluateVisibility(): void {
    if (this.isOverlayBlockingArrows()) {
      this.hideAll();
      return;
    }

    const tx = (window as any).globalX;
    const ty = (window as any).globalY;
    const tz = (window as any).globalZ;
    const inJourney = document.body.classList.contains("pj-journey-active");

    if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz)) {
      this.hideAll();
      return;
    }

    if (!this._isNavigationActive()) {
      this.hideAll();
      return;
    }

    // POI walk: arrows allowed once journey is active (don't wait on scan flags).
    if (!inJourney && (isNavGuidanceUiSuppressed() || !isWorldLocalizationReady())) {
      this.hideAll();
      return;
    }

    const camera =
      useCamera(this.contextManager)?.value ?? (window as any).__sceneCamera;
    if (!camera) {
      this.hideAll();
      return;
    }

    // ── 1. Get camera world direction and position ──
    const camPos = this.getCameraWorldPosition(camera);

    // Camera's forward vector in world space (negative Z in Three.js)
    const forward = {
      x: -camera.matrixWorld.elements[8],
      y: -camera.matrixWorld.elements[9],
      z: -camera.matrixWorld.elements[10],
    };

    // Camera's right vector
    const right = {
      x: camera.matrixWorld.elements[0],
      y: camera.matrixWorld.elements[1],
      z: camera.matrixWorld.elements[2],
    };

    // ── 2. Vector from camera to target ──
    const toTarget = {
      x: tx - camPos.x,
      y: ty - camPos.y,
      z: tz - camPos.z,
    };

    const distSq = toTarget.x ** 2 + toTarget.y ** 2 + toTarget.z ** 2;
    if (distSq < 0.0001) {
      this.hideAll();
      return;
    }

    const dist = Math.sqrt(distSq);
    const toTargetNorm = {
      x: toTarget.x / dist,
      y: toTarget.y / dist,
      z: toTarget.z / dist,
    };

    // ── 3. Dot products ──
    const dotForward =
      toTargetNorm.x * forward.x +
      toTargetNorm.y * forward.y +
      toTargetNorm.z * forward.z;

    const dotRight =
      toTargetNorm.x * right.x +
      toTargetNorm.y * right.y +
      toTargetNorm.z * right.z;

    // Hide edge arrows whenever any route breadcrumb is visible on screen.
    if (this.HIDE_WHEN_LAST_CRUMB_VISIBLE && this.isRouteBreadcrumbVisibleOnScreen(camera)) {
      this.hideAll();
      return;
    }

    if (dotForward >= this.FOV_THRESHOLD && Math.abs(dotRight) < 0.4) {
      this.hideAll();
      return;
    }

    if (dotRight > 0) {
      this.showRight();
      this.hideLeft();
    } else {
      this.showLeft();
      this.hideRight();
    }
  }

  private isOverlayBlockingArrows(): boolean {
    // Some journey sheets are removed from DOM when closed; while open they exist
    // regardless of transition class timing. Check by id first for reliability.
    const alwaysBlockByPresence = [
      "#pj-custom-point-sheet",
      "#pj-review-sheet",
      "#pj-capture-overlay",
      "#pj-custom-capture-overlay",
    ];

    if (alwaysBlockByPresence.some((selector) => document.querySelector(selector) !== null)) {
      return true;
    }

    // Keep class-based checks for overlays that may persist in DOM between states.
    const visibleClassBlockers = [
      "#pj-start-overlay.pj-visible",
      "#pj-additional-issue-prompt",
      "#pj-pdf-export-popup",
      "#pj-journey-restart-prompt",
    ];

    return visibleClassBlockers.some((selector) => document.querySelector(selector) !== null);
  }

  /** Curve points are local to NavigationRoute — transform before projecting. */
  private curvePointToWorld(local: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const el = (this.instance as { element?: { matrixWorld?: { elements: number[] } } }).element;
    const e = el?.matrixWorld?.elements;
    if (!e) return { x: local.x, y: local.y, z: local.z };

    return {
      x: e[0] * local.x + e[4] * local.y + e[8] * local.z + e[12],
      y: e[1] * local.x + e[5] * local.y + e[9] * local.z + e[13],
      z: e[2] * local.x + e[6] * local.y + e[10] * local.z + e[14],
    };
  }

  private isPointVisibleOnScreen(
    camera: any,
    x: number,
    y: number,
    z: number,
    ndcMargin: number
  ): boolean {
    try {
      const vm = camera.matrixWorldInverse.elements;
      const pm = camera.projectionMatrix.elements;

      const vx = vm[0] * x + vm[4] * y + vm[8] * z + vm[12];
      const vy = vm[1] * x + vm[5] * y + vm[9] * z + vm[13];
      const vz = vm[2] * x + vm[6] * y + vm[10] * z + vm[14];
      const vw = vm[3] * x + vm[7] * y + vm[11] * z + vm[15];

      const cx = pm[0] * vx + pm[4] * vy + pm[8] * vz + pm[12] * vw;
      const cy = pm[1] * vx + pm[5] * vy + pm[9] * vz + pm[13] * vw;
      const cw = pm[3] * vx + pm[7] * vy + pm[11] * vz + pm[15] * vw;

      if (Math.abs(cw) < 0.0001 || cw <= 0) return false;

      const ndcX = cx / cw;
      const ndcY = cy / cw;
      return Math.abs(ndcX) < ndcMargin && Math.abs(ndcY) < ndcMargin;
    } catch {
      return false;
    }
  }

  /**
   * True when any sampled breadcrumb along the active route projects on-screen.
   */
  private isRouteBreadcrumbVisibleOnScreen(camera: any): boolean {
    try {
      const curve = this.instance.curve;
      if (!curve) return false;

      const points = curve.getPoints(24);
      if (!points?.length) return false;

      const step = Math.max(1, Math.floor(points.length / 8));
      for (let i = 0; i < points.length; i += step) {
        const world = this.curvePointToWorld(points[i]);
        if (this.isPointVisibleOnScreen(camera, world.x, world.y, world.z, this.CRUMB_ON_SCREEN_NDC)) {
          return true;
        }
      }

      const lastWorld = this.curvePointToWorld(points[points.length - 1]);
      return this.isPointVisibleOnScreen(
        camera,
        lastWorld.x,
        lastWorld.y,
        lastWorld.z,
        this.CRUMB_ON_SCREEN_NDC
      );
    } catch {
      return false;
    }
  }

  // ─────────────────────────────────────────────────
  // Arrow visibility helpers
  // ─────────────────────────────────────────────────

  private showLeft(): void {
    this.leftArrow.classList.add("offscreen-arrow--shown");
    this.leftArrow.classList.remove("offscreen-arrow--hidden");
    this.leftArrow.style.setProperty("opacity", "1", "important");
    this.leftArrow.style.setProperty("visibility", "visible", "important");
    this.leftArrow.style.setProperty("display", "block", "important");
    this.leftArrow.style.pointerEvents = "none";
  }

  private hideLeft(): void {
    this.leftArrow.classList.remove("offscreen-arrow--shown");
    this.leftArrow.classList.add("offscreen-arrow--hidden");
    this.leftArrow.style.setProperty("opacity", "0", "important");
    this.leftArrow.style.setProperty("visibility", "hidden", "important");
  }

  private showRight(): void {
    this.rightArrow.classList.add("offscreen-arrow--shown");
    this.rightArrow.classList.remove("offscreen-arrow--hidden");
    this.rightArrow.style.setProperty("opacity", "1", "important");
    this.rightArrow.style.setProperty("visibility", "visible", "important");
    this.rightArrow.style.setProperty("display", "block", "important");
    this.rightArrow.style.pointerEvents = "none";
  }

  private hideRight(): void {
    this.rightArrow.classList.remove("offscreen-arrow--shown");
    this.rightArrow.classList.add("offscreen-arrow--hidden");
    this.rightArrow.style.setProperty("opacity", "0", "important");
    this.rightArrow.style.setProperty("visibility", "hidden", "important");
  }

  private hideAll(): void {
    this.hideLeft();
    this.hideRight();
  }

  // ─────────────────────────────────────────────────
  // DOM creation
  // ─────────────────────────────────────────────────

  private createArrows(): void {
    this.leftArrow = this.buildArrow("left");
    this.rightArrow = this.buildArrow("right");
    document.body.appendChild(this.leftArrow);
    document.body.appendChild(this.rightArrow);
    this.hideAll();
  }

  private buildArrow(side: "left" | "right"): HTMLDivElement {
    const wrapper = document.createElement("div");
    wrapper.className = `offscreen-arrow offscreen-arrow--${side} offscreen-arrow--hidden`;
    wrapper.setAttribute("data-navme-arrow", side);

    // SVG triangle pointing in the correct direction
    const pointRight = side === "right";
    // Triangle polygon points: pointing right → tip at right, base at left
    const points = pointRight
      ? "60,30 10,5 10,55"   // tip right
      : "10,30 60,5 60,55";  // tip left

    wrapper.innerHTML = `
      <svg class="offscreen-arrow__svg" viewBox="0 0 70 60" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="navme-arrow-gradient-${side}" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="#ffffff" stop-opacity="1"/>
          </linearGradient>
          <filter id="navme-arrow-glow-${side}" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" result="blur"/>
            <feMerge>
              <feMergeNode in="blur"/>
              <feMergeNode in="SourceGraphic"/>
            </feMerge>
          </filter>
        </defs>
        <polygon
          points="${points}"
          class="offscreen-arrow__triangle offscreen-arrow__triangle--outline"
          fill="none"
        />
        <polygon
          points="${points}"
          class="offscreen-arrow__triangle offscreen-arrow__triangle--fill"
          filter="url(#navme-arrow-glow-${side})"
        />
      </svg>
    `;

    return wrapper;
  }

  // ─────────────────────────────────────────────────
  // Styles
  // ─────────────────────────────────────────────────

  private injectStyles(): void {
    if (this._stylesInjected || document.getElementById("offscreen-arrow-styles")) return;
    this._stylesInjected = true;

    const style = document.createElement("style");
    style.id = "offscreen-arrow-styles";
    style.textContent = `
      /* ── Off-screen Navigation Arrow ── */
      .offscreen-arrow {
        position: fixed;
        top: 50%;
        transform: translateY(-50%);
        z-index: 2147483001;
        transition: opacity 0.25s ease;
        pointer-events: none;
        user-select: none;
        -webkit-user-select: none;
      }

      .offscreen-arrow--left {
        left: ${this.EDGE_MARGIN}px;
      }

      .offscreen-arrow--right {
        right: ${this.EDGE_MARGIN}px;
      }

      .offscreen-arrow__svg {
        width: 40px;
        height: 34px;
        display: block;
      }

      .offscreen-arrow__triangle {
        stroke-linejoin: round;
      }

      .offscreen-arrow__triangle--outline {
        stroke: rgba(255, 255, 255, 0.98);
        stroke-width: 3.5;
        filter:
          drop-shadow(0 0 2px rgba(255, 255, 255, 0.5))
          drop-shadow(0 0 8px rgba(0, 0, 0, 0.55));
      }

      .offscreen-arrow__triangle--fill {
        fill: url(#navme-arrow-gradient-left);
        stroke: rgba(255, 255, 255, 0.4);
        stroke-width: 1.75;
        stroke-linejoin: round;
      }

      .offscreen-arrow--right .offscreen-arrow__triangle--fill {
        fill: url(#navme-arrow-gradient-right);
      }

      /* Left arrow bounces left, right arrow bounces right */
      .offscreen-arrow--left .offscreen-arrow__svg {
        animation: navme-bounce-left 1.4s ease-in-out infinite;
      }

      .offscreen-arrow--right .offscreen-arrow__svg {
        animation: navme-bounce-right 1.4s ease-in-out infinite;
      }

      @keyframes navme-bounce-left {
        0%, 100% { transform: translateX(0) scale(1); }
        50%       { transform: translateX(-4px) scale(0.92); }
      }

      @keyframes navme-bounce-right {
        0%, 100% { transform: translateX(0) scale(1); }
        50%       { transform: translateX(4px) scale(0.92); }
      }

      .offscreen-arrow.offscreen-arrow--hidden {
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }

      body.zcomponent-localized:not(.navme-surface-scanning):not(.pj-awaiting-world-localize)
        .offscreen-arrow.offscreen-arrow--shown {
        opacity: 1 !important;
        visibility: visible !important;
        pointer-events: none !important;
      }
    `;

    document.head.appendChild(style);
  }

  // ─────────────────────────────────────────────────
  // Cleanup
  // ─────────────────────────────────────────────────

  dispose() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this.leftArrow?.remove();
    this.rightArrow?.remove();
    const styleEl = document.getElementById("offscreen-arrow-styles");
    styleEl?.remove();
    return super.dispose();
  }
}

/**
 * @zbehavior
 * @zparents three/Curve3/NavigationRoute
 * @zparents three/PointHost/NavigationRoute
 *
 * ArrowA — Glass turn guidance (NavMe style)
 * ─────────────────────────────────────────────────────────────────
 * • Frosted pill; straight bold arrows (navy) + label inside
 * • Horizontal L/R chevrons, vertical shaft + chevron for “Go straight”
 */
export class ArrowA extends Behavior<NavigationRoute> {

  // ── Config ────────────────────────────────────────────────────────────────
  private readonly EDGE_MARGIN   = 4;
  private readonly FOV_THRESHOLD = 0.50;
  /** Wider lateral band than turn → reduces flicker at the straight/turn boundary */
  private readonly STRAIGHT_LATERAL_MAX = 0.42;

  // ── State ─────────────────────────────────────────────────────────────────
  private _left!:  HTMLDivElement;
  private _right!: HTMLDivElement;
  private _center!: HTMLDivElement;
  private _live!: HTMLDivElement;
  private _poiActive = false;
  private _stylesOk  = false;
  private _lastMode: "none" | "left" | "right" | "straight" = "none";

  // ─────────────────────────────────────────────────────────────────────────
  constructor(
    contextManager: ContextManager,
    instance: NavigationRoute,
    protected constructorProps: {}
  ) {
    super(contextManager, instance);

    this._injectStyles();
    this._buildArrows();
    this._watchPoiSelection();

    this.register(this.instance.onRouteChange, () => this._tick());

    const raf = useOnBeforeRender(this.contextManager);
    this.register(raf, () => this._tick());

    window.addEventListener("pj-journey-chrome-sync", () => this._tick());
    window.addEventListener("global-coords-changed", () => this._tick());

    console.log("[ArrowA] Attached — turn guidance HUD ready");
  }

  // ─────────────────────────────────────────────────────────────────────────
  // POI Selection
  // ─────────────────────────────────────────────────────────────────────────

  private _watchPoiSelection(): void {
    const check = () => {
      const x  = (window as any).globalX  as number;
      const y  = (window as any).globalY  as number;
      const z  = (window as any).globalZ  as number;
      const id = (window as any).globalShopId as string;

      const valid =
        Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) &&
        (Math.abs(x) > 0.001 || Math.abs(y) > 0.001 || Math.abs(z) > 0.001) &&
        typeof id === "string" && id.trim().length > 0;

      if (valid) {
        if (!this._poiActive) {
          this._poiActive = true;
          console.log("[ArrowA] POI selected — arrows armed");
        }
      } else {
        if (this._poiActive) {
          this._poiActive = false;
          this._applyMode("none");
          console.log("[ArrowA] POI cleared — guidance hidden");
        }
      }
    };

    window.addEventListener("global-coords-changed",   check);
    window.addEventListener("shop-navigation-changed", check);
    check();
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Core Tick
  // ─────────────────────────────────────────────────────────────────────────

  private _tick(): void {
    if (this._isPopupBlockingGuidance() || isNavGuidanceUiSuppressed() || !isWorldLocalizationReady()) {
      this._applyMode("none");
      return;
    }

    if (!this._poiActive) {
      this._applyMode("none");
      return;
    }

    const tx = (window as any).globalX as number;
    const ty = (window as any).globalY as number;
    const tz = (window as any).globalZ as number;

    if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz)) {
      this._applyMode("none");
      return;
    }

    const cam = useCamera(this.contextManager)?.value;
    if (!cam) {
      this._applyMode("none");
      return;
    }

    const me   = cam.matrixWorld.elements;
    const fwdX = -me[8], fwdY = -me[9], fwdZ = -me[10];
    const rtX  =  me[0], rtY  =  me[1], rtZ  =  me[2];

    const dx = tx - cam.position.x;
    const dy = ty - cam.position.y;
    const dz = tz - cam.position.z;
    const d  = Math.sqrt(dx*dx + dy*dy + dz*dz);
    if (d < 0.001) {
      this._applyMode("none");
      return;
    }

    const nx = dx/d, ny = dy/d, nz = dz/d;
    const dotFwd   = nx*fwdX + ny*fwdY + nz*fwdZ;
    const dotRight = nx*rtX  + ny*rtY  + nz*rtZ;

    const crumbVisible = this._crumbOnScreen(cam);

    // Handoff logic with OffScreenArrowBehaviour:
    // - If the last breadcrumb is visible, OffScreenArrowBehaviour is suppressed.
    // - In that case, we only show guidance when the target is effectively "behind your head"
    //   (you're facing away from the destination), so you get a turn cue to re-orient.
    if (crumbVisible) {
      if (dotFwd < this.FOV_THRESHOLD) {
        this._applyMode(dotRight >= 0 ? "right" : "left");
      } else {
        this._applyMode("none");
      }
      return;
    }

    const absLat = Math.abs(dotRight);
    if (dotFwd >= this.FOV_THRESHOLD && absLat < this.STRAIGHT_LATERAL_MAX) {
      this._applyMode("straight");
      return;
    }

    if (dotRight >= 0) {
      this._applyMode("right");
    } else {
      this._applyMode("left");
    }
  }

  private _isPopupBlockingGuidance(): boolean {
    const blockers = [
      "#pj-custom-point-sheet",
      "#pj-review-sheet",
      "#pj-capture-overlay",
      "#pj-custom-capture-overlay",
      "#pj-start-overlay.pj-visible",
      "#pj-additional-issue-prompt",
      "#pj-pdf-export-popup",
      "#pj-journey-restart-prompt",
    ];

    return blockers.some((selector) => document.querySelector(selector) !== null);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Frustum check
  // ─────────────────────────────────────────────────────────────────────────

  private _crumbOnScreen(cam: any): boolean {
    try {
      const pts = this.instance.curve?.getPoints(20);
      if (!pts?.length) return false;
      const p  = pts[pts.length - 1];
      const vm = cam.matrixWorldInverse.elements;
      const pm = cam.projectionMatrix.elements;

      const vx = vm[0]*p.x+vm[4]*p.y+vm[8]*p.z+vm[12];
      const vy = vm[1]*p.x+vm[5]*p.y+vm[9]*p.z+vm[13];
      const vz = vm[2]*p.x+vm[6]*p.y+vm[10]*p.z+vm[14];
      const vw = vm[3]*p.x+vm[7]*p.y+vm[11]*p.z+vm[15];

      const cx = pm[0]*vx+pm[4]*vy+pm[8]*vz+pm[12]*vw;
      const cy = pm[1]*vx+pm[5]*vy+pm[9]*vz+pm[13]*vw;
      const cw = pm[3]*vx+pm[7]*vy+pm[11]*vz+pm[15]*vw;

      if (Math.abs(cw) < 0.0001) return false;
      return Math.abs(cx/cw) < 0.80 && Math.abs(cy/cw) < 0.80 && cw > 0;
    } catch { return false; }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Show / Hide — opacity ONLY, pill never moves position
  // ─────────────────────────────────────────────────────────────────────────

  private _show(el: HTMLDivElement): void {
    el.classList.add("arwa-visible");
    el.classList.remove("arwa-hidden");
  }

  private _hide(el: HTMLDivElement): void {
    el.classList.remove("arwa-visible");
    el.classList.add("arwa-hidden");
  }

  private _hideAll(): void {
    this._hide(this._left);
    this._hide(this._right);
    this._hide(this._center);
  }

  /** Single visible mode; re-shows automatically when geometry demands it (e.g. walking back). */
  private _applyMode(mode: "none" | "left" | "right" | "straight"): void {
    if (mode === "none") {
      this._hideAll();
      this._announceMode("none");
      return;
    }

    this._hideAll();
    if (mode === "left") {
      this._show(this._left);
    } else if (mode === "right") {
      this._show(this._right);
    } else {
      this._show(this._center);
    }
    this._announceMode(mode);
  }

  private _announceMode(mode: "none" | "left" | "right" | "straight"): void {
    if (mode === this._lastMode) return;
    this._lastMode = mode;
    const text =
      mode === "left" ? "Turn left" :
      mode === "right" ? "Turn right" :
      mode === "straight" ? "Go straight" : "";
    if (this._live) {
      this._live.textContent = text;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // DOM
  // ─────────────────────────────────────────────────────────────────────────

  private _buildArrows(): void {
    this._live = document.createElement("div");
    this._live.className = "arwa-live";
    this._live.setAttribute("aria-live", "polite");
    this._live.setAttribute("aria-atomic", "true");

    this._left   = this._makeSideCue("left");
    this._right  = this._makeSideCue("right");
    this._center = this._makeStraightCue();

    document.body.appendChild(this._live);
    document.body.appendChild(this._left);
    document.body.appendChild(this._right);
    document.body.appendChild(this._center);
    this._hideAll();
  }

  /** Triangular pointer arrow (left/right), matching clean nav marker style. */
  private _triangularArrow(side: "left" | "right", gradId: string): string {
    const points =
      side === "right"
        ? "56,24 12,6 20,24 12,42"
        : "8,24 52,6 44,24 52,42";
    return `
      <g class="arwa__glyphLayer">
        <polygon class="arwa__glyph arwa__glyph--outline" fill="none" points="${points}"/>
        <polygon class="arwa__glyph arwa__glyph--fill" fill="url(#${gradId})" points="${points}"/>
      </g>`;
  }

  /** Turn cue arrows: pure white (readable on dark / glass). */
  private _navyGradientDef(id: string): string {
    return `
      <defs>
        <linearGradient id="${id}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
          <stop offset="100%" stop-color="#ffffff" stop-opacity="1"/>
        </linearGradient>
      </defs>`;
  }

  private _makeSideCue(side: "left" | "right"): HTMLDivElement {
    const el = document.createElement("div");
    el.className = `arwa arwa--side arwa--${side} arwa-hidden`;
    el.setAttribute("aria-hidden", "true");
    el.setAttribute("data-arwa", side);

    const gid = side === "right" ? "arwa-nav-r" : "arwa-nav-l";

    el.innerHTML = `
      <div class="arwa__glass">
        <div class="arwa__sheen"></div>
        <div class="arwa__rim"></div>
        <div class="arwa__grid" aria-hidden="true"></div>
      </div>
      <div class="arwa__body arwa__body--stack">
        <svg class="arwa__svg arwa__svg--lr" viewBox="0 0 64 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          ${this._navyGradientDef(gid)}
          ${this._triangularArrow(side, gid)}
        </svg>
      </div>
    `;
    return el;
  }

  private _makeStraightCue(): HTMLDivElement {
    const el = document.createElement("div");
    el.className = "arwa arwa--straight arwa-hidden";
    el.setAttribute("aria-hidden", "true");
    el.setAttribute("data-arwa", "straight");

    el.innerHTML = `
      <div class="arwa__glass arwa__glass--h">
        <div class="arwa__sheen"></div>
        <div class="arwa__rim"></div>
        <div class="arwa__grid" aria-hidden="true"></div>
      </div>
      <div class="arwa__body arwa__body--stack">
        <svg class="arwa__svg arwa__svg--up" viewBox="0 0 28 36" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          ${this._navyGradientDef("arwa-nav-u")}
          <path class="arwa__glyph arwa__glyph--outline" fill="none" d="M 9 30 L 9 12 L 5 12 L 14 4 L 23 12 L 19 12 L 19 30 Z"/>
          <path class="arwa__glyph arwa__glyph--fill" fill="url(#arwa-nav-u)" d="M 9 30 L 9 12 L 5 12 L 14 4 L 23 12 L 19 12 L 19 30 Z"/>
        </svg>
      </div>
    `;
    return el;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Styles
  // ─────────────────────────────────────────────────────────────────────────

  private _injectStyles(): void {
    if (this._stylesOk || document.getElementById("arwa-styles")) return;
    this._stylesOk = true;

    const s = document.createElement("style");
    s.id = "arwa-styles";
    s.textContent = `

/* ═══════════════════════════════════════════════════════════
   ArrowA · Glass panel + straight navy arrows (NavMe)
   ═══════════════════════════════════════════════════════════ */

.arwa-live {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.arwa {
  position: fixed;
  z-index: 999999;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
  display: flex;
  align-items: center;
  justify-content: center;
}

.arwa--side {
  top: 50%;
  transform: translateY(-50%);
  width: 62px;
  min-height: 62px;
  padding: 0;
}

.arwa--left  { left:  ${this.EDGE_MARGIN}px; }
.arwa--right { right: ${this.EDGE_MARGIN}px; }

.arwa--straight {
  left: 50%;
  bottom: max(28px, env(safe-area-inset-bottom, 0px));
  transform: translateX(-50%);
  width: 62px;
  min-height: 62px;
  padding: 0;
}

.arwa-hidden {
  opacity: 0;
  visibility: hidden;
  transition: opacity 0.5s cubic-bezier(0.4, 0, 0.2, 1), visibility 0.5s step-end;
}

.arwa-visible {
  opacity: 1;
  visibility: visible;
  transition: opacity 0.32s cubic-bezier(0.4, 0, 0.2, 1), visibility 0s step-start;
}

.arwa__glass {
  position: absolute;
  inset: 0;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.13);
  backdrop-filter: blur(28px) saturate(145%);
  -webkit-backdrop-filter: blur(28px) saturate(145%);
  border: 1px solid rgba(255, 255, 255, 0.34);
  box-shadow:
    0 10px 36px rgba(0, 0, 0, 0.42),
    0 0 0 1px rgba(255, 255, 255, 0.06),
    inset 0 1px 0 rgba(255, 255, 255, 0.16);
  overflow: hidden;
}

/* No panel/box behind arrows */
.arwa--side .arwa__glass {
  display: none;
}

/* Keep straight cue visually identical to left/right arrows. */
.arwa--straight .arwa__glass {
  display: none;
}

.arwa__sheen {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 44%;
  border-radius: 16px 16px 50% 50%;
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.24) 0%,
    rgba(255, 255, 255, 0) 100%
  );
  pointer-events: none;
}

.arwa__rim {
  position: absolute;
  inset: 1px;
  border-radius: 15px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  pointer-events: none;
}

.arwa__grid {
  position: absolute;
  inset: 0;
  opacity: 0.055;
  background-image:
    linear-gradient(rgba(255,255,255,0.55) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255,255,255,0.45) 1px, transparent 1px);
  background-size: 10px 10px;
  pointer-events: none;
}

.arwa__body {
  position: relative;
  z-index: 2;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  padding: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0;
}

/* Navy arrow: straight geometry only; subtle depth inside glass */
.arwa__svg {
  display: block;
  overflow: visible;
  flex-shrink: 0;
  animation: arwa-icon-pulse 2.5s ease-in-out infinite;
  filter: drop-shadow(0 2px 4px rgba(15, 23, 42, 0.22));
}

.arwa__svg--lr {
  width: 50px;
  height: 38px;
}

.arwa__svg--up {
  width: 50px;
  height: 38px;
}

.arwa__glyph {
  stroke-linejoin: round;
}

.arwa__glyph--outline {
  stroke: rgba(255, 255, 255, 0.98);
  stroke-width: 3;
  filter:
    drop-shadow(0 0 2px rgba(255, 255, 255, 0.6))
    drop-shadow(0 0 8px rgba(0, 0, 0, 0.5))
    drop-shadow(0 0 14px rgba(0, 0, 0, 0.4));
}

.arwa__glyph--fill {
  stroke: rgba(255, 255, 255, 0.4);
  stroke-width: 0.35;
  stroke-linejoin: miter;
  paint-order: stroke fill;
}

.arwa__label {
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: rgba(255, 255, 255, 0.94);
  text-align: center;
  line-height: 1.25;
  max-width: 70px;
  text-shadow: 0 1px 2px rgba(10, 30, 78, 0.35);
}

.arwa--straight .arwa__label {
  max-width: 88px;
  letter-spacing: 0.05em;
}

@keyframes arwa-icon-pulse {
  0%, 100% { opacity: 0.88; transform: scale(0.99); }
  50%      { opacity: 1;    transform: scale(1.03); }
}

@media (max-height: 520px) {
  .arwa--side {
    min-height: 94px;
    width: 70px;
  }
  .arwa__svg--lr { width: 54px; height: 29px; }
  .arwa__svg--up { width: 36px; height: 44px; }
  .arwa__label { font-size: 9px; }
  .arwa--straight { bottom: max(18px, env(safe-area-inset-bottom, 0px)); }
}

@media (prefers-reduced-motion: reduce) {
  .arwa__svg { animation: none; }
  .arwa-hidden, .arwa-visible { transition-duration: 0.14s; }
}

    `;

    document.head.appendChild(s);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Cleanup
  // ─────────────────────────────────────────────────────────────────────────

  dispose() {
    this._left?.remove();
    this._right?.remove();
    this._center?.remove();
    this._live?.remove();
    document.getElementById("arwa-styles")?.remove();
    return super.dispose();
  }
}

registerBehaviorRunAtDesignTime(ArrowA);
registerBehaviorRunAtDesignTime(OffScreenArrowBehaviour);
