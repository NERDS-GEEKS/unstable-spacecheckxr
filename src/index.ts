import { setPreferWebXRCamera } from "@zappar/zappar";
setPreferWebXRCamera(true);

import { initialize, useCamera } from "@zcomponent/three";
import { useRenderer } from "@zcomponent/three/lib/context";
import Scene from "../Scene.zcomp";
import { started } from "@zcomponent/core";
import { isEnabled } from "./data/featureFlags";

// ── Conditional imports (only used when feature flag is Y) ──
import { initializeAuth } from "./auth/auth";
import wsClient from "./websocket/WebSocketClient";
import { supabase } from "./data/supabaseClient";
import { initComplaintUI } from "./components/ComplaintUI";
import { initSnapshotUI, installFrameCache } from "./components/SnapshotUI";
import { initFABMenu } from "./components/FABMenu";
import { initChatBot } from "./bot/ChatBotUI";

// ── PJ imports (always loaded) ──
import { initPoisJourneyUI, installPJFrameCache } from "./components/PoisJourneyUI";
import { resetPoisJourneyManager } from "./components/PoisJourneyManager";
import { initPJLogin, touchPJLastActivityThrottled } from "./auth/pjLogin";
import { initPJProfileUI } from "./Profile";
import { syncPjUserNavNodeThrottled } from "./data/pjNavnodesSync";

console.log("Index.ts is running");

// ────────────────────────────────────────────────
// CAPTURE INITIAL COORDINATES ON LOGIN
// ────────────────────────────────────────────────
let hasCaptuedInitialCoords = false;

async function captureInitialCoordinates(x: number, y: number, z: number): Promise<void> {
  if (!isEnabled("INITIAL_COORDS_CAPTURE")) return;
  if (hasCaptuedInitialCoords) return;

  const appUser = (window as any).APP_USER;
  if (!appUser?.email) {
    console.warn("⚠️ Cannot capture coordinates: User not logged in");
    return;
  }

  try {
    console.log("📍 Capturing initial coordinates for user:", appUser.email);

    const userId = appUser.userId || (window as any).APP_USER_DB_ID;
    if (!userId) {
      console.warn("⚠️ Cannot capture coordinates: User DB ID not available yet");
      return;
    }

    const { error } = await supabase
      .from('ar_ropin_navnode')
      .insert({
        saved_point_name: appUser.name || "User",
        user_id: userId,
        pos_x: x,
        pos_y: y,
        pos_z: z,
      });

    if (!error) {
      hasCaptuedInitialCoords = true;
      console.log("✅ Initial coordinates saved to ar_ropin_navnode:", { email: appUser.email, x, y, z });
    } else {
      console.warn("⚠️ Failed to save initial coordinates:", error.message);
    }
  } catch (error) {
    console.error("❌ Error capturing initial coordinates:", error);
  }
}

// ────────────────────────────────────────────────
// SHARED CAMERA WORLD POSITION (FOR UI / SEARCH / SAVE)
// ────────────────────────────────────────────────
(window as any).cameraWorldPos = {
  x: 0,
  y: 0,
  z: 0,
};

// ────────────────────────────────────────────────
// START SPATIAL EXPERIENCE
// ────────────────────────────────────────────────
const main = () => {
  const launchBtn = document.getElementById("launchButton");
  if (!launchBtn) {
    console.error("Critical: Launch button not found!");
    return;
  }

  const { contextManager } = initialize(Scene, {}, {
    launchButton: launchBtn as HTMLElement
  });

  // ────────────────────────────────────────────────
  // STATUS DISPLAY (hidden debug panel)
  // ────────────────────────────────────────────────
  function createStatusDisplay() {
    const container = document.createElement("div");
    container.id = "user-status-display";
    container.style.cssText = `
      position: fixed;
      top: 12px;
      left: 12px;
      background: rgba(0,0,0,0.65);
      color: white;
      padding: 12px 16px;
      display: none !important;
      border-radius: 12px;
      font-family: monospace;
      font-size: 13px;
      z-index: 9998;
      backdrop-filter: blur(6px);
      border: 1px solid rgba(255,255,255,0.12);
      min-width: 260px;
      pointer-events: none;
    `;
    document.body.appendChild(container);
    return container;
  }

  function updateStatusDisplay(container: HTMLElement) {
    const appUser = (window as any).APP_USER;
    const cam = (window as any).cameraWorldPos;

    container.innerHTML = `
      <div style="margin-bottom:6px; font-weight:bold; color:#a5b4fc;">
        Camera World Position
      </div>
      <div>
        X: ${cam.x.toFixed(3)}<br/>
        Y: ${cam.y.toFixed(3)}<br/>
        Z: ${cam.z.toFixed(3)}
      </div>
      <hr style="margin:8px 0; opacity:.2"/>
      <div>
        <strong>User:</strong><br/>
        ${appUser ? `${appUser.name} (${appUser.email})` : "Not logged in"}
      </div>
    `;
  }

  // ────────────────────────────────────────────────
  // HIDE UI INITIALLY / FEATURE-GATED ELEMENTS
  // ────────────────────────────────────────────────
  const hideUIInitially = () => {
    const searchFAB = document.querySelector('#nav-search-fab') as HTMLElement;
    if (searchFAB) {
      searchFAB.style.display = 'none';
      console.log('[Init] Search FAB hidden');
    }
    
    const spatialApp = document.querySelector('#spatial-app') as HTMLElement;
    if (spatialApp) spatialApp.style.display = 'none';
  };
  
  hideUIInitially();
  setTimeout(hideUIInitially, 100);

  // Force-hide search FAB via CSS if destination search is disabled
  // (DestinationSearchUI is a scene component that dynamically injects the FAB)
  if (!isEnabled("DESTINATION_SEARCH")) {
    const hideStyle = document.createElement("style");
    hideStyle.id = "pj-hide-disabled-features";
    hideStyle.textContent = `
      #nav-search-fab,
      #spatial-app,
      #expandable-search-container,
      #floating-search-icon,
      .position-menu { display: none !important; }
    `;
    document.head.appendChild(hideStyle);
    console.log("[Init] Destination search UI force-hidden via CSS");
  }

  // ────────────────────────────────────────────────
  // MAIN FLOW
  // ────────────────────────────────────────────────
  started(contextManager)
    .then(async () => {
      const statusDisplay = createStatusDisplay();
      updateStatusDisplay(statusDisplay);

      window.addEventListener("camera-position-updated", () =>
        updateStatusDisplay(statusDisplay)
      );

      // ═══════════════════════════════════════════
      // AUTH — Use PJ Login or legacy auth based on flags
      // ═══════════════════════════════════════════
      if (isEnabled("POIS_JOURNEY")) {
        const loggedIn = await initPJLogin();
        console.log("[Init] PJ Login complete", loggedIn ? "session valid" : "awaiting login");
        if (loggedIn && (window as any).APP_USER?.email) {
          initPJProfileUI();
          console.log("[Init] PJ Profile UI initialized");
        }
      } else {
        await initializeAuth();

        if (isEnabled("WEBSOCKET") && (window as any).APP_USER?.email) {
          wsClient.connect((window as any).APP_USER.email);
          wsClient.setUser(
            (window as any).APP_USER.email,
            (window as any).APP_USER.name
          );
        }
      }

      document.body.classList.add("zcomponent-launched");

      // ═══════════════════════════════════════════
      // FEATURE-FLAGGED UI COMPONENTS
      // ═══════════════════════════════════════════
      if (isEnabled("DESTINATION_SEARCH")) {
        const searchFAB = document.querySelector('#nav-search-fab') as HTMLElement;
        if (searchFAB) {
          searchFAB.style.display = '';
          console.log('[Init] Search FAB displayed');
        }
      }

      if (isEnabled("COMPLAINT_UI")) {
        initComplaintUI();
        console.log("[Init] Complaint UI initialized");
      }

      if (isEnabled("SNAPSHOT_UI")) {
        initSnapshotUI();
        console.log("[Init] Snapshot UI initialized");
      }

      if (isEnabled("FAB_MENU")) {
        initFABMenu();
        console.log("[Init] FAB Menu initialized");
      }

      if (isEnabled("CHATBOT")) {
        // Store zcomp globally so the chatbot can access it for navigation
        try {
          const dc = (window as any).DistanceCalculator;
          if (dc && typeof dc.getZComponentInstance === "function") {
            const zcomp = dc.getZComponentInstance();
            if (zcomp) {
              (window as any).ZComponentInstance = zcomp;
              console.log("[Init] ZComponentInstance stored globally from DistanceCalculator");
            }
          }
        } catch (e) {
          console.warn("[Init] Could not store ZComponentInstance:", e);
        }

        initChatBot();
        console.log("[Init] ChatBot initialized");
      }

      // ═══════════════════════════════════════════
      // POIS JOURNEY — Progressive POI Tour
      // ═══════════════════════════════════════════
      if (isEnabled("POIS_JOURNEY")) {
        const startPoisJourneyForCurrentUser = async () => {
          if (!(window as any).APP_USER?.email) return;

          const pjUI = initPoisJourneyUI();
          const pjMgr = resetPoisJourneyManager();

          await pjMgr.loadPois();
          if (pjMgr.totalCount > 0) {
            void pjUI.beginJourneyFlow();
            console.log(`[Init] POIs Journey ready — ${pjMgr.totalCount} POIs loaded`);
          } else {
            console.log("[Init] No PJ POIs found — journey feature disabled");
          }
        };

        if ((window as any).APP_USER?.email) {
          void startPoisJourneyForCurrentUser();
        }

        window.addEventListener("pj-user-login", () => {
          initPJProfileUI();
          void startPoisJourneyForCurrentUser();
        });

        // Helper to play the DynamicPois0 animation clip
        const playDynamicPoisClip = () => {
          try {
            const dc = (window as any).DistanceCalculator;
            const zcomp = dc?.getZComponentInstance?.() ?? (window as any).ZComponentInstance;
            if (!zcomp?.animation?.layers?.POI) {
              console.warn("[PJ] POI animation layer not found");
              return;
            }
            const poiLayer = zcomp.animation.layers.POI;
            if (poiLayer.clips?.DynamicPois0) {
              poiLayer.clips.DynamicPois0.play();
              console.log("[PJ] ✅ DynamicPois0 animation clip PLAYED");
            } else {
              console.warn("[PJ] DynamicPois0 clip not found in POI layer");
            }
          } catch (e) {
            console.warn("[PJ] Could not play DynamicPois0 clip:", e);
          }
        };

        // Store zcomp globally on journey start (needed for animation clips)
        const storeZComponentRef = () => {
          try {
            const dc = (window as any).DistanceCalculator;
            if (dc && typeof dc.getZComponentInstance === "function") {
              const zcomp = dc.getZComponentInstance();
              if (zcomp) {
                (window as any).ZComponentInstance = zcomp;
                console.log("[PJ] ZComponentInstance stored globally");
              }
            }
          } catch (e) { /* silent */ }
        };

        // On journey start → play DynamicPois0 clip
        window.addEventListener("pj-journey-started", () => {
          storeZComponentRef();
          // Small delay to ensure the global coords have been set first
          setTimeout(playDynamicPoisClip, 200);
        });

        // On POI advance → re-play the clip for the new POI
        window.addEventListener("pj-poi-advanced", () => {
          setTimeout(playDynamicPoisClip, 200);
        });

        // On journey complete → stop the clip
        window.addEventListener("pj-journey-complete", () => {
          try {
            const dc = (window as any).DistanceCalculator;
            const zcomp = dc?.getZComponentInstance?.() ?? (window as any).ZComponentInstance;
            if (zcomp?.animation?.layers?.POI?.clips?.DynamicPois0) {
              zcomp.animation.layers.POI.clips.DynamicPois0.stop();
              console.log("[PJ] DynamicPois0 animation clip STOPPED");
            }
          } catch (e) { /* silent */ }
        });
      }

      // Camera
      const cameraObservable = useCamera(contextManager);
      const camera = cameraObservable.value;

      if (!camera) {
        console.error("Camera not available yet");
        return;
      }

      console.log("Camera acquired");
      (window as any).__sceneCamera = camera;

      // Store renderer + camera for on-demand re-render screenshots
      const rendererObservable = useRenderer(contextManager);

      const tryInstallFrameCache = () => {
        const r = (rendererObservable as any).value ?? rendererObservable;
        const sceneObj = camera?.parent?.parent ?? camera?.parent ?? null;
        if (r && typeof r.render === "function" && camera) {
          if (isEnabled("SNAPSHOT_UI")) {
            installFrameCache(r, sceneObj, camera);
          }
          if (isEnabled("POIS_JOURNEY")) {
            installPJFrameCache(r, sceneObj, camera);
          }
        } else {
          setTimeout(tryInstallFrameCache, 100);
        }
      };
      tryInstallFrameCache();

      // ────────────────────────────────────────────────
      // POSITION UPDATE LOOP
      // ────────────────────────────────────────────────
      const updatePositionLoop = async () => {
        try {
          if (!(window as any).APP_USER?.email) {
            requestAnimationFrame(updatePositionLoop);
            return;
          }

          if (isEnabled("POIS_JOURNEY")) {
            touchPJLastActivityThrottled();
          }

          const worldPos = camera.position;

          // 🔥 UPDATE SHARED CAMERA POSITION
          const camPos = (window as any).cameraWorldPos;
          camPos.x = Number(worldPos.x.toFixed(4));
          camPos.y = Number(worldPos.y.toFixed(4));
          camPos.z = Number(worldPos.z.toFixed(4));

          // 📍 Capture initial coordinates on first valid position after login
          if (isEnabled("INITIAL_COORDS_CAPTURE")) {
            if (!hasCaptuedInitialCoords && (camPos.x !== 0 || camPos.y !== 0 || camPos.z !== 0)) {
              captureInitialCoordinates(camPos.x, camPos.y, camPos.z);
            }
          }

          window.dispatchEvent(
            new CustomEvent("camera-position-updated", {
              detail: { ...camPos }
            })
          );

          if (isEnabled("POIS_JOURNEY")) {
            syncPjUserNavNodeThrottled(camPos.x, camPos.y, camPos.z);
          }

          // WebSocket broadcast
          if (isEnabled("WEBSOCKET")) {
            wsClient.sendPositionUpdate(
              camPos.x,
              camPos.y,
              camPos.z,
              1
            );
          }

        } catch (e: any) {
          console.error("Position loop error:", e);
        }

        requestAnimationFrame(updatePositionLoop);
      };

      requestAnimationFrame(updatePositionLoop);
    })
    .catch((err: any) => console.error("Startup error:", err));
};

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", main);
} else {
  main();
}
