/**
 * WebSocket Client Module
 * Provides real-time communication for the AR Navigation app
 * Replaces all polling mechanisms with event-based updates
 */

// WebSocket Event Types
export type WsEventType =
  | "position-update" // User position changed
  | "request-received" // New connection request
  | "request-sent" // Request sent (server may broadcast as this)
  | "request-responded" // Request accepted/rejected
  | "location-sharing-changed" // Location share toggled
  | "user-connected" // User came online
  | "user-disconnected" // User went offline
  | "saved-id-changed" // globalSavedId updated
  | "global-coords-changed" // globalX/Y/Z updated
  | "people-list-changed" // People list needs refresh
  | "complaint-created" // New complaint submitted by customer
  | "complaint-resolved" // Complaint resolved by staff
  | "connected" // WebSocket connected
  | "disconnected"; // WebSocket disconnected

export interface PositionPayload {
  email: string;
  name: string;
  x: number;
  y: number;
  z: number;
  floor?: number;
}

export interface RequestPayload {
  requestId: number;
  fromEmail: string;
  toEmail: string;
  status: "PENDING" | "ACCEPTED" | "REJECTED";
}

export interface GlobalCoordsPayload {
  x: number;
  y: number;
  z: number;
  savedId?: number;
  shopId?: string;
  imageUrl?: string;
}

type EventCallback = (data?: any) => void;

class WebSocketClient {
  private ws: WebSocket | null = null;
  private url: string;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 10;
  private reconnectDelay = 1000;
  private listeners: { [key: string]: EventCallback[] } = {};
  private isConnecting = false;
  private userEmail: string | null = null;
  private userName: string | null = null;
  private pendingMessages: Array<{ event: string; data: any }> = [];
  
  // Throttle position updates to avoid flooding
  private lastPositionUpdate = 0;
  private positionThrottleMs = 1000; // 1 second minimum between updates

  constructor(url: string) {
    this.url = url;
    this._initEventMaps();
  }

  private _initEventMaps(): void {
    const eventTypes: WsEventType[] = [
      "position-update",
      "request-received",
      "request-sent",
      "request-responded",
      "location-sharing-changed",
      "user-connected",
      "user-disconnected",
      "saved-id-changed",
      "global-coords-changed",
      "people-list-changed",
      "complaint-created",
      "complaint-resolved",
      "connected",
      "disconnected",
    ];
    for (var i = 0; i < eventTypes.length; i++) {
      this.listeners[eventTypes[i]] = [];
    }
  }

  /**
   * Connect to WebSocket server
   */
  connect(userEmail?: string): void {
    if (this.ws?.readyState === WebSocket.OPEN || this.isConnecting) {
      console.log("[WS] Already connected or connecting");
      return;
    }

    if (userEmail) {
      this.userEmail = userEmail;
    }

    this.isConnecting = true;
    console.log("[WS] Connecting to:", this.url);

    try {
      this.ws = new WebSocket(this.url);

      this.ws.onopen = () => {
        console.log("[WS] ✅ Connected to server");
        this.isConnecting = false;
        this.reconnectAttempts = 0;
        this.reconnectDelay = 1000;

        // Register user with server
        if (this.userEmail) {
          this._send("register", { email: this.userEmail, name: this.userName });
        }

        // Send any pending messages
        this.pendingMessages.forEach((msg) => this._send(msg.event, msg.data));
        this.pendingMessages = [];

        this._emit("connected");
      };

      this.ws.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          const { type, data } = message;

          console.log("[WS] Received:", type, data);
          this._emit(type as WsEventType, data);
        } catch (e) {
          console.error("[WS] Failed to parse message:", e);
        }
      };

      this.ws.onclose = (event) => {
        console.log("[WS] Connection closed:", event.code, event.reason);
        this.isConnecting = false;
        this._emit("disconnected");
        this._attemptReconnect();
      };

      this.ws.onerror = (error) => {
        console.error("[WS] Error:", error);
        this.isConnecting = false;
      };
    } catch (e) {
      console.error("[WS] Failed to create WebSocket:", e);
      this.isConnecting = false;
      this._attemptReconnect();
    }
  }

  /**
   * Disconnect from WebSocket server
   */
  disconnect(): void {
    if (this.ws) {
      this.ws.close(1000, "Client disconnected");
      this.ws = null;
    }
    this.reconnectAttempts = this.maxReconnectAttempts; // Prevent auto-reconnect
  }

  /**
   * Subscribe to an event
   */
  on(event: WsEventType, callback: EventCallback): void {
    const callbacks = this.listeners[event];
    if (callbacks && callbacks.indexOf(callback) === -1) {
      callbacks.push(callback);
    }
  }

  /**
   * Unsubscribe from an event
   */
  off(event: WsEventType, callback: EventCallback): void {
    const callbacks = this.listeners[event];
    if (callbacks) {
      const idx = callbacks.indexOf(callback);
      if (idx !== -1) {
        callbacks.splice(idx, 1);
      }
    }
  }

  /**
   * Send a message to the server
   */
  emit(event: string, data: any): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this._send(event, data);
    } else {
      // Queue message if not connected
      this.pendingMessages.push({ event, data });
      // Try to connect if not already
      if (!this.isConnecting && this.ws?.readyState !== WebSocket.OPEN) {
        this.connect();
      }
    }
  }

  /**
   * Check if connected
   */
  isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /**
   * Set user info and register with server
   */
  setUser(email: string, name?: string): void {
    this.userEmail = email;
    this.userName = name || email.split('@')[0];
    if (this.ws?.readyState === WebSocket.OPEN) {
      this._send("register", { email, name: this.userName });
    }
  }

  /**
   * Send position update (throttled to prevent flooding)
   */
  sendPositionUpdate(x: number, y: number, z: number, floor?: number): void {
    const now = Date.now();
    if (now - this.lastPositionUpdate < this.positionThrottleMs) {
      return; // Throttled
    }
    this.lastPositionUpdate = now;
    this.emit("position-update", { x, y, z, floor });
  }

  /**
   * Notify recipient of connection request
   */
  sendRequestNotification(toEmail: string): void {
    this.emit("request-sent", {
      fromEmail: this.userEmail,
      toEmail,
      fromName: this.userName
    });
  }

  /**
   * Notify original requester of response
   */
  sendRequestResponse(requestId: number, fromEmail: string, status: "ACCEPTED" | "REJECTED"): void {
    this.emit("request-responded", {
      requestId,
      fromEmail,
      toEmail: this.userEmail,
      status,
      responderName: this.userName
    });
  }

  /**
   * Notify others that location sharing changed
   */
  sendLocationSharingChanged(enabled: boolean): void {
    this.emit("location-sharing-changed", { 
      email: this.userEmail, 
      name: this.userName,
      enabled 
    });
  }

  /**
   * Broadcast global coords update (for POI navigation)
   */
  sendGlobalCoordsUpdate(x: number, y: number, z: number, shopId?: string, imageUrl?: string): void {
    this.emit("global-coords-update", { x, y, z, shopId, imageUrl });
  }

  /**
   * Notify all clients that a new complaint was created
   */
  sendComplaintCreated(assetName: string, slNo: number, roomName: string): void {
    this.emit("complaint-created", {
      assetName,
      slNo,
      roomName,
      fromEmail: this.userEmail,
      fromName: this.userName,
    });
  }

  /**
   * Notify all clients that a complaint was resolved
   */
  sendComplaintResolved(complaintId: string): void {
    this.emit("complaint-resolved", {
      complaintId,
      byEmail: this.userEmail,
      byName: this.userName,
    });
  }

  // ─────────────────────────────────────────────────
  // PRIVATE METHODS
  // ─────────────────────────────────────────────────

  private _send(event: string, data: any): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: event, data }));
    }
  }

  private _emit(event: WsEventType, data?: any): void {
    const callbacks = this.listeners[event];
    if (callbacks) {
      for (var i = 0; i < callbacks.length; i++) {
        var cb: EventCallback = callbacks[i];
        try {
          cb(data);
        } catch (e) {
          console.error("[WS] Error in " + event + " callback:", e);
        }
      }
    }
  }

  private _attemptReconnect(): void {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.log("[WS] Max reconnect attempts reached");
      return;
    }

    this.reconnectAttempts++;
    const delay = Math.min(
      this.reconnectDelay * Math.pow(1.5, this.reconnectAttempts - 1),
      30000,
    );

    console.log(
      `[WS] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})`,
    );

    setTimeout(() => {
      this.connect();
    }, delay);
  }
}

// ─────────────────────────────────────────────────
// SINGLETON INSTANCE
// ─────────────────────────────────────────────────

const WS_SERVER_URL =
  (window as any).WS_SERVER_URL || "wss://navme-ws.onrender.com";

// Create and export singleton instance
const wsClient = new WebSocketClient(WS_SERVER_URL);

// Expose globally for debugging
(window as any).wsClient = wsClient;

export default wsClient;
export { wsClient };
