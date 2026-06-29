import { Behavior, ContextManager, registerBehaviorRunAtDesignTime, useOnBeforeRender } from "@zcomponent/core";
import { Div } from "@zcomponent/html/lib/div";
import { useCamera } from "@zcomponent/three";
import Scene from "./Scene.zcomp";

interface ConstructionProps {
	// Add any constructor props you'd like for your behavior here
}

/**
 * @zbehavior 
 * @zparents html/element/div
 **/
export class namedispbehaviour extends Behavior<Div> {

	protected zcomponent = this.getZComponentInstance(Scene);

	// Class property for the instance
	public instance: Div;

	private _isVisible = false;

	constructor(contextManager: ContextManager, instance: Div, protected constructorProps: ConstructionProps) {
		super(contextManager, instance);
		this.instance = instance;

		this.injectStyles();
		this.listenToEvents();
		this.setupUpdateLoop();

		// Load initial value if already set
		const user = (window as any).selectedUser;
		if (user?.name) {
			this.renderPersonName(user.name);
			this.show();
		} else {
			this.hide();
		}
	}

	/* ────────────────────────────────────────────── */
	/* Event-driven updates                           */
	/* ────────────────────────────────────────────── */

	private listenToEvents(): void {
		// Listen to selected user changes
		window.addEventListener(
			"selected-user-changed",
			this.handleUserChanged
		);
	}

	// Wrapper to handle user change events
	private handleUserChanged = (): void => {
		const user = (window as any).selectedUser;

		if (user?.name) {
			console.log(`[NameDisp] Displaying name: ${user.name}`);
			this.renderPersonName(user.name);
			this.show();
		} else {
			console.log(`[NameDisp] No user selected, hiding`);
			this.hide();
		}
	};

	/* ────────────────────────────────────────────── */
	/* Update Loop                                    */
	/* ────────────────────────────────────────────── */

	private setupUpdateLoop(): void {
		const onBeforeRender = useOnBeforeRender(this.contextManager);
		this.register(onBeforeRender, () => {
			if (!this._isVisible) return;
			this.updateDistance();
		});
	}

	private updateDistance(): void {
		if (!this.instance || !this.instance.element) return;

		const distanceElement = this.instance.element.querySelector(".person-distance");
		if (!distanceElement) return;

		// Get User Position (Camera)
		const camera = useCamera(this.contextManager).value;
		if (!camera) return;

		const userPos = { x: camera.position.x, y: camera.position.y, z: camera.position.z };

		// Get Target Position (Selected User)
		const targetX = (window as any).selectedX ?? 0;
		const targetY = (window as any).selectedY ?? 0;
		const targetZ = (window as any).selectedZ ?? 0;

		// Calculate Distance
		const dx = targetX - userPos.x;
		const dy = targetY - userPos.y;
		const dz = targetZ - userPos.z;
		const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);

		// Update Text (display in cm)
		const distanceCm = distance * 100;
		distanceElement.textContent = `${distanceCm >= 1000 ? distanceCm.toFixed(0) : distanceCm.toFixed(1)} cm`;
	}

	/* ────────────────────────────────────────────── */
	/* Render UI                                      */
	/* ────────────────────────────────────────────── */

	/* ────────────────────────────────────────────── */
	/* Render UI                                      */
	/* ────────────────────────────────────────────── */

	private renderPersonName(name: string): void {
		if (this.instance && this.instance.element) {
			this.instance.element.innerHTML = `
				<div class="mission-display">
					<svg class="triangle-icon" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
						<defs>
							<filter id="glow">
								<feGaussianBlur stdDeviation="3" result="coloredBlur"/>
								<feMerge>
									<feMergeNode in="coloredBlur"/>
									<feMergeNode in="SourceGraphic"/>
								</feMerge>
							</filter>
						</defs>
						<!-- Outer triangle (inverted - pointing down) -->
						<polygon points="50,90 10,15 90,15" class="triangle-outer" />
						<!-- Inner triangle (inverted - pointing down) -->
						<polygon points="50,75 25,25 75,25" class="triangle-inner" />
					</svg>
					<div class="info-text">
						<div class="person-name-title">${name}.</div>
						<div class="person-distance">0 cm</div>
					</div>
				</div>
			`;
		}
	}

	/* ────────────────────────────────────────────── */
	/* Inline CSS - MISSION IMPOSSIBLE STYLE          */
	/* ────────────────────────────────────────────── */

	private injectStyles(): void {
		if (document.getElementById("person-name-style")) return;

		const style = document.createElement("style");
		style.id = "person-name-style";
		style.textContent = `
			.mission-display {
				position: fixed;
				left: 0%;
				top: 50%;
				display: flex;
				align-items: center;
				gap: 16px;
				padding: 12px;
				background: transparent;
				border-radius: 8px;
			}

			.triangle-icon {
				width: 30px;
				height: 30px;
				filter: drop-shadow(0 0 20px rgba(239, 68, 68, 0.8))
						drop-shadow(0 0 40px rgba(220, 38, 38, 0.4));
				animation: pulse 2s ease-in-out infinite;
			}

			.triangle-outer {
				fill: none;
				stroke: #EF4444;
				stroke-width: 2.5;
				filter: url(#glow);
			}

			.triangle-inner {
				fill: rgba(239, 68, 68, 0.6);
				stroke: #FF6B6B;
				stroke-width: 1.5;
				filter: url(#glow);
			}

			.info-text {
				display: flex;
				flex-direction: column;
				gap: 2px;
			}

			.person-name-title {
				font-size: 16px;
				font-weight: 900;
				color: #FFFFFF;
				letter-spacing: 2px;
				text-transform: uppercase;
				font-family: 'Rajdhani', 'Roboto Condensed', 'Arial Black', sans-serif;
				text-shadow: 
					0 0 20px rgba(239, 68, 68, 0.8),
					0 4px 8px rgba(0, 0, 0, 0.9),
					3px 0 0 rgba(239, 68, 68, 0.3);
				line-height: 1;
			}

			.person-distance {
				font-size: 14px;
				font-weight: 900;
				color: #f5f5f5;
				letter-spacing: 1.5px;
				font-family: 'Rajdhani', 'Roboto Condensed', 'Arial Black', sans-serif;
				text-shadow: 
					0 0 25px rgba(239, 68, 68, 0.9),
					0 4px 12px rgba(0, 0, 0, 0.8),
					4px 0 0 rgba(220, 38, 38, 0.4);
				line-height: 1;
			}

			@keyframes fadeIn {
				from {
					opacity: 0;
					transform: scale(0.9);
				}
				to {
					opacity: 1;
					transform: scale(1);
				}
			}

			@keyframes pulse {
				0%, 100% {
					filter: drop-shadow(0 0 20px rgba(239, 68, 68, 0.8))
							drop-shadow(0 0 40px rgba(220, 38, 38, 0.4));
				}
				50% {
					filter: drop-shadow(0 0 30px rgba(239, 68, 68, 1))
							drop-shadow(0 0 60px rgba(220, 38, 38, 0.6));
				}
			}
		`;
		document.head.appendChild(style);
	}

	/* ────────────────────────────────────────────── */
	/* Visibility                                     */
	/* ────────────────────────────────────────────── */

	private hide(): void {
		this._isVisible = false;
		if (this.instance && this.instance.element) {
			this.instance.element.style.display = "none";
		}
	}

	private show(): void {
		this._isVisible = true;
		if (this.instance && this.instance.element) {
			this.instance.element.style.display = "block";
		}
	}

	/* ────────────────────────────────────────────── */
	/* Cleanup                                        */
	/* ────────────────────────────────────────────── */

	dispose() {
		window.removeEventListener(
			"selected-user-changed",
			this.handleUserChanged
		);

		return super.dispose();
	}
}

// Run at design time
registerBehaviorRunAtDesignTime(namedispbehaviour);