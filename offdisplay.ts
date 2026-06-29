import {
  Behavior,
  ContextManager,
  registerBehaviorRunAtDesignTime,
  useOnBeforeRender
} from "@zcomponent/core";
import { Div } from "@zcomponent/html/lib/div";
import { useCamera } from "@zcomponent/three";
import Scene from "./Scene.zcomp";
import { supabase } from "./src/data/supabaseClient";
import {
  Mesh,
  MeshStandardMaterial,
  Vector3,
  Object3D,
  Group,
  SphereGeometry,
  CylinderGeometry,
  Color,
  PointLight,
  Raycaster,
  Vector2
} from "three";

// ─────────────────────────────────────────────────────────────────────────────
// INTERFACES
// ─────────────────────────────────────────────────────────────────────────────

interface NavPopup {
  id: number;
  name: string;
  pos_x: number;
  pos_y: number;
  pos_z: number;
  trigger_radius: number;
  bullet_1: string | null;
  bullet_2: string | null;
  bullet_3: string | null;
  bullet_4: string | null;
}

interface PopupEntry {
  group: Group;
  orb: Mesh;           // top glowing ball — used for raycasting
  glow: Mesh;          // slightly larger invisible sphere — bigger tap target
  baseY: number;       // original Y so bob animation is relative
  birthTime: number;
}

interface ConstructionProps {}

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTS
// ─────────────────────────────────────────────────────────────────────────────

const TRIGGER_DISTANCE     = 15;
const DISMISS_DISTANCE     = 16;

// Pin geometry
const ORB_RADIUS           = 0.050;
const STEM_RADIUS_TOP      = 0.010;
const STEM_RADIUS_BOT      = 0.005;
const STEM_HEIGHT          = 0.10;

const CHECK_EVERY_N_FRAMES = 10;

let _primaryInstance: offdisplay | null = null;

// ─────────────────────────────────────────────────────────────────────────────
// BEHAVIOUR
// ─────────────────────────────────────────────────────────────────────────────

/**
 * AR location pin (glowing ball + tapered stem) at each ar_nav_popups position.
 * Tap pin → full-screen HTML bottom-sheet overlay.
 * Tap × → dismiss, AR scene stays localised.
 *
 * @zbehavior
 * @zparents html/element/div
 */
export class offdisplay extends Behavior<Div> {

  protected zcomponent = this.getZComponentInstance(Scene);
  public instance: Div;
  private _isPrimary = false;

  private popups: NavPopup[] = [];
  private _frameCounter = 0;
  private _camWorldPos = new Vector3();
  private _entries: Map<number, PopupEntry> = new Map();
  private _meshRootReady = false;
  private _raycaster = new Raycaster();
  private _pointer = new Vector2();

  private _touchHandler: ((e: TouchEvent) => void) | null = null;
  private _mouseHandler: ((e: MouseEvent) => void) | null = null;

  private _overlayEl: HTMLDivElement | null = null;
  private _overlayOpen = false;
  private _closedAt = 0;

  constructor(
    contextManager: ContextManager,
    instance: Div,
    protected constructorProps: ConstructionProps
  ) {
    super(contextManager, instance);
    this.instance = instance;
    this.instance.element.style.display = "none";

    if (_primaryInstance) {
      console.log("[offdisplay] Secondary instance detected — skipping setup");
      return;
    }
    _primaryInstance = this;
    this._isPrimary = true;
    console.log("[offdisplay] Primary instance — running setup");

    this._hideHtmlContainer();
    this._injectOverlayStyles();
    this._buildOverlay();
    this._loadPopups();
    this._setupUpdateLoop();
  }

  private _hideHtmlContainer(): void {
    try {
      const html2 = (this.zcomponent as any).HTML_2;
      if (html2?.element) html2.element.visible = false;
    } catch (_) {}
  }

  // ─────────────────────────────────────────────────
  // CSS
  // ─────────────────────────────────────────────────

  private _injectOverlayStyles(): void {
    if (document.getElementById("offdisplay-styles")) return;
    const style = document.createElement("style");
    style.id = "offdisplay-styles";
    style.textContent = `
      #offdisplay-overlay {
        position: fixed;
        inset: 0;
        z-index: 999999;
        display: flex;
        align-items: flex-end;
        justify-content: center;
        background: rgba(0,0,0,0.35);
        backdrop-filter: blur(6px);
        -webkit-backdrop-filter: blur(6px);
        opacity: 0;
        pointer-events: none;
      }
      #offdisplay-overlay.visible {
        opacity: 1;
        pointer-events: auto;
        transition: opacity 0.28s ease;
      }
      #offdisplay-overlay.hiding {
        opacity: 0;
        pointer-events: none !important;
        transition: opacity 0.22s ease;
      }

      #offdisplay-sheet {
        width: 100%;
        max-width: 420px;
        max-height: 55vh;
        margin: 0 16px 16px;
        background: linear-gradient(160deg, #ffffff 0%, #f4f8ff 100%);
        border-radius: 24px;
        box-shadow: 0 10px 50px rgba(0,0,0,0.18), 0 2px 10px rgba(0,0,0,0.08);
        overflow: hidden;
        display: flex;
        flex-direction: column;
        transform: translateY(110%);
        transition: transform 0.4s cubic-bezier(0.34,1.56,0.64,1);
        font-family: 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Inter', sans-serif;
        -webkit-font-smoothing: antialiased;
      }
      #offdisplay-overlay.visible #offdisplay-sheet {
        transform: translateY(0);
      }
      #offdisplay-overlay.hiding #offdisplay-sheet {
        transform: translateY(110%);
        transition: transform 0.28s ease-in;
      }

      #offdisplay-topbar {
        padding: 16px 16px 10px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-shrink: 0;
      }
      #offdisplay-title {
        font-size: 20px; font-weight: 700;
        color: #1a2744; letter-spacing: -0.3px;
        margin: 0; line-height: 1.2; flex: 1;
      }

      #offdisplay-close {
        width: 36px; height: 36px;
        border-radius: 50%;
        background: rgba(220,38,38,0.9);
        border: 2px solid rgba(255,255,255,0.5);
        display: flex; align-items: center; justify-content: center;
        cursor: pointer;
        flex-shrink: 0;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
        box-shadow: 0 3px 10px rgba(220,38,38,0.35);
        transition: all 0.2s ease;
      }
      #offdisplay-close:active {
        transform: scale(0.9);
        background: rgba(220,38,38,1);
      }
      #offdisplay-close svg {
        width: 16px; height: 16px;
        stroke: white; stroke-width: 2.5; stroke-linecap: round;
        pointer-events: none;
      }

      #offdisplay-divider {
        height: 1px;
        background: rgba(0,0,0,0.06);
        margin: 0 16px; flex-shrink: 0;
      }

      #offdisplay-bullets {
        overflow-y: auto; padding: 8px 12px 6px;
        -webkit-overflow-scrolling: touch; flex: 1;
      }
      #offdisplay-bullets::-webkit-scrollbar { width: 3px; }
      #offdisplay-bullets::-webkit-scrollbar-thumb { background: rgba(0,0,0,0.1); border-radius: 3px; }

      .offdisplay-row {
        display: flex; align-items: flex-start; gap: 10px;
        padding: 10px 12px;
        background: linear-gradient(135deg, #f0f6ff 0%, #e8f1ff 100%);
        border: 1px solid rgba(59,130,246,0.15);
        border-radius: 12px; margin-bottom: 7px;
        box-shadow: 0 1px 4px rgba(0,0,0,0.04);
      }
      .offdisplay-row:last-child { margin-bottom: 0; }

      .offdisplay-num {
        width: 26px; height: 26px; border-radius: 50%;
        background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%);
        display: flex; align-items: center; justify-content: center;
        font-size: 12px; font-weight: 700; color: white;
        flex-shrink: 0; margin-top: 1px;
        box-shadow: 0 2px 8px rgba(59,130,246,0.3);
      }
      .offdisplay-text {
        font-size: 14px; font-weight: 500;
        color: #1e3a5f; line-height: 1.5; flex: 1; padding-top: 3px;
      }
      #offdisplay-empty {
        text-align: center; padding: 28px 14px;
        font-size: 14px; color: rgba(100,120,150,0.6);
      }
      #offdisplay-hint {
        text-align: center;
        padding: 4px 0 12px;
        font-size: 11px;
        color: rgba(100,120,150,0.45);
        letter-spacing: 0.2px;
        flex-shrink: 0;
      }
    `;
    document.head.appendChild(style);
  }

  // ─────────────────────────────────────────────────
  // HTML overlay
  // ─────────────────────────────────────────────────

  private _buildOverlay(): void {
    const overlay = document.createElement("div");
    overlay.id = "offdisplay-overlay";
    overlay.innerHTML = `
      <div id="offdisplay-sheet">
        <div id="offdisplay-topbar">
          <h2 id="offdisplay-title"></h2>
          <button id="offdisplay-close" aria-label="Close">
            <svg viewBox="0 0 24 24" fill="none">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
        <div id="offdisplay-divider"></div>
        <div id="offdisplay-bullets"></div>
        <div id="offdisplay-hint">Tap × to close</div>
      </div>
    `;
    document.body.appendChild(overlay);
    this._overlayEl = overlay;

    const closeBtn = overlay.querySelector("#offdisplay-close") as HTMLElement;

    const doClose = () => this._hideOverlay();

    closeBtn.addEventListener("touchend", (e) => {
      e.preventDefault();
      e.stopPropagation();
      doClose();
    }, { passive: false });

    closeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      doClose();
    });

    overlay.addEventListener("touchend", (e) => {
      if (e.target === overlay) { e.preventDefault(); e.stopPropagation(); doClose(); }
    }, { passive: false });

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) { e.preventDefault(); e.stopPropagation(); doClose(); }
    });
  }

  private _showOverlay(popup: NavPopup): void {
    if (!this._overlayEl || this._overlayOpen) return;
    this._overlayOpen = true;

    const titleEl = this._overlayEl.querySelector("#offdisplay-title") as HTMLElement;
    if (titleEl) titleEl.textContent = popup.name;

    const bulletsEl = this._overlayEl.querySelector("#offdisplay-bullets") as HTMLElement;
    if (bulletsEl) {
      bulletsEl.innerHTML = "";
      const bullets = [popup.bullet_1, popup.bullet_2, popup.bullet_3, popup.bullet_4]
        .filter((b): b is string => !!b && b.trim() !== "");

      if (bullets.length === 0) {
        bulletsEl.innerHTML = `<div id="offdisplay-empty">No information available.</div>`;
      } else {
        bullets.forEach((text, i) => {
          const row = document.createElement("div");
          row.className = "offdisplay-row";
          row.innerHTML = `
            <div class="offdisplay-num">${i + 1}</div>
            <div class="offdisplay-text">${text}</div>
          `;
          bulletsEl.appendChild(row);
        });
      }
    }

    this._overlayEl.classList.remove("hiding");
    void this._overlayEl.offsetWidth;
    this._overlayEl.classList.add("visible");
  }

  private _hideOverlay(): void {
    if (!this._overlayEl || !this._overlayOpen) return;
    this._overlayOpen = false;
    this._closedAt = Date.now();

    this._overlayEl.classList.remove("visible");
    this._overlayEl.classList.add("hiding");

    setTimeout(() => {
      this._overlayEl?.classList.remove("hiding");
    }, 300);
  }

  // ─────────────────────────────────────────────────
  // Build pin: glowing ball on a tapered stem
  // ─────────────────────────────────────────────────

  private _buildPin(popup: NavPopup): PopupEntry | null {
    const camera = useCamera(this.contextManager).value;
    if (!camera) return null;

    const group = new Group();

    const stem = new Mesh(
      new CylinderGeometry(STEM_RADIUS_TOP, STEM_RADIUS_BOT, STEM_HEIGHT, 10),
      new MeshStandardMaterial({
        color:             new Color(0x88ccff),
        emissive:          new Color(0x3399ee),
        emissiveIntensity: 1.2,
        roughness:         0.3,
        metalness:         0.5,
      })
    );
    stem.position.y = STEM_HEIGHT / 2;
    group.add(stem);

    const glow = new Mesh(
      new SphereGeometry(ORB_RADIUS * 2.0, 18, 18),
      new MeshStandardMaterial({
        color:             new Color(0x55aaff),
        emissive:          new Color(0x2277dd),
        emissiveIntensity: 0.5,
        roughness:         1.0,
        transparent:       true,
        opacity:           0.12,
        depthWrite:        false,
      })
    );
    glow.position.y = STEM_HEIGHT + ORB_RADIUS;
    group.add(glow);

    const orb = new Mesh(
      new SphereGeometry(ORB_RADIUS, 28, 28),
      new MeshStandardMaterial({
        color:             new Color(0xffffff),
        emissive:          new Color(0x44aaff),
        emissiveIntensity: 2.8,
        roughness:         0.05,
        metalness:         0.4,
      })
    );
    orb.position.y = STEM_HEIGHT + ORB_RADIUS;
    group.add(orb);

    const light = new PointLight(0x88ccff, 1.8, ORB_RADIUS * 18);
    light.position.y = STEM_HEIGHT + ORB_RADIUS;
    group.add(light);

    group.position.set(popup.pos_x, popup.pos_y, popup.pos_z);
    group.visible = false;

    // Add to scene root
    let added = false;
    try {
      const root = (this.zcomponent as any).element;
      if (root && typeof root.add === "function") { root.add(group); added = true; }
    } catch (_) {}
    if (!added) {
      let obj: Object3D = camera;
      while (obj.parent) obj = obj.parent;
      obj.add(group);
    }

    const entry: PopupEntry = {
      group, orb, glow,
      baseY: popup.pos_y,
      birthTime: 0,
    };

    if (!this._meshRootReady) {
      this._setupPointerEvents();
      this._meshRootReady = true;
    }
    return entry;
  }

  // ─────────────────────────────────────────────────
  // Pointer events — separate touch vs mouse handlers
  // so mobile never fires both
  // ─────────────────────────────────────────────────

  private _setupPointerEvents(): void {
    const cast = (clientX: number, clientY: number): boolean => {
      const camera = useCamera(this.contextManager).value;
      if (!camera) return false;

      this._pointer.x =  (clientX / window.innerWidth)  * 2 - 1;
      this._pointer.y = -(clientY / window.innerHeight) * 2 + 1;
      this._raycaster.setFromCamera(this._pointer, camera);

      for (const [id, entry] of this._entries) {
        if (!entry.group.visible) continue;
        const hit =
          this._raycaster.intersectObject(entry.glow).length > 0 ||
          this._raycaster.intersectObject(entry.orb).length  > 0;

        if (hit) {
          const popup = this.popups.find(p => p.id === id);
          if (popup) this._showOverlay(popup);
          return true;
        }
      }
      return false;
    };

    const canRaycast = (): boolean => {
      if (this._overlayOpen) return false;
      if (Date.now() - this._closedAt < 1000) return false;
      return true;
    };

    this._touchHandler = (e: TouchEvent) => {
      if (e.changedTouches.length === 0) return;
      if (this._overlayOpen) return;
      if (!canRaycast()) return;
      if (this._overlayEl?.contains(e.target as Node)) return;

      const t = e.changedTouches[0];
      if (cast(t.clientX, t.clientY)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    this._mouseHandler = (e: MouseEvent) => {
      if (this._overlayOpen) return;
      if (!canRaycast()) return;
      if (this._overlayEl?.contains(e.target as Node)) return;

      if (cast(e.clientX, e.clientY)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    document.addEventListener("touchend", this._touchHandler, { capture: true, passive: false });
    document.addEventListener("click",    this._mouseHandler, true);
  }

  // ─────────────────────────────────────────────────
  // Data load
  // ─────────────────────────────────────────────────

  private async _loadPopups(): Promise<void> {
    try {
      const { data, error } = await supabase.from("ar_nav_popups").select("*");
      if (error) { console.error("[offdisplay] Load error:", error.message); return; }
      this.popups = Array.isArray(data) ? data : [];
      console.log(`[offdisplay] Loaded ${this.popups.length} popup(s)`);
    } catch (err) { console.error("[offdisplay] Error:", err); }
  }

  // ─────────────────────────────────────────────────
  // Per-frame loop
  // ─────────────────────────────────────────────────

  private _setupUpdateLoop(): void {
    const t0 = Date.now();
    const onBeforeRender = useOnBeforeRender(this.contextManager);

    this.register(onBeforeRender, () => {
      const camera = useCamera(this.contextManager).value;
      if (!camera) return;

      const t = (Date.now() - t0) / 1000;
      camera.getWorldPosition(this._camWorldPos);

      for (const [, entry] of this._entries) {
        if (!entry.group.visible) continue;

        const pulse = 2.2 + Math.sin(t * 2.4) * 0.8;
        (entry.orb.material as MeshStandardMaterial).emissiveIntensity = pulse;

        const glowAlpha = 0.10 + Math.sin(t * 2.0) * 0.06;
        (entry.glow.material as MeshStandardMaterial).opacity = glowAlpha;

        entry.group.position.y = entry.baseY + Math.sin(t * 1.6) * 0.008;

        const age = t - entry.birthTime;
        if (age < 0.4) {
          entry.group.scale.setScalar(easeOutBack(age / 0.4));
        } else {
          entry.group.scale.setScalar(1.0);
        }
      }

      // Throttled proximity check
      this._frameCounter++;
      if (this._frameCounter < CHECK_EVERY_N_FRAMES) return;
      this._frameCounter = 0;
      if (!this.popups.length) return;

      const { x: cx, y: cy, z: cz } = this._camWorldPos;

      for (const popup of this.popups) {
        const dist = Math.sqrt(
          (popup.pos_x - cx) ** 2 +
          (popup.pos_y - cy) ** 2 +
          (popup.pos_z - cz) ** 2
        );
        const entry = this._entries.get(popup.id);

        if (dist <= TRIGGER_DISTANCE) {
          if (!entry) {
            const ne = this._buildPin(popup);
            if (!ne) continue;
            ne.birthTime     = t;
            ne.group.visible = true;
            this._entries.set(popup.id, ne);
          } else if (!entry.group.visible) {
            entry.birthTime     = t;
            entry.group.visible = true;
          }
        } else if (dist > DISMISS_DISTANCE) {
          if (entry?.group.visible) {
            entry.group.visible = false;
          }
        }
      }
    });
  }

  // ─────────────────────────────────────────────────
  // Dispose
  // ─────────────────────────────────────────────────

  dispose() {
    if (!this._isPrimary) return super.dispose();

    if (this._touchHandler) document.removeEventListener("touchend", this._touchHandler, true);
    if (this._mouseHandler) document.removeEventListener("click",    this._mouseHandler, true);

    this._overlayEl?.remove();
    this._overlayEl = null;
    document.getElementById("offdisplay-styles")?.remove();

    for (const [, entry] of this._entries) {
      entry.group.parent?.remove(entry.group);
      entry.group.traverse((obj) => {
        const mesh = obj as Mesh;
        mesh.geometry?.dispose();
        const m = mesh.material;
        if (m) Array.isArray(m) ? m.forEach(x => x.dispose()) : (m as any).dispose();
      });
    }
    this._entries.clear();
    _primaryInstance = null;
    return super.dispose();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

function easeOutBack(t: number): number {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

registerBehaviorRunAtDesignTime(offdisplay);