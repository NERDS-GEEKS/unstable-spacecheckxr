import * as THREE from "three";
import {
  Behavior,
  ContextManager,
  registerBehaviorRunAtDesignTime
} from "@zcomponent/core";
import { Image } from "@zcomponent/three/lib/components/Image";
import Scene from "./Scene.zcomp";

/**
 * @zbehavior
 * @zparents three/Object3D/Image
 */
export class imagebehavious extends Behavior<Image> {
  private _boundOnShopChanged = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    if (detail && detail.imageUrl) {
      console.log("🖼 Shop navigation changed, updating image:", detail.imageUrl);
      this.applyImageFromSource(detail.imageUrl);
    }
  };

  constructor(
    contextManager: ContextManager,
    instance: Image
  ) {
    super(contextManager, instance);

    // 🔹 Apply initial image if available
    const dynamicUrl = (window as any).globalImageUrl;
    if (dynamicUrl) {
      this.applyImageFromSource(dynamicUrl);
    }

    // 🔹 Listen for future changes
    window.addEventListener('shop-navigation-changed', this._boundOnShopChanged);
  }

  private async applyImageFromSource(url: string) {
    if (!url) return;

    try {
      const loader = new THREE.TextureLoader();
      const texture = await loader.loadAsync(url);

      this.instance.material.map = texture;
      this.instance.material.needsUpdate = true;

      // Auto-scale plane
      if (texture.image) {
        this.instance.mesh.scale.set(
          texture.image.width / texture.image.height,
          1,
          1
        );
      }

      // Update constructorProps for consistency
      (this.instance as any).constructorProps.source = url;
    } catch (e) {
      console.error("⚠ Failed to load image texture:", url, e);
    }
  }

  dispose() {
    window.removeEventListener('shop-navigation-changed', this._boundOnShopChanged);
    return super.dispose();
  }
}

// ✅ Enable design-time + runtime
registerBehaviorRunAtDesignTime(imagebehavious);
