// ═══════════════════════════════════════════════════════════════
// Database Context — loads and caches all navigable data
// for the chatbot's system prompt
// ═══════════════════════════════════════════════════════════════

import { supabase } from "../data/supabaseClient";
import { destinations, layerClipMap } from "../data/destinations-data";

export interface PlaceInfo {
  id: string;
  name: string;
  category: string;
  description: string;
  position: [number, number, number];
  clipName: string;
  distanceFromUser: number | null;
  source: "static" | "dynamic";
}

export interface SavedLocationInfo {
  id: string;
  name: string;
  position: [number, number, number];
}

export interface DBContextSnapshot {
  places: PlaceInfo[];
  savedLocations: SavedLocationInfo[];
  cameraPosition: [number, number, number];
  userName: string | null;
  userEmail: string | null;
}

const CACHE_TTL_MS = 60_000;

let _cache: DBContextSnapshot | null = null;
let _cacheTime = 0;

function getCameraPos(): [number, number, number] {
  const cam = (window as any).cameraWorldPos;
  if (!cam) return [0, 0, 0];
  return [cam.x ?? 0, cam.y ?? 0, cam.z ?? 0];
}

function dist3d(a: [number, number, number], b: [number, number, number]): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function getStaticPlaces(camPos: [number, number, number]): PlaceInfo[] {
  return destinations
    .filter(d => d.category !== "Friend")
    .map(d => {
      const name = typeof d.name === "function" ? d.name() : d.name;
      const pos = d.position() as [number, number, number];
      return {
        id: d.id,
        name,
        category: d.category,
        description: d.description ?? "",
        position: pos,
        clipName: layerClipMap[d.id] || "DynamicPois0",
        distanceFromUser: dist3d(camPos, pos),
        source: "static" as const,
      };
    });
}

async function fetchDynamicPOIs(camPos: [number, number, number]): Promise<PlaceInfo[]> {
  try {
    const { data, error } = await supabase.from("ar_ropin_pois").select("*");
    if (error || !data) return [];

    const seen = new Set<string>();
    const results: PlaceInfo[] = [];

    for (const row of data) {
      const rid = String(row.id);
      if (seen.has(rid)) continue;
      seen.add(rid);

      const pos: [number, number, number] = [
        Number(row.pos_x ?? 0),
        Number(row.pos_y ?? 0),
        Number(row.pos_z ?? 0),
      ];

      results.push({
        id: `room-${rid}`,
        name: row.poi_name || `POI ${rid}`,
        category: row.poi_type || "Uncategorized",
        description: row.description || "",
        position: pos,
        clipName: "DynamicPois0",
        distanceFromUser: dist3d(camPos, pos),
        source: "dynamic",
      });
    }
    return results;
  } catch (e) {
    console.error("[DBContext] Failed to fetch POIs:", e);
    return [];
  }
}

async function fetchSavedLocations(): Promise<SavedLocationInfo[]> {
  try {
    const { data, error } = await supabase
      .from("saved_locations")
      .select("*");
    if (error || !data) return [];

    return data.map((row: any) => ({
      id: String(row.id),
      name: row.saved_point_name || row.node_name || `Location ${row.id}`,
      position: [
        Number(row.pos_x ?? 0),
        Number(row.pos_y ?? 0),
        Number(row.pos_z ?? 0),
      ] as [number, number, number],
    }));
  } catch {
    return [];
  }
}

export async function getDBContext(forceRefresh = false): Promise<DBContextSnapshot> {
  const now = Date.now();
  if (!forceRefresh && _cache && now - _cacheTime < CACHE_TTL_MS) {
    const camPos = getCameraPos();
    _cache.cameraPosition = camPos;
    for (const p of _cache.places) {
      p.distanceFromUser = dist3d(camPos, p.position);
    }
    return _cache;
  }

  const camPos = getCameraPos();
  const [staticPlaces, dynamicPlaces, savedLocations] = await Promise.all([
    Promise.resolve(getStaticPlaces(camPos)),
    fetchDynamicPOIs(camPos),
    fetchSavedLocations(),
  ]);

  const user = (window as any).APP_USER;

  _cache = {
    places: [...staticPlaces, ...dynamicPlaces],
    savedLocations,
    cameraPosition: camPos,
    userName: user?.name ?? null,
    userEmail: user?.email ?? null,
  };
  _cacheTime = now;

  return _cache;
}

export function buildContextPrompt(ctx: DBContextSnapshot): string {
  const sorted = [...ctx.places].sort(
    (a, b) => (a.distanceFromUser ?? 999) - (b.distanceFromUser ?? 999)
  );

  const placeLines = sorted.map(
    (p) =>
      `- "${p.name}" (category: ${p.category}, id: ${p.id}, ` +
      `pos: [${p.position.map((n) => n.toFixed(2)).join(", ")}], ` +
      `distance: ${p.distanceFromUser?.toFixed(2) ?? "?"} units, ` +
      `clip: "${p.clipName}", source: ${p.source})` +
      (p.description ? `\n  Description: ${p.description}` : "")
  );

  const savedLines = ctx.savedLocations.map(
    (s) =>
      `- "${s.name}" (id: ${s.id}, pos: [${s.position.map((n) => n.toFixed(2)).join(", ")}])`
  );

  return [
    `USER: ${ctx.userName ?? "Unknown"} (${ctx.userEmail ?? "not logged in"})`,
    `CAMERA POSITION: [${ctx.cameraPosition.map((n) => n.toFixed(2)).join(", ")}]`,
    "",
    `AVAILABLE PLACES (${sorted.length} total, sorted by distance):`,
    ...placeLines,
    "",
    savedLines.length
      ? `SAVED LOCATIONS (${savedLines.length}):\n${savedLines.join("\n")}`
      : "SAVED LOCATIONS: none",
  ].join("\n");
}
