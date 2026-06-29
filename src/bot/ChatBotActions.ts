// ═══════════════════════════════════════════════════════════════
// ChatBot Actions — navigates using the SAME zcomp animation
// system as DestinationSearchUI._activateNavigationLayer
// ═══════════════════════════════════════════════════════════════

import type { PlaceInfo } from "./DBContext";
import { getDBContext } from "./DBContext";
import { layerClipMap } from "../data/destinations-data";

export type ActionType =
  | "navigate"
  | "navigate_nearest"
  | "search"
  | "info"
  | "list_destinations"
  | "open_people"
  | "navigate_person"
  | "open_camera"
  | "open_feedback"
  | "open_whatsapp"
  | "cancel_navigation"
  | "none";

export interface ActionPayload {
  action: ActionType;
  target?: string;
  query?: string;
  position?: [number, number, number];
}

export interface ActionResult {
  success: boolean;
  message: string;
}

function getZComp(): any {
  const cached = (window as any).ZComponentInstance;
  if (cached) return cached;

  // DistanceCalculator is stored on window in its constructor (very early).
  // After the scene has started we can call its inherited
  // getZComponentInstance() — TypeScript "protected" is compile-time only.
  const dc = (window as any).DistanceCalculator;
  if (dc) {
    let zcomp: any = null;

    // Attempt 1: direct Component method
    try {
      if (typeof dc.getZComponentInstance === "function") {
        zcomp = dc.getZComponentInstance();
      }
    } catch {}

    // Attempt 2: contextManager.zComponent (used inside DistanceCalculator itself)
    if (!zcomp) {
      try { zcomp = (dc as any).contextManager?.zComponent; } catch {}
    }

    if (zcomp) {
      (window as any).ZComponentInstance = zcomp;
      console.log("[BotAction] Acquired zcomp via DistanceCalculator fallback");
      return zcomp;
    }
  }

  console.error("[BotAction] All zcomp sources exhausted — no ZComponentInstance available");
  return null;
}

function switchSpatialMode(mode: "people" | "explore" | "places"): void {
  const people = document.querySelector("#people-content") as HTMLElement;
  const explore = document.querySelector("#explore-content") as HTMLElement;
  const places = document.querySelector("#places-content") as HTMLElement;

  [people, explore, places].forEach(el => {
    if (el) {
      el.classList.add("hidden");
      el.classList.remove("animate-float-in");
    }
  });

  const active = mode === "people" ? people : mode === "places" ? places : explore;
  if (active) {
    active.classList.remove("hidden");
    active.classList.add("animate-float-in");
  }

  const tabs = document.querySelectorAll(".mode-tab");
  tabs.forEach(tab => {
    const isActive = (tab as HTMLElement).id === `mode-${mode}`;
    tab.classList.toggle("active", isActive);
  });
}

// ─────────────────────────────────────────────────
// Core navigation — mirrors _activateNavigationLayer
// and _navigateToShop exactly, using the zcomp directly.
// No dependency on DestinationSearchUI._destinations.
// ─────────────────────────────────────────────────

async function navigateToPlace(place: PlaceInfo): Promise<ActionResult> {
  const [x, y, z] = place.position;
  const zcomp = getZComp();

  if (!zcomp) {
    console.error("[BotAction] zcomp not available — cannot navigate");
    return { success: false, message: "Navigation system not ready yet. Please try again." };
  }

  // ── Step 1: Set globals (same as _navigateToShop) ──
  (window as any).globalShopId = place.id;
  (window as any).globalShopName = place.name;
  (window as any).globalX = x;
  (window as any).globalY = y;
  (window as any).globalZ = z;

  // ── Step 2: Dispatch events (same as _navigateToShop) ──
  window.dispatchEvent(new CustomEvent("shop-navigation-changed", {
    detail: { shopId: place.id, shopName: place.name, x, y, z },
  }));
  window.dispatchEvent(new CustomEvent("global-coords-changed"));

  // ── Step 3: Move runtime destination mover ──
  try {
    const mover = (window as any).RuntimeDestinationMover;
    if (mover?.moveTo) mover.moveTo(x, y, z);
  } catch {}

  // ── Step 4: Play POI clip (same as _activateNavigationLayer) ──
  // This sets `destinationNode` on NavigationRoute so the path renders
  try {
    const poiLayer = zcomp.animation.layers.POI;
    const clipName = layerClipMap[place.id] || place.clipName || "DynamicPois0";
    if (poiLayer?.clips?.[clipName]) {
      poiLayer.clips[clipName].play();
      console.log(`[BotAction] Played POI clip: "${clipName}"`);
    } else {
      // Try DynamicPois0 as ultimate fallback
      if (poiLayer?.clips?.["DynamicPois0"]) {
        poiLayer.clips["DynamicPois0"].play();
        console.log(`[BotAction] Played fallback clip: "DynamicPois0"`);
      }
    }
  } catch (e) {
    console.warn("[BotAction] clip error:", e);
  }

  // ── Step 5: Show NavigationRoute (same as _activateNavigationLayer) ──
  try {
    const nav = zcomp.nodes.NavigationRoute as any;
    if (nav?.visible) {
      nav.visible.value = true;
    }
  } catch {}

  // ── Step 5.5: Wait for route curve to be calculated by distanceroute.ts ──
  await new Promise(resolve => setTimeout(resolve, 300));

  // ── Step 6: Notify DistanceCalculator (same as _notifyDistanceCalculator) ──
  try {
    let dc = zcomp.nodes.DistanceCalculator as any;
    if (!dc) dc = (window as any).DistanceCalculator;
    if (dc?.setTarget) {
      dc.setTarget(place.id);
    }
  } catch {}

  // ── Step 7: Close spatial panel if open ──
  try {
    const panel = document.querySelector("#spatial-app") as HTMLElement;
    const fab = document.querySelector("#nav-search-fab") as HTMLElement;
    if (panel && !panel.classList.contains("hidden")) {
      panel.classList.add("hidden");
      if (fab) fab.classList.remove("hidden");
    }
  } catch {}

  console.log(`[BotAction] Navigate → "${place.name}" at [${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}]`);

  return {
    success: true,
    message: `Navigating to ${place.name}. Follow the AR route!`,
  };
}

// ─────────────────────────────────────────────────
// Find a place from context data
// ─────────────────────────────────────────────────

function findPlace(places: PlaceInfo[], target: string): PlaceInfo | undefined {
  const lower = target.toLowerCase();
  return (
    places.find(p => p.id === target) ??
    places.find(p => p.name.toLowerCase() === lower) ??
    places.find(p => p.name.toLowerCase().includes(lower)) ??
    places.find(p => p.category.toLowerCase().includes(lower))
  );
}

// ─────────────────────────────────────────────────
// Execute any action
// ─────────────────────────────────────────────────

export async function executeAction(payload: ActionPayload): Promise<ActionResult> {
  const ctx = await getDBContext();

  switch (payload.action) {
    case "navigate": {
      if (!payload.target) {
        return { success: false, message: "No destination specified." };
      }

      // Find from our DB context (ar_ropin_pois + static destinations)
      const place = findPlace(ctx.places, payload.target);
      if (place) return navigateToPlace(place);

      // AI gave position but name didn't match context data
      if (payload.position) {
        return navigateToPlace({
          id: "custom",
          name: payload.target,
          category: "Custom",
          description: "",
          position: payload.position,
          clipName: "DynamicPois0",
          distanceFromUser: null,
          source: "dynamic",
        });
      }

      return {
        success: false,
        message: `Could not find "${payload.target}". Try "show all places" to see what's available.`,
      };
    }

    case "navigate_nearest": {
      const keyword = (payload.target || "").toLowerCase();
      let candidates = ctx.places;
      if (keyword) {
        candidates = ctx.places.filter(
          p =>
            p.name.toLowerCase().includes(keyword) ||
            p.category.toLowerCase().includes(keyword) ||
            p.description.toLowerCase().includes(keyword)
        );
      }
      if (candidates.length === 0) {
        return { success: false, message: `No places found matching "${payload.target}".` };
      }
      const nearest = candidates.reduce((a, b) =>
        (a.distanceFromUser ?? 999) < (b.distanceFromUser ?? 999) ? a : b
      );
      return navigateToPlace(nearest);
    }

    case "search": {
      const panel = document.querySelector("#spatial-app") as HTMLElement;
      const fab = document.querySelector("#nav-search-fab") as HTMLElement;
      if (panel) {
        panel.classList.remove("hidden");
        if (fab) fab.classList.add("hidden");
      }
      setTimeout(() => {
        switchSpatialMode("explore");
      }, 100);
      if (payload.query) {
        setTimeout(() => {
          const input = document.querySelector("#explore-search-input") as HTMLInputElement;
          if (input) {
            input.value = payload.query!;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.focus();
          }
        }, 300);
      }
      return { success: true, message: "Search panel opened." };
    }

    case "info": {
      if (!payload.target) {
        return { success: false, message: "Which place do you want info about?" };
      }
      const place = findPlace(ctx.places, payload.target);
      if (!place) {
        return { success: false, message: `Could not find "${payload.target}".` };
      }
      const dist = place.distanceFromUser?.toFixed(1) ?? "unknown";
      return {
        success: true,
        message:
          `**${place.name}** (${place.category})\n` +
          (place.description ? `${place.description}\n` : "") +
          `Distance: ${dist} units from you`,
      };
    }

    case "list_destinations": {
      const sorted = [...ctx.places].sort(
        (a, b) => (a.distanceFromUser ?? 999) - (b.distanceFromUser ?? 999)
      );
      const lines = sorted.map(
        (p, i) =>
          `${i + 1}. **${p.name}** (${p.category}) — ${p.distanceFromUser?.toFixed(1) ?? "?"} units away`
      );
      return {
        success: true,
        message: `Here are all available places:\n${lines.join("\n")}`,
      };
    }

    case "open_people": {
      const panel = document.querySelector("#spatial-app") as HTMLElement;
      const fab = document.querySelector("#nav-search-fab") as HTMLElement;
      if (panel) {
        panel.classList.remove("hidden");
        if (fab) fab.classList.add("hidden");
      }
      setTimeout(() => {
        switchSpatialMode("people");
      }, 200);
      return { success: true, message: "People panel opened." };
    }

    case "navigate_person": {
      const user = window.selectedUser;
      if (!user?.position) {
        return {
          success: false,
          message: "No connected person to navigate to. Open People to connect with someone first.",
        };
      }
      const zcomp = getZComp();
      (window as any).globalX = user.position.x;
      (window as any).globalY = user.position.y;
      (window as any).globalZ = user.position.z;
      window.dispatchEvent(new CustomEvent("global-coords-changed"));

      if (zcomp) {
        try {
          const poiLayer = zcomp.animation?.layers?.POI;
          if (poiLayer?.clips?.["Destination"]) poiLayer.clips["Destination"].play();
          const nav = zcomp.nodes?.NavigationRoute as any;
          if (nav?.visible) nav.visible.value = true;
        } catch {}
        try {
          let dc = zcomp.nodes?.DistanceCalculator as any ?? (window as any).DistanceCalculator;
          if (dc?.setTarget) dc.setTarget("5389fd36a79640a0a1bd31f8c8bcd31e");
        } catch {}
      }
      return { success: true, message: `Navigating to ${user.name}. Follow the AR route!` };
    }

    case "open_camera": {
      window.dispatchEvent(new CustomEvent("fab-camera-click"));
      return { success: true, message: "Camera opened! Take your snapshot." };
    }

    case "open_feedback": {
      window.dispatchEvent(new CustomEvent("fab-feedback-click"));
      return { success: true, message: "Feedback form opened." };
    }

    case "open_whatsapp": {
      window.dispatchEvent(new CustomEvent("fab-whatsapp-click"));
      return { success: true, message: "Opening WhatsApp support." };
    }

    case "cancel_navigation": {
      const zcomp = getZComp();
      if (zcomp) {
        try {
          const nav = zcomp.nodes?.NavigationRoute as any;
          if (nav?.visible) nav.visible.value = false;
        } catch {}
        try {
          let dc = zcomp.nodes?.DistanceCalculator as any ?? (window as any).DistanceCalculator;
          if (dc?.clearTarget) dc.clearTarget();
        } catch {}
      }
      (window as any).globalX = 0;
      (window as any).globalY = 0;
      (window as any).globalZ = 0;
      (window as any).globalShopId = "";
      (window as any).globalShopName = "";
      window.dispatchEvent(new CustomEvent("navigation-cancelled"));
      window.dispatchEvent(new CustomEvent("global-coords-changed"));
      return { success: true, message: "Navigation cancelled." };
    }

    case "none":
    default:
      return { success: true, message: "" };
  }
}
