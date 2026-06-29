import { Component, ContextManager, Observable, Event } from "@zcomponent/core";
import { useOverlay, useOnBeforeRender } from "@zcomponent/core";
import { useCamera } from "@zcomponent/three";

// Import from root-level files
import type { DistanceDestination } from "../data/types";
import { distanceDestinations, getDynamicUserDestination } from "../data/destinations-data";
import { DISTANCE_UPDATE_FREQUENCY } from "../data/constants";

interface ConstructorProps {
  enabled?: boolean;
  updateFrequency?: number;
}

// Local type alias for internal use
type Destination = DistanceDestination;


/**
 * @zcomponent
 */
export class DistanceCalculator extends Component<ConstructorProps> {
  private _overlay: HTMLDivElement | null = null;
  private _distanceUI: HTMLDivElement | null = null;
  private _currentTarget: Destination | null = null;
  private _userPosition: [number, number, number] = [0, 0, 0];
  private _isVisible = false;
  private _updateCounter = 0;
  private _targetUpdateFrequency = 60;
  private _arrivalTimeout: ReturnType<typeof setTimeout> | null = null;
  private _offerAnimationPlayed: boolean | null = null;

  public currentDistance = new Observable<number>(0);
  public targetDestination = new Observable<string>("");
  public isCalculating = new Observable<boolean>(false);
  public onDistanceUpdate = new Event<[number, string]>();

  constructor(contextManager: ContextManager, constructorProps: ConstructorProps) {
    super(contextManager, constructorProps);

    this._targetUpdateFrequency = constructorProps?.updateFrequency ?? 60;

    if (constructorProps?.enabled ?? true) {
      this._createUI();
      this._setupUpdateLoop();
    }

    // expose globally so destination buttons can call it
    (window as any).DistanceCalculator = this;
  }

  /* ---------------- UI ---------------- */

  private _createUI(): void {
    const overlay = useOverlay(this.contextManager);

    this.register(overlay, (overlayElement) => {
      if (!overlayElement) return;
      this._overlay = overlayElement;
      this._createDistanceInterface();
    });
  }

  private _createDistanceInterface(): void {
    if (!this._overlay) return;

    this._distanceUI = document.createElement("div");
    this._distanceUI.id = "distance-calculator-ui";
    this._distanceUI.style.cssText = this._getDistanceCalculatorCSS();

    this._resetToDistanceUI();
    this._distanceUI.style.display = "none";

    this._overlay.appendChild(this._distanceUI);
  }

  private _getDistanceCalculatorCSS(): string {
    return `
      position: fixed;
      bottom: 120px;
      left: 50%;
      transform: translateX(-50%) translateY(10px);
      background: rgba(59,130,246,0.2);
      border: 1px solid rgba(59,130,246,0.4);
      backdrop-filter: blur(20px);
      border-radius: 20px;
      padding: 14px 28px;
      color: white;
      z-index: 1000;
      opacity: 0;
      transition: all 0.3s ease;
    `;
  }

  private _resetToDistanceUI(): void {
    if (!this._distanceUI) return;

    this._distanceUI.innerHTML = `
      <div style="display:inline-flex;flex-wrap:nowrap;white-space:nowrap;align-items:center;gap:12px;">
            <svg width="18" height="18" viewBox="0 0 24 24"
           fill="none" stroke="white" stroke-width="2">
        <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13z"/>
        <circle cx="12" cy="9" r="2.5" fill="white"/>
      </svg>
        <span class="destination-name-disp"></span>
        <span class="distance-number">0</span>
        <span class="distance-unit">cm</span>
        <button class="cancel-nav-btn" style="
          background: rgba(239,68,68,0.25);
          border: 1px solid rgba(239,68,68,0.5);
          border-radius: 50%;
          width: 28px;
          height: 28px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          padding: 0;
          margin-left: 4px;
          color: white;
          font-size: 14px;
          line-height: 1;
          flex-shrink: 0;
          transition: background 0.2s ease;
        " aria-label="Cancel navigation" title="Cancel navigation">✕</button>
      </div>
    `;

    const cancelBtn = this._distanceUI.querySelector(".cancel-nav-btn");
    if (cancelBtn) {
      cancelBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this._cancelNavigation();
      });
      cancelBtn.addEventListener("touchend", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._cancelNavigation();
      });
    }
  }

  /* ---------------- UPDATE LOOP ---------------- */

  private _setupUpdateLoop(): void {
    const onBeforeRender = useOnBeforeRender(this.contextManager);
    this.register(onBeforeRender, (_: number) => {
      if (!this._isVisible || !this._currentTarget) return;
      this._updateDistance();
    });
  }

  private _updateDistance(): void {
    if (!this._currentTarget) return;

    this._getUserPosition();

    // Determine target position based on target type
    let targetPosition: [number, number, number];
    const targetId = this._currentTarget.id;

    // Person target uses selectedX/Y/Z
    if (targetId === "5389fd36a79640a0a1bd31f8c8bcd31e" || targetId === "7e333b27e526428d847da379ea7c3dda") {
      targetPosition = [
        (window as any).selectedX ?? 0,
        (window as any).selectedY ?? 0,
        (window as any).selectedZ ?? 0
      ];
    }
    // All other targets (shops, saved locations, etc.) use globalX/Y/Z
    else {
      targetPosition = [
        (window as any).globalX ?? 0,
        (window as any).globalY ?? 0,
        (window as any).globalZ ?? 0
      ];
    }

    const distance = this._calculateDistance(
      this._userPosition,
      targetPosition
    );

    // Use route distance from distanceroute.ts if available, otherwise fall back to straight-line
    const displayDistance: number =
      (window as any).navigationRouteDistance ?? distance;

    // update color based on display distance
    this._updateUIColor(displayDistance);

    // reached destination (use straight-line for proximity accuracy)
    if (distance <= 0.5) {
      this._showArrivalMessage();

      if (this._arrivalTimeout) clearTimeout(this._arrivalTimeout);
      this._arrivalTimeout = setTimeout(() => {
        this.clearTarget();
      }, 3000);

      return;
    }

    // Dynamic On/Off trigger for offer animation (use straight-line for proximity accuracy)
    const isNear = distance <= 3;
    if (isNear !== this._offerAnimationPlayed) {
      this._offerAnimationPlayed = isNear;
      this._updateOfferAnimationState(isNear);
    }

    this._updateDistanceDisplay(displayDistance);
  }

  private _updateOfferAnimationState(isNear: boolean): void {
    const stateName = isNear ? "offerclips0" : "OfferOff0";
    console.log(`🔍 DistanceCalculator: Switching to '${stateName}' (isNear: ${isNear})`);

    try {
      // Robust ZComponent instance retrieval
      const zcomp = (this as any).getZComponentInstance?.() ||
        (this.contextManager as any).zComponent ||
        (window as any).ZComponentInstance;

      if (!zcomp) {
        console.warn("⚠️ DistanceCalculator: Could not find ZComponent instance in any known location");
        return;
      }

      const layers = zcomp.animation?.layers;
      if (!layers) {
        console.warn("⚠️ DistanceCalculator: ZComponent found but has no layers");
        return;
      }

      // Priority: offers -> croissant -> POI
      const targetLayer = layers.offers || layers.croissant || layers.POI;
      if (!targetLayer) {
        console.warn("⚠️ DistanceCalculator: No suitable animation layer found. Available:", Object.keys(layers));
        return;
      }

      const clips = targetLayer.clips;
      const clip = clips?.[stateName];

      if (clip) {
        clip.play();
        console.log(`✅ DistanceCalculator: Successfully played '${stateName}' on layer '${targetLayer.name || "offers"}'`);
      } else {
        console.warn(`❌ DistanceCalculator: Clip '${stateName}' not found in layer '${targetLayer.name || "offers"}'. Available clips:`, Object.keys(clips || {}));
      }
    } catch (e) {
      console.warn("❌ DistanceCalculator: Critical error in animation logic:", e);
    }
  }

  /* ---------------- POSITION ---------------- */

  private _getUserPosition(): void {
    const camera = useCamera(this.contextManager).value;
    if (!camera) return;

    this._userPosition = [
      camera.position.x,
      camera.position.y,
      camera.position.z
    ];
  }

  private _calculateDistance(
    a: [number, number, number],
    b: [number, number, number]
  ): number {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  /* ---------------- COLOR LOGIC ---------------- */

  private _updateUIColor(distance: number): void {
    if (!this._distanceUI) return;

    // FAR → BLUE
    if (distance > 2) {
      this._distanceUI.style.background = "rgba(59,130,246,0.2)";
      this._distanceUI.style.borderColor = "rgba(59,130,246,0.4)";
    }
    // MID → YELLOW
    else if (distance > 0.5) {
      this._distanceUI.style.background = "rgba(234,179,8,0.2)";
      this._distanceUI.style.borderColor = "rgba(234,179,8,0.4)";
    }
    // NEAR / REACHED → GREEN
    else {
      this._distanceUI.style.background = "rgba(34,197,94,0.2)";
      this._distanceUI.style.borderColor = "rgba(34,197,94,0.4)";
    }
  }

  /* ---------------- UI UPDATE ---------------- */

  private _updateDistanceDisplay(distance: number): void {
    if (!this._distanceUI || !this._currentTarget) return;

    const distanceCm = distance * 100;
    this._distanceUI.querySelector(".distance-number")!.textContent =
      distanceCm >= 1000 ? distanceCm.toFixed(0) : distanceCm.toFixed(1);
    this._distanceUI.querySelector(".distance-unit")!.textContent = "cm";

    // Get display name based on target type
    const displayName = this._getTargetDisplayName();
    this._distanceUI.querySelector(".destination-name-disp")!.textContent = displayName;
  }

  private _getTargetDisplayName(): string {
    if (!this._currentTarget) return "";

    const targetId = this._currentTarget.id;

    // Person target: use selectedUser name/email
    if (targetId === "5389fd36a79640a0a1bd31f8c8bcd31e" || targetId === "7e333b27e526428d847da379ea7c3dda") {
      const user = (window as any).selectedUser;
      return user?.name ?? user?.email ?? "Connected User";
    }

    // Shop target: use globalShopName
    if (targetId === "97a4cddb4e9949ff98569f09a8fb2e15" || targetId.startsWith("shop-")) {
      return (window as any).globalShopName || this._currentTarget.name || "Shop";
    }

    // Room target: use globalShopName (set by _navigateToShop)
    if (targetId.startsWith("room-")) {
      return (window as any).globalShopName || this._currentTarget.name || "Room";
    }

    // Saved location target: use globalSavedPointName
    if (targetId === "5a19ccf31df544259dfe3afaf3a98a6e") {
      return (window as any).globalSavedPointName || "Saved Location";
    }

    // Other destinations: use existing name
    return this._currentTarget.name || "Destination";
  }

  private _showArrivalMessage(): void {
    if (!this._distanceUI) return;

    this._distanceUI.innerHTML = `
      <div style="font-weight:700;font-size:16px;">
        Destination Reached
      </div>
    `;
  }

  /* ---------------- VISIBILITY ---------------- */

  private _showDistanceCalculator(): void {
    if (!this._distanceUI) return;

    this._isVisible = true;
    this._distanceUI.style.display = "block";

    requestAnimationFrame(() => {
      this._distanceUI!.style.opacity = "1";
      this._distanceUI!.style.transform =
        "translateX(-50%) translateY(0)";
    });
  }

  private _hideDistanceCalculator(): void {
    if (!this._distanceUI) return;

    this._isVisible = false;
    this._distanceUI.style.opacity = "0";
    this._distanceUI.style.transform =
      "translateX(-50%) translateY(10px)";

    setTimeout(() => {
      if (this._distanceUI) this._distanceUI.style.display = "none";
    }, 300);
  }

  /* ---------------- CANCEL NAVIGATION ---------------- */

  private _cancelNavigation(): void {
    try {
      const zcomp = (this as any).getZComponentInstance?.() ||
        (this.contextManager as any).zComponent ||
        (window as any).ZComponentInstance;

      if (zcomp) {
        const nav = zcomp.nodes?.NavigationRoute as any;
        if (nav?.visible) {
          nav.visible.value = false;
        }
      }
    } catch (e) {
      console.warn("[DistanceCalculator] Error hiding NavigationRoute:", e);
    }

    this.clearTarget();
    window.dispatchEvent(new CustomEvent("navigation-cancelled"));
  }

  /* ---------------- PUBLIC API ---------------- */

  public setTarget(destinationId: string): void {
    // Use imported destinations from src/data/destinations + dynamic user destination
    const allDestinations: Destination[] = [
      ...distanceDestinations,
      getDynamicUserDestination()
    ];

    let destination = allDestinations.find(d => d.id === destinationId);

    // If not found, create a dynamic destination for shops/saved locations
    if (!destination) {
      // Shop target (uses globalX/Y/Z)
      if (destinationId === "97a4cddb4e9949ff98569f09a8fb2e15" || destinationId.startsWith("shop-")) {
        destination = {
          id: destinationId,
          name: (window as any).globalShopName || "Shop",
          category: "Shop",
          position: () => [
            (window as any).globalX ?? 0,
            (window as any).globalY ?? 0,
            (window as any).globalZ ?? 0
          ]
        };
      }
      // Saved location target (uses globalX/Y/Z)
      else if (destinationId === "5a19ccf31df544259dfe3afaf3a98a6e") {
        destination = {
          id: destinationId,
          name: (window as any).globalSavedPointName || "Saved Location",
          category: "Saved",
          position: () => [
            (window as any).globalX ?? 0,
            (window as any).globalY ?? 0,
            (window as any).globalZ ?? 0
          ]
        };
      }
      // Room target (uses globalX/Y/Z, set by _navigateToShop → _activateNavigationLayer)
      else if (destinationId.startsWith("room-")) {
        destination = {
          id: destinationId,
          name: (window as any).globalShopName || "Room",
          category: "Room",
          position: () => [
            (window as any).globalX ?? 0,
            (window as any).globalY ?? 0,
            (window as any).globalZ ?? 0
          ]
        };
      }
    }

    if (!destination) return;

    // clear previous arrival state
    if (this._arrivalTimeout) {
      clearTimeout(this._arrivalTimeout);
      this._arrivalTimeout = null;
    }

    this._currentTarget = destination;
    this._offerAnimationPlayed = null; // Force update on next frame

    // reset UI so old "Destination Reached" never leaks
    this._resetToDistanceUI();

    this._showDistanceCalculator();
  }

  public clearTarget(): void {
    this._currentTarget = null;
    this._offerAnimationPlayed = null;
    this._updateOfferAnimationState(false); // Turn off offers
    this._hideDistanceCalculator();
  }

  public updateUIPosition(side: 'left' | 'right'): void {
    if (!this._distanceUI) return;

    console.log(`🔄 Updating DistanceCalculator UI position to: ${side}`);

    if (side === 'left') {
      this._distanceUI.style.left = '16px';
      this._distanceUI.style.right = 'auto';
      this._distanceUI.style.transform = 'translateY(10px)';
    } else {
      this._distanceUI.style.left = '50%';
      this._distanceUI.style.right = 'auto';
      this._distanceUI.style.transform = 'translateX(-50%) translateY(10px)';
    }

    console.log(`✅ DistanceCalculator UI position updated to: ${side}`);
  }
}
