import {
  Behavior,
  ContextManager,
  registerBehaviorRunAtDesignTime
} from "@zcomponent/core";
import { Box } from "@zcomponent/three/lib/components/meshes/Box";
import Scene from "./Scene.zcomp";

/**
 * @zbehavior
 * @zparents three/Object3D/Mesh/Box
 */
export class DynamicPoisBehaviour extends Behavior<Box> {

  /* ────────────────────────────────────────────── */
  /* Position state                                 */
  /* ────────────────────────────────────────────── */

  private x = 0;
  private y = 0;
  private z = 0;

  // Optional Y offset if needed
  private readonly Y_OFFSET = 0;

  // ✅ Safe fallback if globals are not ready
  private fallback: [number, number, number] = [0, 0, 0];

  // protected zcomponent = this.getZComponentInstance(Scene);

  // Event listener reference for cleanup
  private _coordsChangedHandler: ((e: Event) => void) | null = null;

  constructor(
    contextManager: ContextManager,
    instance: Box
  ) {
    super(contextManager, instance);

    // Initial position apply
    this._applyFromGlobals();

    // Subscribe to global coords changed event (from WebSocket)
    this._coordsChangedHandler = () => {
      this._applyFromGlobals();
    };
    window.addEventListener('global-coords-changed', this._coordsChangedHandler);

    console.log("📡 Dynamic POI: Event-based updates enabled (no polling)");
  }

  /* ────────────────────────────────────────────── */
  /* Core logic                                     */
  /* ────────────────────────────────────────────── */

  private _applyFromGlobals(): void {
    const x = Number((window as any).globalX);
    const y = Number((window as any).globalY);
    const z = Number((window as any).globalZ);

    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      this.setPosition(x, y + this.Y_OFFSET, z);
      console.log("📍 Dynamic POI moved (global):", x, y, z);
    } else {
      this.setPosition(...this.fallback);
      console.warn("⚠ Using fallback POI position:", this.fallback);
    }
  }

  /* ────────────────────────────────────────────── */
  /* Public API                                     */
  /* ────────────────────────────────────────────── */

  setPosition(x: number, y: number, z: number): void {
    this.x = x;
    this.y = y;
    this.z = z;

    this.instance.element.position.set(x, y, z);
    this.instance.element.updateMatrixWorld(true);
  }

  /* ────────────────────────────────────────────── */
  /* Cleanup                                       */
  /* ────────────────────────────────────────────── */

  dispose() {
    if (this._coordsChangedHandler) {
      window.removeEventListener('global-coords-changed', this._coordsChangedHandler);
      this._coordsChangedHandler = null;
    }
    return super.dispose();
  }
}

// ✅ Enable design + runtime
registerBehaviorRunAtDesignTime(DynamicPoisBehaviour);