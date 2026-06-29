import { Behavior, ContextManager, registerBehaviorRunAtDesignTime } from "@zcomponent/core";
import { NavigationRoute } from "@zcomponent/three-navigation/lib/components/NavigationRoute";
import { default as Scene } from "./Scene.zcomp";

/**
 * @zbehavior 
 * @zparents three/Curve3/NavigationRoute
 * @zparents three/PointHost/NavigationRoute
 **/
export class distanceroute extends Behavior<NavigationRoute> {

	private distanceUI?: HTMLDivElement;

	constructor(
		contextManager: ContextManager,
		instance: NavigationRoute,
		protected constructorProps: {}
	) {
		super(contextManager, instance);

		// Create UI once
		this.createDistanceUI();

		// Listen for route updates
		this.register(this.instance.onRouteChange, () => {
			this.updateDistance();
		});
	}

	private createDistanceUI() {
		this.distanceUI = document.createElement("div");

		this.distanceUI.style.display = "none";
		this.distanceUI.style.position = "fixed";
		this.distanceUI.style.top = "20px";
		this.distanceUI.style.left = "50%";
		this.distanceUI.style.transform = "translateX(-50%)";
		this.distanceUI.style.padding = "12px 20px";
		this.distanceUI.style.background = "rgba(0,0,0,0.7)";
		this.distanceUI.style.color = "white";
		this.distanceUI.style.fontSize = "18px";
		this.distanceUI.style.fontWeight = "600";
		this.distanceUI.style.borderRadius = "12px";
		this.distanceUI.style.zIndex = "9999";
		// this.distanceUI.style.backdropFilter = "blur(10px)";
		this.distanceUI.innerText = "Distance: --";

		document.body.appendChild(this.distanceUI);
	}

	private updateDistance() {
		if (!this.instance.curve) {
			if (this.distanceUI) this.distanceUI.innerText = "Distance: --";
			(window as any).navigationRouteDistance = null;
			return;
		}

		const length = this.instance.curve.getLength();
		const meters = length;

		// Expose route distance globally so DistanceCalculator can use it
		(window as any).navigationRouteDistance = meters;

		if (this.distanceUI) {
			const cm = meters * 100;
			this.distanceUI.innerText = `Distance: ${cm >= 1000 ? cm.toFixed(0) : cm.toFixed(1)} cm`;
		}

		console.log("Route distance:", meters);
	}

	dispose() {
		this.distanceUI?.remove();
		(window as any).navigationRouteDistance = null;
		return super.dispose();
	}
}

registerBehaviorRunAtDesignTime(distanceroute);