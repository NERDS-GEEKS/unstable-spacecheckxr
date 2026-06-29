import {
  Behavior,
  ContextManager,
  registerBehaviorRunAtDesignTime
} from "@zcomponent/core";

import { Div } from "@zcomponent/html/lib/div";
import Scene from "./Scene.zcomp";
import wsClient from "./src/websocket/WebSocketClient";
import { supabase } from "./src/data/supabaseClient";

/**
 * @zbehavior
 * @zparents html/element/div
 */
export class saveddisp extends Behavior<Div> {

  // protected zcomponent = this.getZComponentInstance(Scene);

  // Supabase: uses the saved_places_view view

  private currentSavedId: number | null = null;

  // Class property for the instance
  public instance: Div;

  constructor(
    contextManager: ContextManager,
    instance: Div
  ) {
    super(contextManager, instance);
    this.instance = instance;

    this.injectStyles();
    // this.startWatching(); // Polling removed
    this.listenToEvents();

    // 🔥 Load initial value if already set
    const initial = Number((window as any).globalSavedId);
    if (Number.isFinite(initial)) {
      this.currentSavedId = initial;
      this.loadSavedPoint(initial);
      this.show();
    } else {
      this.hide();
    }
  }

  /* ────────────────────────────────────────────── */
  /* Event-driven updates (PRIMARY)                 */
  /* ────────────────────────────────────────────────────── */

  private listenToEvents(): void {
    // Listen to WebSocket directly
    wsClient.on("saved-id-changed", (data: any) => {
      const id = Number(data?.savedId);
      if (Number.isFinite(id)) {
        this.processSavedId(id);
      }
    });

    // Window event listener with proper type casting
    window.addEventListener(
      "saved-location-changed",
      this.handleWindowSavedLocation
    );
  }

  // Wrapper to handle CustomEvent type safety
  private handleWindowSavedLocation = (e: Event): void => {
    const customEvent = e as CustomEvent;
    const id = Number(customEvent.detail?.savedId);
    this.processSavedId(id);
  };

  private processSavedId(id: number): void {
    if (!Number.isFinite(id)) return;

    if (id !== this.currentSavedId) {
      console.log(
        `[SavedDisp] ID changed: ${this.currentSavedId} -> ${id}`
      );

      this.currentSavedId = id;
      this.loadSavedPoint(id);
      this.show();
    }
  }

  /* ────────────────────────────────────────────── */
  /* Normalize saved id                             */
  /* ────────────────────────────────────────────── */

  private normalizeSavedId(value: unknown): number {
    if (typeof value === "number") return value;

    if (typeof value === "string") {
      const n = Number(value);
      return Number.isFinite(n) ? n : NaN;
    }

    return NaN;
  }

  /* ────────────────────────────────────────────── */
  /* Fetch + Match using nav_node_id                */
  /* ────────────────────────────────────────────── */


  private async loadSavedPoint(savedId: number): Promise<void> {
    try {
      const { data, error } = await supabase
        .from("saved_places_view")
        .select("*")
        .eq("nav_node_id", savedId);

      if (error) throw new Error(error.message);

      const items = Array.isArray(data) ? data : [];
      const record = items.length > 0 ? items[0] : null;

      if (!record || !record.saved_point_name) {
        this.hide();
        return;
      }

      this.renderSavedPoint(record.saved_point_name);
      this.show();

    } catch (err: any) {
      console.error("[SavedDisp] Fetch failed:", err.message || err);
      this.hide();
    }
  }

  /* ────────────────────────────────────────────── */
  /* Render UI                                     */
  /* ────────────────────────────────────────────── */

  private renderSavedPoint(name: string): void {
    if (this.instance && this.instance.element) {
      this.instance.element.innerHTML = `
        <div class="offer-card">
          <div class="offer-title">${name}</div>
        </div>
      `;
    }
  }

  /* ────────────────────────────────────────────── */
  /* Inline CSS                                    */
  /* ────────────────────────────────────────────── */

  private injectStyles(): void {
    if (document.getElementById("saved-style")) return;

    const style = document.createElement("style");
    style.id = "saved-style";
    style.textContent = `
      .offer-card {
        background: linear-gradient(135deg, #111, #1c1c1c);
        border-radius: 14px;
        padding: 14px 16px;
        margin-bottom: 12px;
        color: #fff;
        font-family: Inter, system-ui, sans-serif;
        box-shadow: 0 8px 24px rgba(0,0,0,0.45);
        animation: fadeUp 0.3s ease;
      }

      .offer-title {
        font-size: 16px;
        font-weight: 700;
        margin-bottom: 4px;
      }

      @keyframes fadeUp {
        from {
          opacity: 0;
          transform: translateY(8px);
        }
        to {
          opacity: 1;
          transform: translateY(0);
        }
      }
    `;
    document.head.appendChild(style);
  }

  /* ────────────────────────────────────────────── */
  /* Visibility                                    */
  /* ────────────────────────────────────────────── */

  private hide(): void {
    if (this.instance && this.instance.element) {
      this.instance.element.style.display = "none";
    }
  }

  private show(): void {
    if (this.instance && this.instance.element) {
      this.instance.element.style.display = "block";
    }
  }

  /* ────────────────────────────────────────────── */
  /* Cleanup                                       */
  /* ────────────────────────────────────────────── */

  dispose() {
    window.removeEventListener(
      "saved-location-changed",
      this.handleWindowSavedLocation
    );

    return super.dispose();
  }
}

registerBehaviorRunAtDesignTime(saveddisp);
