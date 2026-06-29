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
  MeshBasicMaterial,
  MeshStandardMaterial,
  CanvasTexture,
  Vector3,
  Object3D,
  Group,
  SphereGeometry,
  CylinderGeometry,
  BoxGeometry,
  TorusGeometry,
  Color,
  PointLight,
  AdditiveBlending,
  DoubleSide,
  PlaneGeometry,
  Raycaster,
  Vector2,
  PointLightHelper,
  AmbientLight
} from "three";

// ─────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────

interface MatrixLocation {
  id: number;
  name: string;
  pos_x: number;
  pos_y: number;
  pos_z: number;
  trigger_radius: number;
}

interface MatrixItem {
  id: number;
  matrix_id: number;
  box_position: number;
  box_label: string;
  popup_title: string | null;
  popup_bullet_1: string | null;
  popup_bullet_2: string | null;
  popup_bullet_3: string | null;
  popup_bullet_4: string | null;
}

interface ConstructionProps {}

// ─────────────────────────────────────────────────────────
// Constants — easy to tweak
// ─────────────────────────────────────────────────────────

/** Distance (metres) at which the model appears */
const TRIGGER_DISTANCE = 5;

/** Distance (metres) at which the model disappears */
const DISMISS_DISTANCE = 5;

/** World-space height of the info-card plane in metres */
const CARD_H = 0.32;
const CARD_W = CARD_H * 1.55;

/** Canvas resolution for info card text */
const CW = 768;
const CH = 496;
const PAD = 28;

/** How many render frames to skip between proximity checks */
const CHECK_EVERY_N_FRAMES = 10;

// ─────────────────────────────────────────────────────────
/**
 * Renders a sleek, tiny 3-D "pin" model at each AR nav matrix
 * location. The model is a small glowing orb on a thin stem —
 * entirely procedural Three.js geometry, no external .glb needed.
 *
 * • Appears when camera ≤ TRIGGER_DISTANCE metres away
 * • Disappears when camera > DISMISS_DISTANCE metres away
 * • Works at any Y height (above or below ground)
 * • Billboard info-card pops up when user taps the orb
 * • Gentle idle animation (bob + rotate) draws the eye
 *
 * @zbehavior
 * @zparents html/element/div
 */
export class matrixmodel extends Behavior<Div> {

  protected zcomponent = this.getZComponentInstance(Scene);
  public instance: Div;

  // ── Data ──
  private _matrices: MatrixLocation[] = [];
  private _frameCounter = 0;
  private _camWorldPos = new Vector3();

  // ── Per-location entries ──
  private _entries: Map<number, LocationEntry> = new Map();

  private _meshRootReady = false;
  private _raycaster = new Raycaster();
  private _pointer = new Vector2();
  private _clickHandler: ((e: MouseEvent | TouchEvent) => void) | null = null;

  constructor(
    contextManager: ContextManager,
    instance: Div,
    protected constructorProps: ConstructionProps
  ) {
    super(contextManager, instance);
    this.instance = instance;

    // Hide the HTML CSS3D layer — we render purely via WebGL
    this.instance.element.style.display = "none";
    this.hideHtmlContainer();

    this.loadMatrices();
    this.setupUpdateLoop();
  }

  // ─────────────────────────────────────────────────
  // Hide parent CSS3DObject
  // ─────────────────────────────────────────────────

  private hideHtmlContainer(): void {
    try {
      const html5 = (this.zcomponent as any).HTML_5;
      if (html5?.element) html5.element.visible = false;
    } catch (_) {}
  }

  // ─────────────────────────────────────────────────
  // Build the 3-D pin model for one location
  // ─────────────────────────────────────────────────

  private buildPinModel(mat: MatrixLocation): LocationEntry | null {
    const camera = useCamera(this.contextManager).value;
    if (!camera) return null;

    const group = new Group();
    group.renderOrder = 990;

    // ── Thin vertical stem ──
    const stemGeo = new CylinderGeometry(0.005, 0.005, 0.18, 8);
    const stemMat = new MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.7,
      roughness: 0.2,
      transparent: true,
      opacity: 0.9,
    });
    const stem = new Mesh(stemGeo, stemMat);
    stem.position.y = 0.09; // bottom of stem at y=0, top at y=0.18
    group.add(stem);

    // ── Tiny base disc ──
    const baseGeo = new CylinderGeometry(0.018, 0.022, 0.006, 16);
    const baseMat = new MeshStandardMaterial({
      color: 0x7dd3fc,
      metalness: 0.9,
      roughness: 0.1,
    });
    const base = new Mesh(baseGeo, baseMat);
    base.position.y = 0.003;
    group.add(base);

    // ── Glowing core orb ──
    const orbGeo = new SphereGeometry(0.04, 24, 24);
    const orbMat = new MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new Color(0x0ea5e9),
      emissiveIntensity: 1.2,
      metalness: 0.2,
      roughness: 0.1,
      transparent: true,
      opacity: 0.95,
    });
    const orb = new Mesh(orbGeo, orbMat);
    orb.position.y = 0.21;
    group.add(orb);

    // ── Outer halo ring (torus) ──
    const haloGeo = new TorusGeometry(0.055, 0.005, 8, 32);
    const haloMat = new MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.55,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    });
    const halo = new Mesh(haloGeo, haloMat);
    halo.position.y = 0.21;
    halo.rotation.x = Math.PI / 2;
    group.add(halo);

    // ── Soft point light centred on the orb ──
    const light = new PointLight(0x38bdf8, 0.8, 0.5);
    light.position.y = 0.21;
    group.add(light);

    // ── Info card (canvas plane, billboard) ──
    const canvas = document.createElement("canvas");
    canvas.width = CW;
    canvas.height = CH;
    const ctx = canvas.getContext("2d")!;
    const texture = new CanvasTexture(canvas);
    texture.needsUpdate = false;

    const cardGeo = new PlaneGeometry(CARD_W, CARD_H);
    const cardMat = new MeshBasicMaterial({
      map: texture,
      transparent: true,
      side: DoubleSide,
      depthWrite: false,
    });
    const card = new Mesh(cardGeo, cardMat);
    card.renderOrder = 999;
    card.position.y = 0.21 + 0.04 + CARD_H / 2 + 0.04; // sit above the orb
    card.visible = false;
    group.add(card);

    // Position the whole group at the location
    // pos_y is respected as-is so it works at any height
    group.position.set(mat.pos_x, mat.pos_y, mat.pos_z);
    group.visible = false;

    // Attach to scene
    let added = false;
    try {
      const root = (this.zcomponent as any).element;
      if (root && typeof root.add === "function") {
        root.add(group);
        added = true;
      }
    } catch (_) {}
    if (!added) {
      let obj: Object3D = camera;
      while (obj.parent) obj = obj.parent;
      obj.add(group);
    }

    const entry: LocationEntry = {
      group,
      orb,
      halo,
      stem,
      card,
      canvas,
      ctx,
      texture,
      cardVisible: false,
      items: [],
      birthTime: 0,
    };

    if (!this._meshRootReady) {
      this.setupPointerEvents();
      this._meshRootReady = true;
    }

    return entry;
  }

  // ─────────────────────────────────────────────────
  // Pointer events → raycast → card click
  // ─────────────────────────────────────────────────

  private setupPointerEvents(): void {
    this._clickHandler = (e: MouseEvent | TouchEvent) => {
      const camera = useCamera(this.contextManager).value;
      if (!camera) return;

      let clientX: number, clientY: number;
      if ("touches" in e) {
        if (e.touches.length === 0) return;
        clientX = e.touches[0].clientX;
        clientY = e.touches[0].clientY;
      } else {
        clientX = (e as MouseEvent).clientX;
        clientY = (e as MouseEvent).clientY;
      }

      this._pointer.x = (clientX / window.innerWidth) * 2 - 1;
      this._pointer.y = -(clientY / window.innerHeight) * 2 + 1;
      this._raycaster.setFromCamera(this._pointer, camera);

      for (const [id, entry] of this._entries) {
        if (!entry.group.visible) continue;

        // Tap on orb → toggle card
        const orbHits = this._raycaster.intersectObject(entry.orb);
        if (orbHits.length > 0) {
          e.stopPropagation();
          entry.cardVisible = !entry.cardVisible;
          entry.card.visible = entry.cardVisible;
          if (entry.cardVisible && entry.items.length === 0) {
            this.loadAndDrawCard(id);
          }
          return;
        }

        // Tap close button on card
        if (entry.cardVisible) {
          const cardHits = this._raycaster.intersectObject(entry.card);
          if (cardHits.length > 0 && cardHits[0].uv) {
            const uv = cardHits[0].uv;
            const px = uv.x * CW;
            const py = (1 - uv.y) * CH;
            // Close hit-area: top-right circle
            if (Math.hypot(px - (CW - 40), py - 40) <= 30) {
              e.stopPropagation();
              entry.cardVisible = false;
              entry.card.visible = false;
            }
          }
        }
      }
    };

    document.addEventListener("click", this._clickHandler, true);
    document.addEventListener("touchend", this._clickHandler, true);
  }

  // ─────────────────────────────────────────────────
  // Data loading
  // ─────────────────────────────────────────────────

  private async loadMatrices(): Promise<void> {
    try {
      const { data, error } = await supabase.from("ar_nav_matrices").select("*");
      if (error) { console.error("[matrixmodel] Load error:", error.message); return; }
      this._matrices = Array.isArray(data) ? data : [];
      console.log(`[matrixmodel] Loaded ${this._matrices.length} location(s)`);
    } catch (err) { console.error("[matrixmodel] Error:", err); }
  }

  private async loadAndDrawCard(matId: number): Promise<void> {
    const entry = this._entries.get(matId);
    const mat = this._matrices.find(m => m.id === matId);
    if (!entry || !mat) return;

    this.drawCardLoading(entry, mat.name);

    try {
      const { data, error } = await supabase
        .from("ar_nav_matrix_items")
        .select("*")
        .eq("matrix_id", String(matId))
        .order("box_position", { ascending: true });

      if (error) { console.error("[matrixmodel] Items error:", error.message); return; }
      entry.items = Array.isArray(data) ? data : [];
    } catch (err) { console.error("[matrixmodel] Error:", err); }

    this.drawCard(entry, mat.name);
  }

  // ─────────────────────────────────────────────────
  // Per-frame loop
  // ─────────────────────────────────────────────────

  private setupUpdateLoop(): void {
    const t0 = Date.now();
    const onBeforeRender = useOnBeforeRender(this.contextManager);

    this.register(onBeforeRender, () => {
      const camera = useCamera(this.contextManager).value;
      if (!camera) return;

      const t = (Date.now() - t0) / 1000; // seconds elapsed

      camera.getWorldPosition(this._camWorldPos);

      // Animate all visible entries
      for (const [, entry] of this._entries) {
        if (!entry.group.visible) continue;

        const age = t - entry.birthTime;

        // Gentle bob on the whole group
        const bob = Math.sin(t * 1.4) * 0.008;
        entry.orb.position.y = 0.21 + bob;
        entry.card.position.y = entry.orb.position.y + 0.04 + CARD_H / 2 + 0.04;
        entry.halo.position.y = entry.orb.position.y;

        // Halo spin
        entry.halo.rotation.z = t * 0.6;

        // Pulse orb opacity (MeshStandardMaterial is opaque, we modulate emissive)
        const pulse = 0.9 + Math.sin(t * 2.2) * 0.3;
        (entry.orb.material as MeshStandardMaterial).emissiveIntensity = pulse;

        // Pop-in scale animation (first 0.4 s)
        const scale = age < 0.4 ? easeOutBack(age / 0.4) : 1.0;
        entry.group.scale.setScalar(scale);

        // Billboard the card toward camera
        if (entry.cardVisible) {
          entry.card.lookAt(this._camWorldPos);
        }
      }

      // Proximity check (throttled)
      this._frameCounter++;
      if (this._frameCounter < CHECK_EVERY_N_FRAMES) return;
      this._frameCounter = 0;

      if (this._matrices.length === 0) return;

      const cx = this._camWorldPos.x;
      const cy = this._camWorldPos.y;
      const cz = this._camWorldPos.z;

      for (const mat of this._matrices) {
        const dist = Math.sqrt(
          (mat.pos_x - cx) ** 2 +
          (mat.pos_y - cy) ** 2 +
          (mat.pos_z - cz) ** 2
        );

        const entry = this._entries.get(mat.id);

        if (dist <= TRIGGER_DISTANCE) {
          if (!entry) {
            // First time in range — build the model
            const newEntry = this.buildPinModel(mat);
            if (!newEntry) continue;
            newEntry.birthTime = t;
            newEntry.group.visible = true;
            this._entries.set(mat.id, newEntry);
          } else if (!entry.group.visible) {
            entry.birthTime = t;
            entry.group.visible = true;
          }
        } else if (dist > DISMISS_DISTANCE) {
          if (entry && entry.group.visible) {
            entry.group.visible = false;
            entry.cardVisible = false;
            entry.card.visible = false;
          }
        }
      }
    });
  }

  // ─────────────────────────────────────────────────
  // Card Drawing — sleek glassmorphic style
  // ─────────────────────────────────────────────────

  private roundedRect(
    ctx: CanvasRenderingContext2D,
    x: number, y: number, w: number, h: number, r: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  private drawCardBackground(ctx: CanvasRenderingContext2D): void {
    ctx.clearRect(0, 0, CW, CH);

    // Deep glass card
    this.roundedRect(ctx, 0, 0, CW, CH, 36);
    const bg = ctx.createLinearGradient(0, 0, 0, CH);
    bg.addColorStop(0, "rgba(10, 20, 45, 0.94)");
    bg.addColorStop(1, "rgba(5, 15, 35, 0.96)");
    ctx.fillStyle = bg;
    ctx.fill();

    // Border glow
    ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
    ctx.lineWidth = 2;
    this.roundedRect(ctx, 1, 1, CW - 2, CH - 2, 35);
    ctx.stroke();

    // Top highlight shimmer
    ctx.save();
    this.roundedRect(ctx, 2, 2, CW - 4, 120, 34);
    ctx.clip();
    const shimmer = ctx.createLinearGradient(0, 0, 0, 120);
    shimmer.addColorStop(0, "rgba(56,189,248,0.10)");
    shimmer.addColorStop(1, "rgba(56,189,248,0)");
    ctx.fillStyle = shimmer;
    ctx.fillRect(0, 0, CW, 120);
    ctx.restore();
  }

  private drawCloseBtn(ctx: CanvasRenderingContext2D): void {
    const cx = CW - 44, cy = 44;
    ctx.beginPath();
    ctx.arc(cx, cy, 22, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(239, 68, 68, 0.18)";
    ctx.fill();
    ctx.strokeStyle = "rgba(239,68,68,0.5)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#f87171";
    ctx.font = "bold 26px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("\u00D7", cx, cy + 1);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
  }

  private drawCardLoading(entry: LocationEntry, name: string): void {
    const ctx = entry.ctx;
    this.drawCardBackground(ctx);
    this.drawCloseBtn(ctx);

    ctx.fillStyle = "#e0f2fe";
    ctx.font = "bold 30px 'Inter', sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText(name, PAD, 50, CW - PAD * 2 - 60);
    ctx.textBaseline = "alphabetic";

    ctx.fillStyle = "rgba(148,163,184,0.7)";
    ctx.font = "20px 'Inter', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Loading…", CW / 2, CH / 2);
    ctx.textAlign = "left";

    entry.texture.needsUpdate = true;
  }

  private drawCard(entry: LocationEntry, name: string): void {
    const ctx = entry.ctx;
    this.drawCardBackground(ctx);
    this.drawCloseBtn(ctx);

    // Title
    ctx.fillStyle = "#e0f2fe";
    ctx.font = "bold 30px 'Inter', sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText(name, PAD, 50, CW - PAD * 2 - 60);
    ctx.textBaseline = "alphabetic";

    // Separator
    const sepGrad = ctx.createLinearGradient(PAD, 0, CW - PAD, 0);
    sepGrad.addColorStop(0, "rgba(56,189,248,0)");
    sepGrad.addColorStop(0.5, "rgba(56,189,248,0.5)");
    sepGrad.addColorStop(1, "rgba(56,189,248,0)");
    ctx.strokeStyle = sepGrad;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD, 76);
    ctx.lineTo(CW - PAD, 76);
    ctx.stroke();

    // Items list — use box_label values, up to 8 items
    const items = entry.items.slice(0, 8);
    if (items.length === 0) {
      ctx.fillStyle = "rgba(148,163,184,0.7)";
      ctx.font = "20px 'Inter', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("No items.", CW / 2, CH / 2);
      ctx.textAlign = "left";
    } else {
      const availH = CH - 88 - PAD;
      const rowH = Math.min(52, Math.floor((availH - 6 * (items.length - 1)) / items.length));
      let y = 88;

      items.forEach((item, i) => {
        // Row bg
        this.roundedRect(ctx, PAD, y, CW - PAD * 2, rowH, 12);
        const rowBg = ctx.createLinearGradient(PAD, y, PAD, y + rowH);
        rowBg.addColorStop(0, "rgba(56,189,248,0.10)");
        rowBg.addColorStop(1, "rgba(56,189,248,0.04)");
        ctx.fillStyle = rowBg;
        ctx.fill();
        ctx.strokeStyle = "rgba(56,189,248,0.15)";
        ctx.lineWidth = 1;
        ctx.stroke();

        // Position number badge
        const badgeX = PAD + 14;
        const badgeY = y + rowH / 2;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, 12, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(56,189,248,0.22)";
        ctx.fill();
        ctx.fillStyle = "#7dd3fc";
        ctx.font = "bold 14px 'Inter', sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(item.box_position || i + 1), badgeX, badgeY);

        // Label
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#f0f9ff";
        ctx.font = `${rowH > 40 ? 18 : 15}px 'Inter', sans-serif`;
        const maxLabelW = CW - PAD * 2 - 50;
        ctx.fillText(item.box_label || "", PAD + 34, y + rowH / 2, maxLabelW);
        ctx.textBaseline = "alphabetic";

        y += rowH + 6;
      });
    }

    entry.texture.needsUpdate = true;
  }

  // ─────────────────────────────────────────────────
  // Cleanup
  // ─────────────────────────────────────────────────

  dispose() {
    if (this._clickHandler) {
      document.removeEventListener("click", this._clickHandler, true);
      document.removeEventListener("touchend", this._clickHandler, true);
    }

    for (const [, entry] of this._entries) {
      entry.group.parent?.remove(entry.group);
      entry.group.traverse((obj) => {
        if ((obj as Mesh).geometry) (obj as Mesh).geometry.dispose();
        const mat = (obj as Mesh).material;
        if (mat) {
          if (Array.isArray(mat)) mat.forEach(m => m.dispose());
          else (mat as any).dispose();
        }
      });
      entry.texture.dispose();
    }
    this._entries.clear();

    return super.dispose();
  }
}

// ─────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────

interface LocationEntry {
  group: Group;
  orb: Mesh;
  halo: Mesh;
  stem: Mesh;
  card: Mesh;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: CanvasTexture;
  cardVisible: boolean;
  items: MatrixItem[];
  birthTime: number;
}

/** Elastic pop-in easing */
function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

registerBehaviorRunAtDesignTime(matrixmodel);