import * as THREE from 'three';

import {
	Behavior,
	ContextManager,
	registerBehaviorRunAtDesignTime,
} from "@zcomponent/core";

import {
	NavigationRoute
} from "@zcomponent/three-navigation/lib/components/NavigationRoute";

import { NavigationContext } from "@zcomponent/three-navigation/lib/NavigationContext";

import { computePath } from "@zcomponent/three-navigation/lib/utils/computePath";

import { Object3D } from "@zcomponent/three/lib/components/Object3D";

import { NavMeshQuery } from 'recast-navigation';

import { default as Scene } from "./Scene.zcomp";

interface ConstructionProps {
	// Add any constructor props you'd like for your behavior here
}

/** Match working vanilla navigation-route: wide horizontal + tall vertical snap search. */
const NAV_MESH_QUERY_HALF_EXTENTS = { x: 4, y: 50, z: 4 };

const ROUTE_CORNER_SOFTEN_DIST = 0.55;

interface WorldRoutePoint {
	position: THREE.Vector3;
	isCamera: boolean;
}

/**
 * @zbehavior
 * @zparents three/Curve3/NavigationRoute
 * @zparents three/PointHost/NavigationRoute
 **/
export class customizeroute extends Behavior<NavigationRoute> {

	protected zcomponent = this.getZComponentInstance(Scene);

	private readonly _navContext: NavigationContext;

	private _applying = false;

	/** Skip one onRouteChange pass after we notify listeners (avoids re-entry loop). */
	private _skipNextRouteChange = false;

	private updateHandler = () => {
		if (this._skipNextRouteChange) {
			this._skipNextRouteChange = false;
			return;
		}
		this.applyCustomNavigationRoute();
	};

	constructor(
		contextManager: ContextManager,
		instance: NavigationRoute,
		protected constructorProps: ConstructionProps
	) {
		super(contextManager, instance);

		this._navContext = contextManager.get(NavigationContext);

		// onRouteInvalid also triggers onRouteChange on the built-in NavigationRoute.
		this.register(this.instance.onRouteChange, this.updateHandler);

		// Re-run when nav mesh becomes available (same as NavigationRoute).
		this.register(this._navContext.defaultNavigationMesh, this.updateHandler);

		this.applyCustomNavigationRoute();
	}

	/**
	 * Rebuild route using robust nav-mesh snapping (like standalone navigation-route.js):
	 * tall vertical search + Y offset for non-camera markers so raised destinations still path.
	 */
	private applyCustomNavigationRoute() {
		if (this._applying) return;
		this._applying = true;

		try {
			const navMeshComponent = this._navContext.defaultNavigationMesh.value;
			const navMesh = navMeshComponent?.navMesh.value;
			if (!navMesh) return;

			const worldPoints = this.collectWorldRoutePoints();
			if (worldPoints.length < 2) return;

			const navQuery = new NavMeshQuery(navMesh);
			const densePoints: THREE.Vector3[] = [];
			let error: string | undefined;

			for (let i = 0; i < worldPoints.length - 1; i++) {
				const start = this.snapToNavMesh(navQuery, worldPoints[i]);
				const end = this.snapToNavMesh(navQuery, worldPoints[i + 1]);
				if (!start || !end) {
					error = `Unable to find path between point ${i} and point ${i + 1}`;
					break;
				}

				const path = computePath(navQuery, start, end, {
					halfExtents: NAV_MESH_QUERY_HALF_EXTENTS,
				});

				if (!path.success) {
					error = path.error?.name ?? `Unable to find path between point ${i} and point ${i + 1}`;
					break;
				}

				for (const entry of path.path) {
					const v = new THREE.Vector3(entry.x, entry.y, entry.z);
					this.instance.element.worldToLocal(v);
					densePoints.push(v);
				}
			}

			if (densePoints.length < 2) {
				if (error) {
					this.instance.onRouteInvalid.emit(error);
				}
				return;
			}

			const smoothPoints = this.softenPathCorners(densePoints);
			const newCurve = new THREE.CurvePath<THREE.Vector3>();

			for (let i = 0; i < smoothPoints.length - 1; i++) {
				newCurve.add(new THREE.LineCurve3(smoothPoints[i], smoothPoints[i + 1]));
			}

			this.instance.curve = newCurve;
			this.instance.curve.updateArcLengths();
			this.instance.curveVersion++;
			this.instance.onChange.emit();

			if (error) {
				this.instance.onRouteInvalid.emit(error);
			} else {
				this.instance.onRouteValid.emit();
				// distanceroute runs on onRouteChange; ZComponent often fires before we assign curve.
				this._skipNextRouteChange = true;
				setTimeout(() => {
					if (!this.disposed) this.instance.onRouteChange.emit();
				}, 0);
			}
		} finally {
			this._applying = false;
		}
	}

	private collectWorldRoutePoints(): WorldRoutePoint[] {
		const points: WorldRoutePoint[] = [];
		const offset = this.instance.cameraPositionOffset.value;

		if (this.instance.originNode.value) {
			const origin = this.zcomponent.resolveNodeID(this.instance.originNode.value);
			if (origin && origin instanceof Object3D) {
				const v = new THREE.Vector3();
				origin.element.getWorldPosition(v);
				const isCamera = origin.element instanceof THREE.Camera;
				if (isCamera) {
					v.x += offset[0];
					v.y += offset[1];
					v.z += offset[2];
				}
				points.push({ position: v, isCamera });
			}
		}

		for (const child of this.instance.children) {
			if (child instanceof Object3D) {
				const v = new THREE.Vector3();
				child.element.getWorldPosition(v);
				points.push({ position: v, isCamera: false });
			}
		}

		if (this.instance.destinationNode.value) {
			const dest = this.zcomponent.resolveNodeID(this.instance.destinationNode.value);
			if (dest && dest instanceof Object3D) {
				const v = new THREE.Vector3();
				dest.element.getWorldPosition(v);
				const isCamera = dest.element instanceof THREE.Camera;
				if (isCamera) {
					v.x += offset[0];
					v.y += offset[1];
					v.z += offset[2];
				}
				points.push({ position: v, isCamera });
			}
		}

		return points;
	}

	/**
	 * Snap a world point onto the walkable mesh. Non-camera markers (e.g. raised POIs)
	 * use cameraPositionOffset Y when sampling — same as the working JS navigation route.
	 */
	private snapToNavMesh(
		navQuery: NavMeshQuery,
		point: WorldRoutePoint
	): { x: number; y: number; z: number } | null {
		const offset = this.instance.cameraPositionOffset.value;
		const sampleY = point.isCamera
			? point.position.y
			: point.position.y + offset[1];

		const result = navQuery.findClosestPoint(
			{ x: point.position.x, y: sampleY, z: point.position.z },
			{ halfExtents: NAV_MESH_QUERY_HALF_EXTENTS },
		);

		if (!result.success || !result.point) return null;
		return result.point;
	}

	private softenPathCorners(points: THREE.Vector3[]) {
		if (!points || points.length < 3) return points;

		const out: THREE.Vector3[] = [points[0].clone()];

		for (let i = 1; i < points.length - 1; i++) {
			const prev = points[i - 1];
			const cur = points[i];
			const next = points[i + 1];

			const toPrev = new THREE.Vector3().subVectors(prev, cur);
			const toNext = new THREE.Vector3().subVectors(next, cur);

			const lenPrev = toPrev.length();
			const lenNext = toNext.length();

			if (lenPrev < 0.0001 || lenNext < 0.0001) {
				out.push(cur.clone());
				continue;
			}

			toPrev.normalize();
			toNext.normalize();

			const cornerDot = THREE.MathUtils.clamp(toPrev.dot(toNext), -1, 1);
			const cornerAngle = Math.acos(cornerDot);

			if (cornerAngle > Math.PI * 0.86) {
				out.push(cur.clone());
				continue;
			}

			const cut = Math.min(
				ROUTE_CORNER_SOFTEN_DIST,
				lenPrev * 0.34,
				lenNext * 0.34,
			);

			out.push(
				new THREE.Vector3().copy(cur).addScaledVector(toPrev, cut),
				new THREE.Vector3().copy(cur).addScaledVector(toNext, cut),
			);
		}

		out.push(points[points.length - 1].clone());
		return out;
	}

	dispose() {
		return super.dispose();
	}
}

registerBehaviorRunAtDesignTime(customizeroute);
