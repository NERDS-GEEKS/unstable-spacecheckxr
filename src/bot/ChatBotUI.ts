// ═══════════════════════════════════════════════════════════════
// ChatBot UI — FAB button, slide-up panel, message rendering
// ═══════════════════════════════════════════════════════════════

import { processMessage, executeAction } from "./ChatBotEngine";
import type { ActionPayload } from "./ChatBotActions";
import type { BotResponse } from "./ChatBotEngine";
import "./chatbot.css";

// SVG icons
const ICON_CHAT = `<svg viewBox="0 0 24 24"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H5.17L4 17.17V4h16v12z"/><path d="M7 9h2v2H7zm4 0h2v2h-2zm4 0h2v2h-2z"/></svg>`;
const ICON_CLOSE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
const ICON_SEND = `<svg viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>`;
const ICON_NAV = `<svg viewBox="0 0 24 24"><path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/></svg>`;
const ICON_BOT = `<svg viewBox="0 0 24 24"><path d="M12 2a2 2 0 0 1 2 2c0 .74-.4 1.39-1 1.73V7h1a7 7 0 0 1 7 7h1a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-1.07A7.001 7.001 0 0 1 7.07 19H6a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1h1a7 7 0 0 1 7-7h1V5.73c-.6-.34-1-.99-1-1.73a2 2 0 0 1 2-2zM7.5 13a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zm9 0a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"/></svg>`;

const SUGGESTIONS = [
  "Take me to the kitchen",
  "Take me to nearest poi",
  "Cancel navigation",
];

class ChatBotUI {
  private _fab: HTMLButtonElement | null = null;
  private _panel: HTMLDivElement | null = null;
  private _backdrop: HTMLDivElement | null = null;
  private _messagesEl: HTMLDivElement | null = null;
  private _inputEl: HTMLInputElement | null = null;
  private _sendBtn: HTMLButtonElement | null = null;
  private _isOpen = false;
  private _isProcessing = false;

  constructor() {
    this._injectStyles();
    this._buildFAB();
    this._buildPanel();
  }

  // ─────────────────────────────────────────────────
  // Inject CSS (the import above handles bundling;
  // this is a fallback for environments that don't
  // process CSS imports)
  // ─────────────────────────────────────────────────
  private _injectStyles(): void {
    if (document.getElementById("chatbot-styles-injected")) return;

    const link = document.createElement("style");
    link.id = "chatbot-styles-injected";

    // Fetch the CSS file and inject it
    fetch(new URL("./chatbot.css", import.meta.url).href)
      .then((r) => r.text())
      .then((css) => {
        link.textContent = css;
        document.head.appendChild(link);
      })
      .catch(() => {
        // CSS was already loaded by the bundler import
      });
  }

  // ─────────────────────────────────────────────────
  // FAB Button (bottom-left)
  // ─────────────────────────────────────────────────
  private _buildFAB(): void {
    this._fab = document.createElement("button");
    this._fab.className = "chatbot-fab";
    this._fab.setAttribute("aria-label", "Open AI Assistant");
    this._fab.innerHTML = `${ICON_CHAT}<span class="chatbot-fab-badge"></span>`;

    this._fab.addEventListener("click", () => this.open());
    this._fab.addEventListener("touchend", (e) => {
      e.preventDefault();
      this.open();
    });

    document.body.appendChild(this._fab);
  }

  // ─────────────────────────────────────────────────
  // Chat Panel
  // ─────────────────────────────────────────────────
  private _buildPanel(): void {
    // Backdrop
    this._backdrop = document.createElement("div");
    this._backdrop.className = "chatbot-backdrop";
    this._backdrop.addEventListener("click", () => this.close());
    document.body.appendChild(this._backdrop);

    // Panel
    this._panel = document.createElement("div");
    this._panel.className = "chatbot-panel";

    // Header
    const header = document.createElement("div");
    header.className = "chatbot-header";
    header.innerHTML = `
      <div class="chatbot-header-left">
        <div class="chatbot-avatar">${ICON_BOT}</div>
        <div class="chatbot-title-group">
          <div class="chatbot-title">SpaceCheck XR Assistant</div>
          <div class="chatbot-subtitle">AI-powered navigation help</div>
        </div>
      </div>
    `;

    const closeBtn = document.createElement("button");
    closeBtn.className = "chatbot-close-btn";
    closeBtn.innerHTML = ICON_CLOSE;
    closeBtn.addEventListener("click", () => this.close());
    header.appendChild(closeBtn);

    this._panel.appendChild(header);

    // Messages container
    this._messagesEl = document.createElement("div");
    this._messagesEl.className = "chatbot-messages";
    this._panel.appendChild(this._messagesEl);

    // Welcome message
    this._addWelcome();

    // Suggestions
    const suggestionsEl = document.createElement("div");
    suggestionsEl.className = "chatbot-suggestions";
    SUGGESTIONS.forEach((text) => {
      const chip = document.createElement("button");
      chip.className = "chatbot-suggestion";
      chip.textContent = text;
      chip.addEventListener("click", () => this._handleSend(text));
      suggestionsEl.appendChild(chip);
    });
    this._panel.appendChild(suggestionsEl);

    // Input bar
    const inputBar = document.createElement("div");
    inputBar.className = "chatbot-input-bar";

    this._inputEl = document.createElement("input");
    this._inputEl.className = "chatbot-input";
    this._inputEl.type = "text";
    this._inputEl.placeholder = "Ask me anything...";
    this._inputEl.setAttribute("autocomplete", "off");

    const stopProp = (e: Event) => e.stopPropagation();
    this._inputEl.addEventListener("click", stopProp);
    this._inputEl.addEventListener("mousedown", stopProp);
    this._inputEl.addEventListener("touchstart", stopProp);
    this._inputEl.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        this._handleSend();
      }
    });
    this._inputEl.addEventListener("keyup", stopProp);
    this._inputEl.addEventListener("keypress", stopProp);
    this._inputEl.addEventListener("input", stopProp);

    this._sendBtn = document.createElement("button");
    this._sendBtn.className = "chatbot-send-btn";
    this._sendBtn.innerHTML = ICON_SEND;
    this._sendBtn.addEventListener("click", () => this._handleSend());

    inputBar.appendChild(this._inputEl);
    inputBar.appendChild(this._sendBtn);
    this._panel.appendChild(inputBar);

    document.body.appendChild(this._panel);
  }

  // ─────────────────────────────────────────────────
  // Welcome
  // ─────────────────────────────────────────────────
  private _addWelcome(): void {
    if (!this._messagesEl) return;

    const welcome = document.createElement("div");
    welcome.className = "chatbot-welcome";
    welcome.innerHTML = `
      <div class="chatbot-welcome-icon">${ICON_BOT}</div>
      <h3>Hi there!</h3>
      <p>I can help you navigate, find places, take snapshots, and more. Just ask!</p>
    `;
    this._messagesEl.appendChild(welcome);
  }

  // ─────────────────────────────────────────────────
  // Open / Close
  // ─────────────────────────────────────────────────
  open(): void {
    if (this._isOpen) return;
    this._isOpen = true;

    document.body.classList.add("chatbot-open");

    const fabMenuApi = (window as any).FABMenu;
    if (fabMenuApi && typeof fabMenuApi.close === "function") {
      fabMenuApi.close();
    }

    this._panel?.classList.add("open");
    this._backdrop?.classList.add("active");
    this._fab?.classList.add("has-panel-open");

    setTimeout(() => this._inputEl?.focus(), 400);
  }

  close(): void {
    if (!this._isOpen) return;
    this._isOpen = false;

    document.body.classList.remove("chatbot-open");

    this._panel?.classList.remove("open");
    this._backdrop?.classList.remove("active");
    this._fab?.classList.remove("has-panel-open");
  }

  // ─────────────────────────────────────────────────
  // Send Message
  // ─────────────────────────────────────────────────
  private async _handleSend(overrideText?: string): Promise<void> {
    const text = overrideText || this._inputEl?.value.trim() || "";
    if (!text || this._isProcessing) return;

    // Clear input
    if (this._inputEl) this._inputEl.value = "";

    // Show user message
    this._addMessage(text, "user");

    // Show typing indicator
    this._isProcessing = true;
    this._setButtonLoading(true);
    const typingEl = this._addTypingIndicator();

    try {
      const response: BotResponse = await processMessage(text);

      // Remove typing
      typingEl?.remove();

      const isNavAction =
        response.action?.action === "navigate" ||
        response.action?.action === "navigate_nearest" ||
        response.action?.action === "navigate_person";

      const isCancelAction = response.action?.action === "cancel_navigation";

      if ((isNavAction || isCancelAction) && response.action) {
        const result = await executeAction(response.action);
        if (result.success) {
          this._addMessage(response.text, "bot", response.action, response.actionLabel);
          setTimeout(() => this.close(), 800);
        } else {
          this._addMessage(
            result.message || response.text,
            "bot",
            response.action,
            response.actionLabel
          );
        }
      } else if (response.action && response.action.action !== "none") {
        // Non-navigation actions that modify UI (search, people, camera, etc.)
        // Execute immediately too
        await executeAction(response.action);
        this._addMessage(response.text, "bot");
      } else {
        // Pure text response or info
        this._addMessage(response.text, "bot", response.action, response.actionLabel);
      }
    } catch (e) {
      typingEl?.remove();
      this._addMessage(
        "Sorry, something went wrong. Please try again.",
        "bot"
      );
    } finally {
      this._isProcessing = false;
      this._setButtonLoading(false);
    }
  }

  // ─────────────────────────────────────────────────
  // Render messages
  // ─────────────────────────────────────────────────
  private _addMessage(
    text: string,
    sender: "user" | "bot",
    action?: ActionPayload | null,
    actionLabel?: string | null
  ): void {
    if (!this._messagesEl) return;

    const bubble = document.createElement("div");
    bubble.className = `chatbot-msg ${sender}`;

    // Simple markdown-like formatting: **bold** and newlines
    const formatted = text
      .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
      .replace(/\n/g, "<br>");
    bubble.innerHTML = formatted;

    // Action button
    if (action && actionLabel) {
      const btn = document.createElement("button");
      btn.className = "chatbot-action-btn";
      btn.innerHTML = `${ICON_NAV}<span>${actionLabel}</span>`;

      btn.addEventListener("click", async () => {
        btn.classList.add("executed");
        btn.innerHTML = `<span>Done!</span>`;

        const result = await executeAction(action);

        if (!result.success && result.message) {
          this._addMessage(result.message, "bot");
        }

        // Close panel after navigation actions
        if (
          action.action === "navigate" ||
          action.action === "navigate_nearest" ||
          action.action === "navigate_person"
        ) {
          setTimeout(() => this.close(), 600);
        }
      });

      bubble.appendChild(document.createElement("br"));
      bubble.appendChild(btn);
    }

    this._messagesEl.appendChild(bubble);
    this._scrollToBottom();
  }

  private _addTypingIndicator(): HTMLDivElement {
    const el = document.createElement("div");
    el.className = "chatbot-typing";
    el.innerHTML = `
      <div class="chatbot-typing-dot"></div>
      <div class="chatbot-typing-dot"></div>
      <div class="chatbot-typing-dot"></div>
    `;

    this._messagesEl?.appendChild(el);
    this._scrollToBottom();
    return el;
  }

  private _scrollToBottom(): void {
    if (this._messagesEl) {
      requestAnimationFrame(() => {
        this._messagesEl!.scrollTop = this._messagesEl!.scrollHeight;
      });
    }
  }

  private _setButtonLoading(loading: boolean): void {
    if (this._sendBtn) {
      this._sendBtn.disabled = loading;
    }
    if (this._inputEl) {
      this._inputEl.disabled = loading;
    }
  }
}

// ─────────────────────────────────────────────────
// Public init function
// ─────────────────────────────────────────────────
let _instance: ChatBotUI | null = null;

export function initChatBot(): void {
  if (_instance) return;

  // The zcomp reference (window.ZComponentInstance) is set automatically
  // by DestinationSearchUI on first navigation. ChatBotActions reads it
  // via getZComp() fallback, so no manual wiring needed.

  _instance = new ChatBotUI();
  console.log("[ChatBot] Initialized");
}

export { ChatBotUI };
