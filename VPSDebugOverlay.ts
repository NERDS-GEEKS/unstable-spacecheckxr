import { Behavior, ContextManager, registerBehaviorRunAtDesignTime, useOnBeforeRender } from "@zcomponent/core";

/**
 * Optional debug overlay for VPS monitoring
 * Shows real-time VPS statistics in corner of screen
 * Only active when URL contains ?vpsdebug
 * @zbehavior
 */
export class VPSDebugOverlay extends Behavior<any> {

  private overlay!: HTMLDivElement;
  private isActive = false;
  private stats = {
    vpsResponses: 0,
    lastResponse: 0,
    avgConfidence: 0,
    peakConfidence: 0,
    poseUpdates: 0,
    errors: 0
  };

  constructor(ctx: ContextManager, instance: any) {
    super(ctx, instance);

    // Only activate if URL param present
    if (window.location.search.includes('vpsdebug')) {
      this.isActive = true;
      this.createOverlay();
      this.hookIntoConsole();
      this.register(useOnBeforeRender(ctx), this.update);
      console.log("🐛 VPS Debug Overlay activated");
    }
  }

  private createOverlay() {
    this.overlay = document.createElement("div");
    this.overlay.id = "vps-debug-overlay";
    
    this.overlay.innerHTML = `
      <style>
        #vps-debug-overlay {
          position: fixed;
          top: 10px;
          right: 10px;
          background: rgba(0, 0, 0, 0.85);
          color: #0f0;
          font-family: 'Courier New', monospace;
          font-size: 11px;
          padding: 12px;
          border-radius: 8px;
          border: 1px solid #0f0;
          z-index: 100000;
          min-width: 220px;
          box-shadow: 0 4px 12px rgba(0, 255, 0, 0.3);
        }

        #vps-debug-overlay h4 {
          margin: 0 0 8px 0;
          color: #0ff;
          font-size: 13px;
          border-bottom: 1px solid #0f0;
          padding-bottom: 4px;
        }

        .debug-row {
          display: flex;
          justify-content: space-between;
          margin: 4px 0;
          line-height: 1.4;
        }

        .debug-label {
          color: #888;
        }

        .debug-value {
          color: #0f0;
          font-weight: bold;
        }

        .debug-value.warning {
          color: #ff0;
        }

        .debug-value.error {
          color: #f00;
        }

        .debug-value.success {
          color: #0f0;
          text-shadow: 0 0 5px #0f0;
        }

        #vps-debug-toggle {
          position: fixed;
          bottom: 10px;
          right: 10px;
          background: rgba(0, 0, 0, 0.85);
          color: #0f0;
          border: 1px solid #0f0;
          padding: 8px 12px;
          border-radius: 6px;
          font-family: 'Courier New', monospace;
          font-size: 11px;
          cursor: pointer;
          z-index: 100001;
        }

        #vps-debug-toggle:hover {
          background: rgba(0, 255, 0, 0.2);
        }
      </style>

      <h4>📡 VPS Debug Monitor</h4>
      
      <div class="debug-row">
        <span class="debug-label">VPS Responses:</span>
        <span class="debug-value" id="vps-count">0</span>
      </div>

      <div class="debug-row">
        <span class="debug-label">Last Response:</span>
        <span class="debug-value" id="vps-last">Never</span>
      </div>

      <div class="debug-row">
        <span class="debug-label">Current Conf:</span>
        <span class="debug-value" id="vps-current">0%</span>
      </div>

      <div class="debug-row">
        <span class="debug-label">Peak Conf:</span>
        <span class="debug-value" id="vps-peak">0%</span>
      </div>

      <div class="debug-row">
        <span class="debug-label">Avg Conf:</span>
        <span class="debug-value" id="vps-avg">0%</span>
      </div>

      <div class="debug-row">
        <span class="debug-label">Pose Updates:</span>
        <span class="debug-value" id="pose-count">0</span>
      </div>

      <div class="debug-row">
        <span class="debug-label">Errors:</span>
        <span class="debug-value error" id="error-count">0</span>
      </div>

      <div class="debug-row">
        <span class="debug-label">Window.CONF:</span>
        <span class="debug-value" id="window-conf">-</span>
      </div>
    `;

    document.body.appendChild(this.overlay);

    // Add toggle button
    const toggleBtn = document.createElement("button");
    toggleBtn.id = "vps-debug-toggle";
    toggleBtn.textContent = "Hide Debug";
    toggleBtn.onclick = () => {
      const isVisible = this.overlay.style.display !== "none";
      this.overlay.style.display = isVisible ? "none" : "block";
      toggleBtn.textContent = isVisible ? "Show Debug" : "Hide Debug";
    };
    document.body.appendChild(toggleBtn);
  }

  private hookIntoConsole() {
    // Monitor console logs for VPS-related messages
    const originalLog = console.log;
    const self = this;

    console.log = function(...args: any[]) {
      const message = args.join(" ");
      
      // Track VPS responses
      if (message.includes("VPS Response") || message.includes("VPS Localization")) {
        self.stats.vpsResponses++;
        self.stats.lastResponse = Date.now();
      }

      // Track pose updates
      if (message.includes("Confidence from property") || message.includes("pose")) {
        self.stats.poseUpdates++;
      }

      // Track errors
      if (message.includes("error") || message.includes("failed")) {
        self.stats.errors++;
      }

      originalLog.apply(console, args);
    };

    // Also hook console.error
    const originalError = console.error;
    console.error = function(...args: any[]) {
      self.stats.errors++;
      originalError.apply(console, args);
    };
  }

  private update = (dt: number) => {
    if (!this.isActive) return;

    // Get current confidence from window
    const currentConf = (window as any).MULTISET_CONF || 0;
    const tracker = (window as any).MULTISET_TRACKER;

    // Update stats
    if (currentConf > this.stats.peakConfidence) {
      this.stats.peakConfidence = currentConf;
    }

    // Calculate average (simple moving average)
    const alpha = 0.1;
    this.stats.avgConfidence = this.stats.avgConfidence * (1 - alpha) + currentConf * alpha;

    // Update UI elements
    this.updateElement("vps-count", String(this.stats.vpsResponses));
    
    const timeSinceResponse = this.stats.lastResponse > 0 
      ? `${((Date.now() - this.stats.lastResponse) / 1000).toFixed(1)}s ago`
      : "Never";
    this.updateElement("vps-last", timeSinceResponse);

    this.updateElement("vps-current", `${(currentConf * 100).toFixed(1)}%`, 
      currentConf > 0.8 ? "success" : currentConf > 0.5 ? "warning" : "");

    this.updateElement("vps-peak", `${(this.stats.peakConfidence * 100).toFixed(1)}%`);
    this.updateElement("vps-avg", `${(this.stats.avgConfidence * 100).toFixed(1)}%`);
    this.updateElement("pose-count", String(this.stats.poseUpdates));
    this.updateElement("error-count", String(this.stats.errors), this.stats.errors > 0 ? "error" : "");

    // Show tracker confidence if available
    if (tracker?.localizationConfidence?.value !== undefined) {
      this.updateElement("window-conf", `${(tracker.localizationConfidence.value * 100).toFixed(1)}%`);
    } else {
      this.updateElement("window-conf", "N/A");
    }
  };

  private updateElement(id: string, text: string, className?: string) {
    const el = document.getElementById(id);
    if (el) {
      el.textContent = text;
      if (className) {
        el.className = `debug-value ${className}`;
      }
    }
  }

  dispose() {
    if (this.overlay?.parentNode) {
      this.overlay.parentNode.removeChild(this.overlay);
    }
    const toggleBtn = document.getElementById("vps-debug-toggle");
    if (toggleBtn?.parentNode) {
      toggleBtn.parentNode.removeChild(toggleBtn);
    }
    return super.dispose();
  }
}

registerBehaviorRunAtDesignTime(VPSDebugOverlay);
