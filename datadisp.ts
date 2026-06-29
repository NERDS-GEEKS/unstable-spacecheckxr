import { Component, Behavior, BehaviorConstructorProps, ContextManager, registerBehaviorRunAtDesignTime } from "@zcomponent/core";
import { Div as Div } from "@zcomponent/html/lib/div";
import { default as Scene } from "./Scene.zcomp";

interface ConstructionProps {
	// Add any constructor props you'd like for your behavior here
}

/**
 * @zbehavior 
 * @zparents html/element/div
 **/
export class datadisp extends Behavior<Div> {

	protected zcomponent = this.getZComponentInstance(Scene);
	public instance: Div;
	private _isVisible = false;


	constructor(contextManager: ContextManager, instance: Div, protected constructorProps: ConstructionProps) {
		super(contextManager, instance);
		this.instance = instance;

		this.injectStyles();
		this.listenToEvents();

		// Load initial value if already set
		const user = (window as any).selectedUser;
		if (user) {
			this.renderData(user);
			this.show();
		} else {
			this.hide();
		}
	}

	private listenToEvents(): void {
		window.addEventListener("selected-user-changed", this.handleUserChanged);
	}

	private handleUserChanged = (): void => {
		const user = (window as any).selectedUser;
		if (user) {
			this.renderData(user);
			this.show();
		} else {
			this.hide();
		}
	};

	private renderData(user: any): void {
		if (this.instance && this.instance.element) {
			const role = user.role || '—';
			const skills = user.skills || '—';
			const hobbies = user.hobbies || '—';
			const about = user.about || '—';

			this.instance.element.innerHTML = `
				<div class="data-display-card">
					<div class="card-header">
						<span class="user-email">${user.email || 'N/A'}</span>
					</div>
					<div class="detail-row">
						<span class="label">Role</span>
						<span class="value">${role}</span>
					</div>
					<div class="detail-row">
						<span class="label">Skills</span>
						<span class="value">${skills}</span>
					</div>
					<div class="detail-row">
						<span class="label">Hobbies</span>
						<span class="value">${hobbies}</span>
					</div>
					<div class="about-section">
						<div class="about-label">About</div>
						<div class="about-text">${about}</div>
					</div>
					<div class="card-footer">
						<div class="status-indicator"></div>
						<span class="status-text">Connected</span>
					</div>
				</div>
			`;
		}
	}

	private injectStyles(): void {
		if (document.getElementById("data-disp-style")) return;

		const style = document.createElement("style");
		style.id = "data-disp-style";
		style.textContent = `
			.data-display-card {
				position: fixed;
				left: 30%;
				top: 60%;
				min-width: 100px;
				max-width: 90vw;
				width: auto;
				background: transparent;
				padding: 4px 6px;
				border-radius: 3px;
				color: white;
				font-family: 'Rajdhani', 'Roboto Condensed', 'Arial Black', sans-serif;
				z-index: 1000;
			}

			.card-header {
				font-size: 7px;
				color: rgba(255, 255, 255, 0.45);
				margin-bottom: 3px;
				border-bottom: 1px solid rgba(239, 68, 68, 0.2);
				padding-bottom: 2px;
				letter-spacing: 0.5px;
			}

			.user-email {
				color: #EF4444;
				font-weight: 700;
				letter-spacing: 0.2px;
				text-shadow: 0 0 10px rgba(239, 68, 68, 0.6);
			}

			.detail-row {
				display: flex;
				justify-content: flex-start;
				gap: 3px;
				margin-bottom: 2px;
				font-size: 9px;
				align-items: baseline;
			}

			.data-display-card .label {
				color: rgba(255, 255, 255, 0.45);
				font-weight: 700;
				min-width: 35px;
				font-size: 6px;
				text-transform: uppercase;
				letter-spacing: 0.5px;
			}

			.data-display-card .value {
				color: #FFFFFF;
				font-weight: 600;
				letter-spacing: 0.2px;
				text-shadow:
					0 0 8px rgba(239, 68, 68, 0.6),
					0 1px 2px rgba(0, 0, 0, 0.8);
			}

			.about-section {
				margin-top: 3px;
				padding: 2px 4px;
				border-left: 1px solid rgba(239, 68, 68, 0.4);
				background: transparent;
			}

			.about-label {
				font-size: 6px;
				text-transform: uppercase;
				letter-spacing: 0.5px;
				color: rgba(255, 255, 255, 0.4);
				font-weight: 700;
				margin-bottom: 1px;
			}

			.about-text {
				font-size: 7px;
				color: #f0f0f0;
				font-weight: 500;
				line-height: 1.1;
				letter-spacing: 0.1px;
				text-shadow:
					0 0 6px rgba(239, 68, 68, 0.5),
					0 1px 2px rgba(0, 0, 0, 0.7);
			}

			.card-footer {
				margin-top: 4px;
				display: flex;
				align-items: center;
				gap: 3px;
				font-size: 6px;
				color: rgba(255, 255, 255, 0.35);
				letter-spacing: 0.5px;
				text-transform: uppercase;
			}

			.status-indicator {
				width: 3px;
				height: 3px;
				background: #EF4444;
				border-radius: 50%;
				box-shadow: 0 0 4px #EF4444;
				animation: statusPulse 1s infinite;
			}

			.status-text {
				color: rgba(239, 68, 68, 0.7);
				text-shadow: 0 0 4px rgba(239, 68, 68, 0.3);
			}

			@keyframes statusPulse {
				0%, 100% { opacity: 1; }
				50% { opacity: 0.3; }
			}
		`;
		document.head.appendChild(style);
	}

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

	dispose() {
		window.removeEventListener("selected-user-changed", this.handleUserChanged);
		return super.dispose();
	}
}

// Run at design time
registerBehaviorRunAtDesignTime(datadisp);
