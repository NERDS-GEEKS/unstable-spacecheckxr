import {
  Behavior,
  ContextManager,
  registerBehaviorRunAtDesignTime,
  useOnBeforeRender,
} from "@zcomponent/core";
import { useCamera } from "@zcomponent/three";
import { NavigationRoute } from "@zcomponent/three-navigation/lib/components/NavigationRoute";
import { default as Scene } from "./Scene.zcomp";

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
    // Never show turn guidance while POI journey sheets/overlays are open.
    if (this._isPopupBlockingGuidance()) {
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

    if (this._crumbOnScreen(cam)) {
      this._applyMode("none");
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
    return `<polygon class="arwa__glyph" fill="url(#${gradId})" points="${points}"/>`;
  }

  /** Turn cue arrows: white (readable on dark / glass). */
  private _navyGradientDef(id: string): string {
    return `
      <defs>
        <linearGradient id="${id}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ffffff"/>
          <stop offset="55%" stop-color="#f1f5f9"/>
          <stop offset="100%" stop-color="#e2e8f0"/>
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
          <path class="arwa__glyph" fill="url(#arwa-nav-u)" d="M 9 30 L 9 12 L 5 12 L 14 4 L 23 12 L 19 12 L 19 30 Z"/>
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
  width: 58px;
  min-height: 58px;
  padding: 0;
}

.arwa--left  { left:  ${this.EDGE_MARGIN}px; }
.arwa--right { right: ${this.EDGE_MARGIN}px; }

.arwa--straight {
  left: 50%;
  bottom: max(28px, env(safe-area-inset-bottom, 0px));
  transform: translateX(-50%);
  width: 58px;
  min-height: 58px;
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
    0 10px 36px rgba(10, 30, 78, 0.24),
    0 0 0 1px rgba(37, 99, 235, 0.1),
    inset 0 1px 0 rgba(255, 255, 255, 0.42);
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
  width: 46px;
  height: 34px;
}

.arwa__svg--up {
  width: 46px;
  height: 34px;
}

.arwa__glyph {
  stroke: rgba(255, 255, 255, 0.2);
  stroke-width: 0.45;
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
  .arwa__svg--lr { width: 50px; height: 25px; }
  .arwa__svg--up { width: 32px; height: 40px; }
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