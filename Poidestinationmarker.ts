import { Component, Behavior, BehaviorConstructorProps, ContextManager, registerBehaviorRunAtDesignTime, useOnBeforeRender } from "@zcomponent/core";
import { Div as Div } from "@zcomponent/html/lib/div";
import { useCamera } from "@zcomponent/three";
import { default as Scene } from "./Scene.zcomp";
import { supabase } from "./src/data/supabaseClient";
import { getPjOwner } from "./src/data/featureFlags";
import {
  Mesh,
  MeshBasicMaterial,
  Group,
  Vector3,
  Object3D,
  Color,
  CircleGeometry,
  RingGeometry,
  CanvasTexture,
  SpriteMaterial,
  Sprite,
} from "three";

// ─────────────────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────────────────

interface RopinPoi {
  id: string;
  poi_name: string;
  pos_x: number;
  pos_y: number;
  pos_z: number;
}

interface MarkerEntry {
  group: Group;
  circleHalo: Mesh;
  circleDot: Mesh;
  labelSprite: Sprite;
  labelTexture: CanvasTexture;
  baseY: number;
  _t: number;
}

interface ConstructionProps {}

// ─────────────────────────────────────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────────────────────────────────────

const SHOW_DISTANCE        = 10;
const HIDE_DISTANCE        = 10;
const CHECK_EVERY_N_FRAMES = 6;

const FLOAT_HEIGHT = 0.20;
const FLOAT_AMP    = 0.018;
const FLOAT_SPEED  = 1.4;
// Ground circle + label layout
const S_CIRCLE_HALO_R = 0.042;
const S_CIRCLE_DOT_R    = 0.010;
const LABEL_Y           = 0.072;
const CIRCLE_GROUND_Y   = -FLOAT_HEIGHT + 0.003;

const C_MARKER_WHITE = new Color(0xffffff);
const C_MARKER_BLUE  = new Color(0x4a90d9);

// ─────────────────────────────────────────────────────────────────────────────
// BEHAVIOUR
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @zbehavior
 * @zparents html/element/div
 **/
export class POIDestinationMarker extends Behavior<Div> {

	protected zcomponent = this.getZComponentInstance(Scene);
	public instance: Div;

	private _poisById: Map<string, RopinPoi> = new Map();
	private _markers: Map<string, MarkerEntry> = new Map();
	private _selectedId: string | null = null;
	private _frame  = 0;
	private _camPos = new Vector3();
	private _selectionListener: (() => void) | null = null;
	/** Single white pin at current navigation target (globalX/Y/Z), like POI markers. */
	private _globalDestEntry: MarkerEntry | null = null;
	private _globalCoordsListener: (() => void) | null = null;
	private _lastGlobalLabel = "";
	private _poiNameById: Map<string, string> = new Map();
	/** True while a PJ/snapshot UI is reading the canvas — keeps the nav pin out of photos. */
	private _hideDestinationPinForSnapshot = false;
	/** Hide white nav pin after user has arrived at the current journey stop. */
	private _hideNavPinAtDestination = false;
	/** POIs already reached this journey — pin stays hidden if coords still point there. */
	private _reachedPoiIds = new Set<string>();

	constructor(contextManager: ContextManager, instance: Div, protected constructorProps: ConstructionProps) {
		super(contextManager, instance);
		this.instance = instance;
		this.instance.element.style.display = "none";

		// POI destination marker is disabled — do not load or show markers
		// To re-enable, uncomment the lines below:
		// this._loadPOIs();
		// this._listenForSelection();
		// this._listenForHide();
		// this._setupLoop();

		this._initWhiteDestinationPin();
	}

	/** White pin at (globalX, globalY, globalZ) — label prefers `pj_pois.poi_name` when targeting a POI (`room-{id}`). */
	private _initWhiteDestinationPin(): void {
		this._globalCoordsListener = () => {
			void this._syncWhiteDestinationPinFromGlobals();
		};

		window.addEventListener("global-coords-changed", this._globalCoordsListener);

		const onBeforeRender = useOnBeforeRender(this.contextManager);
		this.register(onBeforeRender, () => {
			if (this._globalDestEntry?.group.visible) this._animate(this._globalDestEntry);
		});

		queueMicrotask(() => void this._syncWhiteDestinationPinFromGlobals());

		window.addEventListener(
			"pj-snapshot-capture-hide-destination",
			((e: CustomEvent) => {
				this._hideDestinationPinForSnapshot = Boolean(e.detail?.hide);
				this._applyGlobalDestinationPinVisibility();
			}) as EventListener
		);

		window.addEventListener("pj-hide-destination-marker", ((e: CustomEvent) => {
			const poiId = String(e.detail?.poiId ?? "").trim();
			if (poiId) this._reachedPoiIds.add(poiId);
			this._hideNavPinAtDestination = true;
			this._applyGlobalDestinationPinVisibility();
		}) as EventListener);

		window.addEventListener("pj-poi-reached", ((e: CustomEvent) => {
			const poiId = String(e.detail?.poi?.id ?? "").trim();
			if (poiId) this._reachedPoiIds.add(poiId);
			this._hideNavPinAtDestination = true;
			this._applyGlobalDestinationPinVisibility();
		}) as EventListener);

		window.addEventListener("pj-poi-advanced", (() => {
			this._hideNavPinAtDestination = false;
			void this._syncWhiteDestinationPinFromGlobals();
		}) as EventListener);

		window.addEventListener("pj-journey-complete", (() => {
			this._hideNavPinAtDestination = false;
			this._reachedPoiIds.clear();
			this._applyGlobalDestinationPinVisibility();
		}) as EventListener);
	}

	private _currentTargetPoiId(): string {
		const shopId = String((window as any).globalShopId ?? "");
		return shopId.startsWith("room-") ? shopId.slice(5) : "";
	}

	private _shouldHideGlobalDestinationPin(): boolean {
		if (this._hideDestinationPinForSnapshot) return true;
		if (this._hideNavPinAtDestination) return true;
		const poiId = this._currentTargetPoiId();
		return Boolean(poiId && this._reachedPoiIds.has(poiId));
	}

	private _applyGlobalDestinationPinVisibility(): void {
		if (!this._globalDestEntry) return;
		this._globalDestEntry.group.visible = !this._shouldHideGlobalDestinationPin();
	}

	/** Resolve chip text: POI name from `pj_pois` when `globalShopId` is `room-{uuid}`, else `globalShopName`, else fallback. */
	private async _resolveLabelForCurrentTarget(): Promise<string> {
		const w = window as any;
		const shopId = String(w.globalShopId ?? "");
		const fromWindow = String(w.globalShopName ?? "").trim();

		if (shopId.startsWith("room-")) {
			const poiId = shopId.slice(5);
			if (this._poiNameById.has(poiId)) {
				const cached = this._poiNameById.get(poiId)!;
				w.globalShopName = cached;
				return cached;
			}
			try {
				const { data, error } = await supabase
					.from("pj_pois")
					.select("poi_name")
					.eq("owner", getPjOwner())
					.eq("id", poiId)
					.limit(1);
				const row = Array.isArray(data) ? data[0] : null;
				if (!error && row?.poi_name) {
					const n = String(row.poi_name).trim();
					this._poiNameById.set(poiId, n);
					w.globalShopName = n;
					return n;
				}
			} catch (e) {
				console.warn("[POIMarker] Could not load poi_name for marker label:", e);
			}
			if (fromWindow) return fromWindow;
			return "POI";
		}

		if (fromWindow) return fromWindow;
		return "Destination";
	}

	private _replaceMarkerLabel(entry: MarkerEntry, name: string): void {
		entry.group.remove(entry.labelSprite);
		entry.labelTexture.dispose();
		const { sprite, texture } = this._buildLabel(name);
		// sprite.position.set(0, S_OUTER + 0.055, 0);
		entry.group.add(sprite);
		entry.labelSprite = sprite;
		entry.labelTexture = texture;
	}

	private async _syncWhiteDestinationPinFromGlobals(): Promise<void> {
		const x = Number((window as any).globalX ?? 0);
		const y = Number((window as any).globalY ?? 0);
		const z = Number((window as any).globalZ ?? 0);
		if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
		const cam = useCamera(this.contextManager).value;
		if (!cam) return;

		const label = await this._resolveLabelForCurrentTarget();

		const poi: RopinPoi = {
			id: "__white_nav_destination__",
			poi_name: label,
			pos_x: x,
			pos_y: y,
			pos_z: z,
		};

		if (!this._globalDestEntry) {
			const e = this._buildMarker(poi, cam, { white: true });
			if (e) {
				this._globalDestEntry = e;
				this._applyGlobalDestinationPinVisibility();
			}
			this._lastGlobalLabel = label;
			return;
		}

		this._globalDestEntry.baseY = y + FLOAT_HEIGHT;
		this._globalDestEntry.group.position.set(x, y + FLOAT_HEIGHT, z);

		if (label !== this._lastGlobalLabel) {
			this._lastGlobalLabel = label;
			this._replaceMarkerLabel(this._globalDestEntry, label);
		}

		this._applyGlobalDestinationPinVisibility();
	}

	/** Hide marker when POI destination is reached (during POIs Journey) */
	private _listenForHide(): void {
		window.addEventListener("pj-hide-destination-marker", ((e: CustomEvent) => {
			const poiId: string = e.detail?.poiId ?? "";
			if (!poiId) return;

			// Hide marker for this POI
			const entry = this._markers.get(poiId);
			if (entry) {
				entry.group.visible = false;
				console.log(`[POIMarker] Hidden destination marker for POI ${poiId}`);
			}

			// Also clear selection so it doesn't re-show
			if (this._selectedId === poiId) {
				this._selectedId = null;
			}
		}) as EventListener);
	}

	private async _loadPOIs(): Promise<void> {
		try {
			const { data: pjData, error: pjError } = await supabase
				.from("pj_pois")
				.select("id, poi_name, pos_x, pos_y, pos_z");
			if (!pjError) {
				for (const row of (pjData ?? []) as RopinPoi[]) {
					this._poisById.set(row.id, row);
				}
			}

			console.log(`[POIMarker] Loaded ${this._poisById.size} POIs from pj_pois`);
		} catch (e) { console.error("[POIMarker] Load failed:", e); }
	}

	private _listenForSelection(): void {
		this._selectionListener = () => {
			const raw: string = (window as any).globalShopId ?? "";
			const uuid = raw.startsWith("room-") ? raw.slice(5) : raw;
			if (!uuid) { this._hideAll(); return; }
			if (!this._poisById.has(uuid)) { this._hideAll(); return; }
			if (this._selectedId === uuid) return;
			this._hideAll();
			this._selectedId = uuid;
			console.log(`[POIMarker] Selected: "${this._poisById.get(uuid)?.poi_name}" (${uuid})`);
		};
		window.addEventListener("global-coords-changed", this._selectionListener);
	}

	private _setupLoop(): void {
		const onBeforeRender = useOnBeforeRender(this.contextManager);
		this.register(onBeforeRender, () => {
			if (this._selectedId) {
				const entry = this._markers.get(this._selectedId);
				if (entry?.group.visible) this._animate(entry);
			}
			if (++this._frame < CHECK_EVERY_N_FRAMES) return;
			this._frame = 0;
			this._checkDistance();
		});
	}

	private _checkDistance(): void {
		if (!this._selectedId) return;
		const poi = this._poisById.get(this._selectedId);
		if (!poi) return;
		const cam = useCamera(this.contextManager).value;
		if (!cam) return;

		cam.getWorldPosition(this._camPos);
		const dist = Math.sqrt(
			(poi.pos_x - this._camPos.x) ** 2 +
			(poi.pos_y - this._camPos.y) ** 2 +
			(poi.pos_z - this._camPos.z) ** 2
		);

		if (dist <= SHOW_DISTANCE) {
			if (!this._markers.has(poi.id)) {
				const entry = this._buildMarker(poi, cam);
				if (entry) this._markers.set(poi.id, entry);
			}
			const entry = this._markers.get(poi.id);
			if (entry && !entry.group.visible) {
				entry.group.visible = true;
				console.log(`[POIMarker] SHOW "${poi.poi_name}" (${dist.toFixed(1)} m)`);
			}
		} else if (dist > HIDE_DISTANCE) {
			const entry = this._markers.get(poi.id);
			if (entry?.group.visible) {
				entry.group.visible = false;
				console.log(`[POIMarker] HIDE "${poi.poi_name}" (${dist.toFixed(1)} m)`);
			}
		}
	}

	private _hideAll(): void {
		for (const [, entry] of this._markers) entry.group.visible = false;
		this._selectedId = null;
	}

	private _buildMarker(
		poi: RopinPoi,
		cam: Object3D,
		opts?: { white?: boolean }
	): MarkerEntry | null {
		const white = opts?.white === true;
		const circleColor = white ? C_MARKER_WHITE : C_MARKER_BLUE;

		const group = new Group();
		const baseY = poi.pos_y + FLOAT_HEIGHT;
		group.position.set(poi.pos_x, baseY, poi.pos_z);
		group.visible = white;

		// Flat circle on ground (soft ring + solid center dot) — no vertical rod
		const circleHalo = new Mesh(
			new RingGeometry(S_CIRCLE_DOT_R + 0.006, S_CIRCLE_HALO_R, 32),
			new MeshBasicMaterial({
				color: circleColor,
				transparent: false,
				opacity: 1,
				depthWrite: true,
			})
		);
		circleHalo.rotation.x = -Math.PI / 2;
		circleHalo.position.y = CIRCLE_GROUND_Y;
		group.add(circleHalo);

		const circleDot = new Mesh(
			new CircleGeometry(S_CIRCLE_DOT_R, 24),
			new MeshBasicMaterial({
				color: circleColor,
				transparent: false,
				opacity: 1,
				depthWrite: true,
			})
		);
		circleDot.rotation.x = -Math.PI / 2;
		circleDot.position.y = CIRCLE_GROUND_Y + 0.001;
		group.add(circleDot);

		// Label pill (text only, fully opaque)
		const { sprite: labelSprite, texture: labelTexture } = this._buildLabel(poi.poi_name);
		labelSprite.position.set(0, LABEL_Y, 0);
		group.add(labelSprite);

		// Attach to scene
		let placed = false;
		try {
			const root = (this.zcomponent as any).element;
			if (root?.add) { root.add(group); placed = true; }
		} catch (_) {}
		if (!placed) {
			let o: Object3D = cam;
			while (o.parent) o = o.parent;
			o.add(group);
		}

		return { group, circleHalo, circleDot, labelSprite, labelTexture, baseY, _t: Math.random() * Math.PI * 2 };
	}

	// ── Opaque label pill (text only, no leading dot) ───────────────────────

	private _buildLabel(name: string): { sprite: Sprite; texture: CanvasTexture } {
		const DPR = 3;
		const LH  = 40;
		const R   = LH / 2;

		const FONT = "600 13px -apple-system, 'SF Pro Display', 'Helvetica Neue', sans-serif";
		const padL    = 14;
		const textX   = padL;
		const padR    = 14;

		const measureCv  = document.createElement("canvas");
		const measureCtx = measureCv.getContext("2d")!;
		measureCtx.font  = FONT;
		const textW = measureCtx.measureText(name).width;

		const LW = Math.ceil(textX + textW + padR);

		const cv  = document.createElement("canvas");
		cv.width  = LW * DPR;
		cv.height = LH * DPR;
		const ctx = cv.getContext("2d")!;
		ctx.scale(DPR, DPR);

		// Drop shadow
		ctx.save();
		ctx.shadowColor   = "rgba(0, 0, 0, 0.18)";
		ctx.shadowBlur    = 12;
		ctx.shadowOffsetY = 3;
		_pill(ctx, 2, 2, LW - 4, LH - 4, R);
		ctx.fillStyle = "rgba(255,255,255,0.01)";
		ctx.fill();
		ctx.restore();

		// Solid opaque pill
		_pill(ctx, 0, 0, LW, LH, R);
		ctx.fillStyle = "#ffffff";
		ctx.fill();

		// Subtle border
		_pill(ctx, 0.5, 0.5, LW - 1, LH - 1, R);
		ctx.strokeStyle = "rgba(200, 205, 215, 1)";
		ctx.lineWidth   = 1;
		ctx.stroke();

		// Name text
		ctx.font         = FONT;
		ctx.fillStyle    = "rgba(30, 35, 45, 1)";
		ctx.textAlign    = "left";
		ctx.textBaseline = "middle";
		ctx.fillText(name, textX, LH / 2);

		const tex = new CanvasTexture(cv);
		tex.needsUpdate = true;
		const spr = new Sprite(new SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
		spr.scale.set(0.155 * (LW / LH), 0.155, 1);
		return { sprite: spr, texture: tex };
	}

	// ── Animation ─────────────────────────────────────────────────────────────

	private _animate(e: MarkerEntry): void {
		e._t += 1 / 60;
		const t = e._t;

		e.group.position.y = e.baseY + Math.sin(t * FLOAT_SPEED) * FLOAT_AMP;

		const cam = useCamera(this.contextManager).value;
		if (cam) {
			cam.getWorldPosition(this._camPos);
			e.group.rotation.y = Math.atan2(
				this._camPos.x - e.group.position.x,
				this._camPos.z - e.group.position.z
			);
		}
	}

	private _disposeMarkerEntry(e: MarkerEntry): void {
		e.group.traverse((o) => {
			const m = o as Mesh;
			if (m.isMesh) {
				m.geometry?.dispose();
				if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
				else (m.material as MeshBasicMaterial)?.dispose();
			}
			if ((o as Sprite).isSprite) ((o as Sprite).material as SpriteMaterial)?.dispose();
		});
		e.labelTexture.dispose();
		e.group.parent?.remove(e.group);
	}

	dispose() {
		if (this._globalCoordsListener) {
			window.removeEventListener("global-coords-changed", this._globalCoordsListener);
			this._globalCoordsListener = null;
		}
		if (this._globalDestEntry) {
			const e = this._globalDestEntry;
			this._disposeMarkerEntry(e);
			this._globalDestEntry = null;
			this._lastGlobalLabel = "";
		}
		this._poiNameById.clear();
		if (this._selectionListener) window.removeEventListener("global-coords-changed", this._selectionListener);
		for (const [, e] of this._markers) {
			this._disposeMarkerEntry(e);
		}
		this._markers.clear();
		return super.dispose();
	}
}

// ─────────────────────────────────────────────────────────────────────────────
// HELPER — rounded pill path (no ctx.roundRect needed)
// ─────────────────────────────────────────────────────────────────────────────

function _pill(
	ctx: CanvasRenderingContext2D,
	x: number, y: number, w: number, h: number, r: number
): void {
	ctx.beginPath();
	ctx.moveTo(x + r, y);
	ctx.lineTo(x + w - r, y);
	ctx.quadraticCurveTo(x + w, y,     x + w, y + r);
	ctx.lineTo(x + w, y + h - r);
	ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
	ctx.lineTo(x + r, y + h);
	ctx.quadraticCurveTo(x,     y + h, x,     y + h - r);
	ctx.lineTo(x, y + r);
	ctx.quadraticCurveTo(x,     y,     x + r, y);
	ctx.closePath();
}

registerBehaviorRunAtDesignTime(POIDestinationMarker);