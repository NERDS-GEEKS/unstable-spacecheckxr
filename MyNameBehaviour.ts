import {
  Behavior,
  ContextManager,
  registerBehaviorRunAtDesignTime
} from "@zcomponent/core";
import { Box } from "@zcomponent/three/lib/components/meshes/Box";

/**
 * @zbehavior
 * @zparents three/Object3D/Mesh/Box
 */
export class MyNameBehaviour extends Behavior<Box> {

  /* ────────────────────────────────────────────── */
  /* Position state                                 */
  /* ────────────────────────────────────────────── */

  private x = 0;
  private y = 0;
  private readonly Y_OFFSET = 0.8;
  private z = 0;

  // ✅ Safe fallback (static POI)
  private fallback: [number, number, number] = [1.5, -0.97, -0.16];

  // Event listener reference
  private _userChangedHandler: ((e: Event) => void) | null = null;

  constructor(
    contextManager: ContextManager,
    instance: Box
  ) {
    super(contextManager, instance);

    // Initial apply
    this._applyFromWindow();

    // Subscribe to event updates (Replaces polling)
    this._userChangedHandler = () => {
      this._applyFromWindow();
    };
    window.addEventListener('selected-user-changed', this._userChangedHandler);
    
    console.log("📡 Dynamic destination: Event-based updates enabled (no polling)");
  }

  /* ────────────────────────────────────────────── */
  /* Core logic                                     */
  /* ────────────────────────────────────────────── */

  private _applyFromWindow(): void {
    const x = Number((window as any).selectedX);
    const y = Number((window as any).selectedY);
    const z = Number((window as any).selectedZ);

    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      this.setPosition(x, y + this.Y_OFFSET, z);
      console.log("📍 Dynamic destination set:", x, y, z);
    } else {
      this.setPosition(...this.fallback);
      // console.warn("⚠ Using fallback destination:", this.fallback);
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
    if (this._userChangedHandler) {
      window.removeEventListener('selected-user-changed', this._userChangedHandler);
      this._userChangedHandler = null;
    }
    return super.dispose();
  }
}

// ✅ Enable design + runtime
registerBehaviorRunAtDesignTime(MyNameBehaviour);