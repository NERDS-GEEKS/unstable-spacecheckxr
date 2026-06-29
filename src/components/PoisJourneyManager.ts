// ═══════════════════════════════════════════════════════════════
// POIS JOURNEY MANAGER — Supabase `pj_*` tables only (pj_pois, pj_journeys, pj_journey_reviews)
// State machine for the progressive POI tour:
//   Load POIs → Navigate to first → Arrive → Snapshot+Review → Next → … → Complete
// ═══════════════════════════════════════════════════════════════

import { normalizePJEmail } from "../auth/pjLogin";
import { supabase } from "../data/supabaseClient";
import { getPjOwner } from "../data/featureFlags";

// ─────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────
export interface PJPoi {
  id: string;
  poi_name: string;
  description: string | null;
  pos_x: number;
  pos_y: number;
  pos_z: number;
  sort_order: number;
}

export type JourneyStatus = "idle" | "navigating" | "reviewing" | "completed";

export interface JourneyState {
  journeyId: string | null;
  pois: PJPoi[];
  currentIndex: number;
  status: JourneyStatus;
  startedAt: Date | null;
  completedAt: Date | null;
}

interface PendingJourneyRow {
  id: string;
  completed_pois: number;
  started_at: string | null;
}

// ─────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────
const ARRIVAL_DISTANCE = 1.0; // meters (100 cm) — triggers review popup
const DISTANCE_CHECK_INTERVAL = 200; // ms between distance checks

// ─────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────
function getUser(): { name: string; email: string } | null {
  const u = (window as any).APP_USER;
  if (!u?.email) return null;
  return {
    name: u.name || u.email,
    email: normalizePJEmail(u.email),
  };
}

function getCameraPos(): { x: number; y: number; z: number } {
  const c = (window as any).cameraWorldPos;
  return {
    x: Number(c?.x ?? 0),
    y: Number(c?.y ?? 0),
    z: Number(c?.z ?? 0),
  };
}

function distance3D(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number
): number {
  return Math.sqrt(
    (bx - ax) ** 2 +
    (by - ay) ** 2 +
    (bz - az) ** 2
  );
}

// ─────────────────────────────────────────────────
// Manager class
// ─────────────────────────────────────────────────
export class PoisJourneyManager {

  private _state: JourneyState = {
    journeyId: null,
    pois: [],
    currentIndex: 0,
    status: "idle",
    startedAt: null,
    completedAt: null,
  };

  private _distanceCheckTimer: ReturnType<typeof setInterval> | null = null;
  private _currentDistanceToPoi: number = Infinity;
  private _totalDistanceTravelled: number = 0;
  private _lastCamPos: { x: number; y: number; z: number } | null = null;

  // ─────────────────────────────────────────────────
  // Getters
  // ─────────────────────────────────────────────────
  get state(): Readonly<JourneyState> { return this._state; }
  get currentPoi(): PJPoi | null { return this._state.pois[this._state.currentIndex] ?? null; }
  get nextPoi(): PJPoi | null { return this._state.pois[this._state.currentIndex + 1] ?? null; }
  get progress(): number {
    if (this._state.pois.length === 0) return 0;
    return this._state.currentIndex / this._state.pois.length;
  }
  get completedCount(): number { return this._state.currentIndex; }
  get totalCount(): number { return this._state.pois.length; }
  get currentDistance(): number { return this._currentDistanceToPoi; }
  get totalDistanceTravelled(): number { return this._totalDistanceTravelled; }

  // ─────────────────────────────────────────────────
  // Restart / history helpers
  // ─────────────────────────────────────────────────
  async hasCompletedJourneyHistory(): Promise<boolean> {
    const user = getUser();
    if (!user?.email) return false;

    const { data, error } = await supabase
      .from("pj_journeys")
      .select("id")
      .eq("owner", getPjOwner())
      .eq("user_email", user.email)
      .eq("status", "completed")
      .limit(1);

    if (error) {
      console.warn("[PJManager] Failed to check completed history:", error.message);
      return false;
    }

    return Array.isArray(data) && data.length > 0;
  }

  // ─────────────────────────────────────────────────
  // Load POIs from DB
  // ─────────────────────────────────────────────────
  async loadPois(): Promise<PJPoi[]> {
    const { data, error } = await supabase
      .from("pj_pois")
      .select("id, poi_name, description, pos_x, pos_y, pos_z, sort_order")
      .eq("owner", getPjOwner())
      .eq("is_active", true)
      .order("sort_order", { ascending: true });

    if (error) {
      console.error("[PJManager] Failed to load POIs:", error.message);
      return [];
    }

    const pois = (data ?? []) as PJPoi[];
    this._state.pois = pois;
    console.log(`[PJManager] Loaded ${pois.length} active POIs`);
    return pois;
  }

  // ─────────────────────────────────────────────────
  // Start Journey
  // ─────────────────────────────────────────────────
  async startJourney(): Promise<boolean> {
    const user = getUser();
    console.log("[PJManager] startJourney called. User:", user);

    if (!user) {
      console.warn("[PJManager] Cannot start journey — no user logged in");
      return false;
    }

    if (this._state.pois.length === 0) {
      console.log("[PJManager] No POIs cached, loading from DB...");
      await this.loadPois();
    }

    console.log(`[PJManager] POIs available: ${this._state.pois.length}`);

    if (this._state.pois.length === 0) {
      console.warn("[PJManager] No POIs available");
      return false;
    }

    // If there is an in-progress journey, resume it from the current completed count.
    const pendingJourney = await this._getPendingJourneyForUser();
    if (pendingJourney) {
      const nextIndex = Math.min(
        Math.max(Number(pendingJourney.completed_pois || 0), 0),
        Math.max(this._state.pois.length - 1, 0)
      );

      this._stopDistanceMonitor();
      this._currentDistanceToPoi = Infinity;
      this._lastCamPos = null;

      this._state.journeyId = pendingJourney.id;
      this._state.currentIndex = nextIndex;
      this._state.status = "navigating";
      // Elapsed time must reflect this session only — not wall time since the row was first created.
      const sessionStart = new Date();
      this._state.startedAt = sessionStart;
      this._state.completedAt = null;

      await supabase
        .from("pj_journeys")
        .update({ started_at: sessionStart.toISOString() })
        .eq("owner", getPjOwner())
        .eq("id", pendingJourney.id);

      console.log(
        `[PJManager] Resuming pending journey ${pendingJourney.id} from POI ${nextIndex + 1}/${this._state.pois.length}`
      );

      this._navigateToCurrentPoi();
      this._startDistanceMonitor();

      window.dispatchEvent(new CustomEvent("pj-journey-started", {
        detail: {
          journeyId: this._state.journeyId,
          totalPois: this._state.pois.length,
          resumed: true,
          currentIndex: this._state.currentIndex,
        }
      }));
      this._setNavigationActive(true);

      return true;
    }

    // Reset local runtime state before creating a brand-new journey.
    this._stopDistanceMonitor();
    this._currentDistanceToPoi = Infinity;
    this._totalDistanceTravelled = 0;
    this._lastCamPos = null;

    // Create journey record
    console.log("[PJManager] Creating journey record...");
    const { data, error } = await supabase
      .from("pj_journeys")
      .insert({
        owner: getPjOwner(),
        user_email: user.email,
        user_name: user.name,
        total_pois: this._state.pois.length,
        completed_pois: 0,
        status: "in_progress",
      })
      .select("id");

    console.log("[PJManager] Journey insert result:", { data, error });

    if (error || !data?.[0]) {
      console.error("[PJManager] Failed to create journey:", error?.message, "data:", data);
      return false;
    }

    this._state.journeyId = data[0].id;
    this._state.currentIndex = 0;
    this._state.status = "navigating";
    this._state.startedAt = new Date();
    this._state.completedAt = null;
    this._totalDistanceTravelled = 0;
    this._lastCamPos = null;

    console.log(`[PJManager] ✅ Journey started: ${this._state.journeyId}`);

    // Navigate to first POI
    this._navigateToCurrentPoi();
    this._startDistanceMonitor();

    // Notify UI
    window.dispatchEvent(new CustomEvent("pj-journey-started", {
      detail: {
        journeyId: this._state.journeyId,
        totalPois: this._state.pois.length,
        resumed: false,
        currentIndex: this._state.currentIndex,
      }
    }));
    this._setNavigationActive(true);

    return true;
  }

  private async _getPendingJourneyForUser(): Promise<PendingJourneyRow | null> {
    const user = getUser();
    if (!user?.email) return null;

    const { data, error } = await supabase
      .from("pj_journeys")
      .select("id, completed_pois, started_at")
      .eq("owner", getPjOwner())
      .eq("user_email", user.email)
      .eq("status", "in_progress")
      .order("started_at", { ascending: false })
      .limit(1);

    if (error) {
      console.warn("[PJManager] Failed to fetch pending journey:", error.message);
      return null;
    }

    const row = (data?.[0] ?? null) as PendingJourneyRow | null;
    if (!row) return null;

    // If completed count already reached POI count, ignore stale in-progress records.
    if (Number(row.completed_pois || 0) >= this._state.pois.length) return null;
    return row;
  }

  // ─────────────────────────────────────────────────
  // Navigate to current POI
  // ─────────────────────────────────────────────────
  private _navigateToCurrentPoi(): void {
    const poi = this.currentPoi;
    if (!poi) {
      console.warn("[PJManager] _navigateToCurrentPoi: No current POI!");
      return;
    }

    // Set global coordinates for the navigation system
    (window as any).globalX = Number(poi.pos_x);
    (window as any).globalY = Number(poi.pos_y);
    (window as any).globalZ = Number(poi.pos_z);
    (window as any).globalShopId = `room-${poi.id}`;
    (window as any).globalShopName = poi.poi_name;

    console.log(`[PJManager] ✅ Set globalXYZ = (${poi.pos_x}, ${poi.pos_y}, ${poi.pos_z})`);
    console.log(`[PJManager] ✅ Set globalShopId = room-${poi.id}`);
    console.log(`[PJManager] ✅ Dispatching 'global-coords-changed' event`);

    // Fire event for navigation route + POI marker systems
    window.dispatchEvent(new CustomEvent("global-coords-changed"));

    if (this._state.status === "navigating") {
      this._showNavigationPath();
    }

    // Also fire for PJ UI
    window.dispatchEvent(new CustomEvent("pj-navigate-to-poi", {
      detail: {
        poi,
        index: this._state.currentIndex,
        total: this._state.pois.length,
      }
    }));

    console.log(`[PJManager] Navigating to POI ${this._state.currentIndex + 1}/${this._state.pois.length}: "${poi.poi_name}"`);
  }

  // ─────────────────────────────────────────────────
  // Distance monitoring
  // ─────────────────────────────────────────────────
  private _startDistanceMonitor(): void {
    this._stopDistanceMonitor();

    this._distanceCheckTimer = setInterval(() => {
      if (this._state.status !== "navigating") return;

      const poi = this.currentPoi;
      if (!poi) return;

      const cam = getCameraPos();

      // Track total distance travelled
      if (this._lastCamPos) {
        const segDist = distance3D(
          this._lastCamPos.x, this._lastCamPos.y, this._lastCamPos.z,
          cam.x, cam.y, cam.z
        );
        if (segDist > 0.001) { // ignore micro-jitter
          this._totalDistanceTravelled += segDist;
        }
      }
      this._lastCamPos = { ...cam };

      // Check distance to current POI
      this._currentDistanceToPoi = distance3D(
        cam.x, cam.y, cam.z,
        poi.pos_x, poi.pos_y, poi.pos_z
      );

      // Fire distance update event for UI
      window.dispatchEvent(new CustomEvent("pj-distance-update", {
        detail: {
          distance: this._currentDistanceToPoi,
          poi,
          index: this._state.currentIndex,
        }
      }));

      // Check arrival
      if (this._currentDistanceToPoi <= ARRIVAL_DISTANCE) {
        this._onPoiReached();
      }
    }, DISTANCE_CHECK_INTERVAL);
  }

  private _stopDistanceMonitor(): void {
    if (this._distanceCheckTimer) {
      clearInterval(this._distanceCheckTimer);
      this._distanceCheckTimer = null;
    }
  }

  // ─────────────────────────────────────────────────
  // POI Reached — trigger review
  // ─────────────────────────────────────────────────
  private _onPoiReached(): void {
    if (this._state.status !== "navigating") return;

    this._state.status = "reviewing";
    const poi = this.currentPoi!;

    this._hideNavigationPath();

    console.log(`[PJManager] Arrived at POI "${poi.poi_name}" — triggering review`);

    // Fire event for UI to show snapshot + review form
    window.dispatchEvent(new CustomEvent("pj-poi-reached", {
      detail: {
        poi,
        index: this._state.currentIndex,
        total: this._state.pois.length,
        distance: this._currentDistanceToPoi,
      }
    }));
  }

  // ─────────────────────────────────────────────────
  // Submit review (called by UI after user fills form)
  // ─────────────────────────────────────────────────
  async submitReview(data: {
    imageUrl: string;
    imagePath: string;
    videoUrl?: string;
    videoPath?: string;
    durationSeconds?: number;
    reviewText: string;
    rating: number;
    sentiment: "positive" | "negative";
  }): Promise<boolean> {
    const poi = this.currentPoi;
    if (!poi || !this._state.journeyId) return false;

    const hasRecording = Boolean(data.videoUrl && data.videoPath);
    const hasSnapshot = Boolean(data.imageUrl && data.imagePath);
    if (!hasRecording) {
      console.error("[PJManager] Review rejected: 10-second screen recording required");
      return false;
    }
    if (!hasSnapshot) {
      console.error("[PJManager] Review rejected: snapshot required");
      return false;
    }

    const cam = getCameraPos();

    const { error } = await supabase
      .from("pj_journey_reviews")
      .insert({
        owner: getPjOwner(),
        journey_id: this._state.journeyId,
        poi_id: poi.id,
        image_url: data.imageUrl || null,
        image_path: data.imagePath || null,
        video_url: data.videoUrl || null,
        video_path: data.videoPath || null,
        duration_seconds: data.durationSeconds ?? null,
        review_text: data.reviewText || null,
        rating: data.rating,
        sentiment: data.sentiment,
        distance_to_poi: this._currentDistanceToPoi,
        pos_x: cam.x,
        pos_y: cam.y,
        pos_z: cam.z,
      });

    if (error) {
      console.error("[PJManager] Failed to save review:", error.message);
      return false;
    }

    // Update journey progress
    const newCompleted = this._state.currentIndex + 1;
    await supabase
      .from("pj_journeys")
      .update({ completed_pois: newCompleted })
      .eq("owner", getPjOwner())
      .eq("id", this._state.journeyId);

    console.log(`[PJManager] Review saved for POI "${poi.poi_name}" (${newCompleted}/${this._state.pois.length})`);

    // Advance to next POI
    this._advanceToNext();
    return true;
  }

  // ─────────────────────────────────────────────────
  // Skip current POI (no review)
  // ─────────────────────────────────────────────────
  skipCurrentPoi(): void {
    console.log(`[PJManager] Skipping POI "${this.currentPoi?.poi_name}"`);
    this._advanceToNext();
  }

  // ─────────────────────────────────────────────────
  // Advance to next POI or complete
  // ─────────────────────────────────────────────────
  private _advanceToNext(): void {
    const nextIdx = this._state.currentIndex + 1;

    if (nextIdx >= this._state.pois.length) {
      // Journey complete!
      this._completeJourney();
      return;
    }

    this._state.currentIndex = nextIdx;
    this._state.status = "navigating";

    // Navigate to next POI
    this._navigateToCurrentPoi();

    window.dispatchEvent(new CustomEvent("pj-poi-advanced", {
      detail: {
        index: nextIdx,
        total: this._state.pois.length,
        poi: this.currentPoi,
      }
    }));
  }

  // ─────────────────────────────────────────────────
  // Complete journey
  // ─────────────────────────────────────────────────
  private _setNavigationActive(active: boolean): void {
    (window as any).navigationActive = active;
    window.dispatchEvent(new CustomEvent("pj-journey-chrome-sync"));
  }

  private _setNavigationRouteVisible(visible: boolean): void {
    try {
      const zcomp = (window as any).ZComponentInstance
        || (window as any).DistanceCalculator?.getZComponentInstance?.();
      const nav = zcomp?.nodes?.NavigationRoute as { visible?: { value: boolean } } | undefined;
      if (nav?.visible) nav.visible.value = visible;
    } catch {
      /* NavigationRoute may not be ready yet */
    }
  }

  private _hideNavigationPath(): void {
    this._setNavigationActive(false);
    this._setNavigationRouteVisible(false);
    window.dispatchEvent(new CustomEvent("pj-hide-navigation-path"));
  }

  private _showNavigationPath(): void {
    this._setNavigationActive(true);
    this._setNavigationRouteVisible(true);
  }

  private async _completeJourney(): Promise<void> {
    this._state.status = "completed";
    this._state.completedAt = new Date();
    this._stopDistanceMonitor();
    this._setNavigationActive(false);

    // Update DB
    if (this._state.journeyId) {
      await supabase
        .from("pj_journeys")
        .update({
          status: "completed",
          completed_pois: this._state.pois.length,
          completed_at: this._state.completedAt.toISOString(),
        })
        .eq("owner", getPjOwner())
        .eq("id", this._state.journeyId);
    }

    const elapsed = this._state.startedAt
      ? Math.round((this._state.completedAt.getTime() - this._state.startedAt.getTime()) / 1000)
      : 0;

    console.log(`[PJManager] Journey COMPLETED! ${this._state.pois.length} POIs in ${elapsed}s`);

    window.dispatchEvent(new CustomEvent("pj-journey-complete", {
      detail: {
        journeyId: this._state.journeyId,
        totalPois: this._state.pois.length,
        elapsedSeconds: elapsed,
        totalDistance: this._totalDistanceTravelled,
      }
    }));
  }

  // ─────────────────────────────────────────────────
  // Fetch Reviews for PDF Report
  // ─────────────────────────────────────────────────
  async getJourneyReviews(): Promise<any[]> {
    if (!this._state.journeyId) return [];

    // Fetch reviews
    const { data: reviews, error } = await supabase
      .from("pj_journey_reviews")
      .select("*")
      .eq("owner", getPjOwner())
      .eq("journey_id", this._state.journeyId)
      .order("created_at", { ascending: true });

    if (error) {
      console.error("[PJManager] Failed to fetch reviews:", error.message);
      return [];
    }
    if (!reviews || reviews.length === 0) return [];

    // Fetch all POIs to build a name lookup map
    const { data: allPois } = await supabase
      .from("pj_pois")
      .select("id, poi_name")
      .eq("owner", getPjOwner());

    const poiMap = new Map<string, string>();
    if (allPois) {
      for (const p of allPois) {
        poiMap.set(p.id, p.poi_name);
      }
    }

    // Merge POI names into reviews
    return reviews.map((r: any) => ({
      ...r,
      pj_pois: { poi_name: poiMap.get(r.poi_id) || "Unknown" }
    }));
  }

  // ─────────────────────────────────────────────────
  // Cleanup
  // ─────────────────────────────────────────────────
  reset(): void {
    this._stopDistanceMonitor();
    this._state = {
      journeyId: null,
      pois: [],
      currentIndex: 0,
      status: "idle",
      startedAt: null,
      completedAt: null,
    };
    this._currentDistanceToPoi = Infinity;
    this._totalDistanceTravelled = 0;
    this._lastCamPos = null;
  }

  dispose(): void {
    this.reset();
  }
}

// ─────────────────────────────────────────────────
// Singleton
// ─────────────────────────────────────────────────
let _mgr: PoisJourneyManager | null = null;
export function getJourneyManager(): PoisJourneyManager {
  if (!_mgr) _mgr = new PoisJourneyManager();
  return _mgr;
}

export function resetPoisJourneyManager(): PoisJourneyManager {
  if (_mgr) {
    _mgr.reset();
  } else {
    _mgr = new PoisJourneyManager();
  }
  return _mgr;
}

export function disposePoisJourneyManager(): void {
  _mgr?.dispose();
  _mgr = null;
}
