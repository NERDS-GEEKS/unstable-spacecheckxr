import { Component, ContextManager } from "@zcomponent/core";
import { useOverlay } from "@zcomponent/core";
import { supabase } from "../data/supabaseClient";

interface ConstructorProps {
    delayMinutes?: number;
}

// ── Feedback frequency throttle (module-level, avoids static readonly) ──
var FEEDBACK_LAST_SHOWN_KEY = 'navme_feedback_last_shown';
var FEEDBACK_SUBMITTED_KEY  = 'navme_feedback_submitted_at';
var FEEDBACK_AUTO_COOLDOWN  = 24 * 60 * 60 * 1000;      // 24 hours
var FEEDBACK_SUBMIT_COOLDOWN = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * @zcomponent
 * FeedbackPopup — Shows a glassmorphic feedback form after the user
 * has been on the site for a configurable number of minutes (default: 10).
 */
export class FeedbackPopup extends Component<ConstructorProps> {
    private _overlay: HTMLDivElement | null = null;
    private _popup: HTMLDivElement | null = null;
    private _thankYouPopup: HTMLDivElement | null = null;
    private _whatsappPopup: HTMLDivElement | null = null;
    private _delayMs: number;
    private _hasShown = false;
    private _feedbackSubmitted = false;

    constructor(contextManager: ContextManager, constructorProps: ConstructorProps) {
        super(contextManager, constructorProps);
        this._delayMs = ((constructorProps?.delayMinutes ?? 10) * 60 * 1000);
        this._createUI();
    }

    /* ──────────────── UI CREATION ──────────────── */

    private _createUI(): void {
        const overlay = useOverlay(this.contextManager);
        this.register(overlay, (overlayElement) => {
            if (!overlayElement) return;
            this._overlay = overlayElement;
            this._injectStyles();
            this._buildFeedbackPopup();
            this._buildThankYouPopup();
            this._buildWhatsAppPopup();
            this._setupFABListeners();
            this._schedulePopup();
        });
    }

    private _injectStyles(): void {
        if (document.getElementById('feedback-popup-styles')) return;

        const style = document.createElement('style');
        style.id = 'feedback-popup-styles';
        style.textContent = `
      /* ═══════════════════════════════════════════════════════
         FEEDBACK POPUP — iOS 26 Glassmorphic Design
         ═══════════════════════════════════════════════════════ */

      .feedback-backdrop {
        position: fixed;
        inset: 0;
        z-index: 11000;
        background: rgba(0, 0, 0, 0.45);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        display: flex;
        align-items: center;
        justify-content: center;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.35s cubic-bezier(0.4, 0, 0.2, 1);
      }
      .feedback-backdrop.visible {
        opacity: 1;
        pointer-events: auto;
      }

      .feedback-panel {
        width: 90%;
        max-width: 420px;
        background: linear-gradient(180deg,
          rgba(255, 255, 255, 0.18) 0%,
          rgba(255, 255, 255, 0.10) 100%);
        backdrop-filter: blur(40px) saturate(200%) brightness(1.05);
        -webkit-backdrop-filter: blur(40px) saturate(200%) brightness(1.05);
        border: 1px solid rgba(255, 255, 255, 0.35);
        border-radius: 28px;
        padding: 28px 24px 24px;
        box-shadow:
          0 16px 48px rgba(0, 0, 0, 0.22),
          0 4px 12px rgba(59, 130, 246, 0.08),
          inset 0 1px 0 rgba(255, 255, 255, 0.5);
        transform: translateY(30px) scale(0.95);
        opacity: 0;
        transition: all 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
        font-family: 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Inter', sans-serif;
        -webkit-font-smoothing: antialiased;
        position: relative;
      }
      .feedback-backdrop.visible .feedback-panel {
        transform: translateY(0) scale(1);
        opacity: 1;
      }

      /* Close (X) button */
      .feedback-close-btn {
        position: absolute;
        top: -10px;
        right: -10px;
        width: 34px;
        height: 34px;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgba(200, 50, 50, 0.8);
        backdrop-filter: blur(10px);
        border: 2px solid rgba(255, 255, 255, 0.4);
        border-radius: 50%;
        cursor: pointer;
        transition: all 0.22s ease;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
        z-index: 2;
      }
      .feedback-close-btn:hover {
        background: rgba(220, 60, 60, 0.9);
        transform: scale(1.08);
      }
      .feedback-close-btn svg {
        width: 16px;
        height: 16px;
        color: white;
        stroke: white;
      }

      /* Icon header */
      .feedback-icon-wrap {
        width: 56px;
        height: 56px;
        margin: 0 auto 16px;
        border-radius: 18px;
        background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%);
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow:
          0 0 20px rgba(59, 130, 246, 0.4),
          0 0 40px rgba(59, 130, 246, 0.15);
      }
      .feedback-icon-wrap svg {
        width: 28px;
        height: 28px;
        stroke: white;
        fill: none;
      }

      /* Title */
      .feedback-title {
        font-size: 18px;
        font-weight: 700;
        color: rgba(255, 255, 255, 0.95);
        text-align: center;
        margin: 0 0 6px;
        letter-spacing: -0.2px;
      }

      .feedback-subtitle {
        font-size: 13px;
        color: rgba(255, 255, 255, 0.55);
        text-align: center;
        margin: 0 0 20px;
      }

      /* Textarea */
      .feedback-textarea {
        width: 100%;
        min-height: 130px;
        padding: 14px 16px;
        background: rgba(255, 255, 255, 0.12);
        border: 1.5px solid rgba(255, 255, 255, 0.25);
        border-radius: 14px;
        color: rgba(255, 255, 255, 0.95);
        font-size: 14px;
        font-family: inherit;
        line-height: 1.5;
        resize: vertical;
        outline: none;
        transition: all 0.25s ease;
        box-shadow:
          inset 0 2px 6px rgba(0, 0, 0, 0.06),
          inset 0 1px 0 rgba(255, 255, 255, 0.15);
      }
      .feedback-textarea::placeholder {
        color: rgba(255, 255, 255, 0.4);
        font-weight: 400;
      }
      .feedback-textarea:focus {
        background: rgba(255, 255, 255, 0.18);
        border-color: rgba(59, 130, 246, 0.7);
        box-shadow:
          0 0 0 4px rgba(59, 130, 246, 0.15),
          inset 0 1px 0 rgba(255, 255, 255, 0.2);
      }

      /* Actions row */
      .feedback-actions {
        display: flex;
        gap: 10px;
        margin-top: 18px;
      }

      .feedback-btn-skip {
        flex: 1;
        padding: 13px 18px;
        background: rgba(255, 255, 255, 0.1);
        border: 1.5px solid rgba(255, 255, 255, 0.25);
        color: rgba(255, 255, 255, 0.8);
        border-radius: 12px;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.25s ease;
      }
      .feedback-btn-skip:hover {
        background: rgba(255, 255, 255, 0.18);
        border-color: rgba(255, 255, 255, 0.4);
      }

      .feedback-btn-submit {
        flex: 1.6;
        padding: 13px 22px;
        background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%);
        color: white;
        border: none;
        border-radius: 12px;
        font-size: 14px;
        font-weight: 700;
        letter-spacing: 0.2px;
        cursor: pointer;
        box-shadow:
          0 6px 20px rgba(59, 130, 246, 0.4),
          inset 0 1px 0 rgba(255, 255, 255, 0.2);
        transition: all 0.28s cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      .feedback-btn-submit:hover {
        background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
        box-shadow:
          0 8px 28px rgba(59, 130, 246, 0.5),
          inset 0 1px 0 rgba(255, 255, 255, 0.25);
        transform: translateY(-2px);
      }
      .feedback-btn-submit:active {
        transform: scale(0.97);
      }
      .feedback-btn-submit:disabled {
        opacity: 0.5;
        pointer-events: none;
      }

      /* ═══════════ THANK-YOU POPUP ═══════════ */

      .thankyou-panel {
        width: 85%;
        max-width: 360px;
        background: linear-gradient(180deg,
          rgba(255, 255, 255, 0.18) 0%,
          rgba(255, 255, 255, 0.10) 100%);
        backdrop-filter: blur(40px) saturate(200%) brightness(1.05);
        -webkit-backdrop-filter: blur(40px) saturate(200%) brightness(1.05);
        border: 1px solid rgba(255, 255, 255, 0.35);
        border-radius: 28px;
        padding: 32px 24px 28px;
        text-align: center;
        box-shadow:
          0 16px 48px rgba(0, 0, 0, 0.22),
          inset 0 1px 0 rgba(255, 255, 255, 0.5);
        transform: translateY(30px) scale(0.95);
        opacity: 0;
        transition: all 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
        font-family: 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Inter', sans-serif;
        position: relative;
      }
      .feedback-backdrop.visible .thankyou-panel {
        transform: translateY(0) scale(1);
        opacity: 1;
      }

      .thankyou-check {
        width: 60px;
        height: 60px;
        margin: 0 auto 18px;
        border-radius: 50%;
        background: linear-gradient(135deg, #22c55e 0%, #16a34a 100%);
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow:
          0 0 24px rgba(34, 197, 94, 0.45),
          0 0 48px rgba(34, 197, 94, 0.15);
        animation: thankyou-pop 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
      }
      @keyframes thankyou-pop {
        0% { transform: scale(0); }
        100% { transform: scale(1); }
      }
      .thankyou-check svg {
        width: 30px;
        height: 30px;
        stroke: white;
        fill: none;
        stroke-width: 3;
        stroke-linecap: round;
        stroke-linejoin: round;
      }

      .thankyou-title {
        font-size: 20px;
        font-weight: 700;
        color: rgba(255, 255, 255, 0.95);
        margin: 0 0 8px;
      }

      .thankyou-text {
        font-size: 14px;
        color: rgba(255, 255, 255, 0.55);
        margin: 0 0 22px;
        line-height: 1.4;
      }

      .thankyou-close-btn {
        position: absolute;
        top: -10px;
        right: -10px;
        width: 34px;
        height: 34px;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgba(200, 50, 50, 0.8);
        backdrop-filter: blur(10px);
        border: 2px solid rgba(255, 255, 255, 0.4);
        border-radius: 50%;
        cursor: pointer;
        transition: all 0.22s ease;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
        z-index: 2;
      }
      .thankyou-close-btn:hover {
        background: rgba(220, 60, 60, 0.9);
        transform: scale(1.08);
      }
      .thankyou-close-btn svg {
        width: 16px;
        height: 16px;
        stroke: white;
      }

      /* Feedback & WhatsApp are opened via FABMenu (fab-feedback-click / fab-whatsapp-click), not standalone FABs */

      /* ═══════════ WHATSAPP CONFIRMATION POPUP ═══════════ */

      .whatsapp-panel {
        width: 85%;
        max-width: 380px;
        background: linear-gradient(180deg,
          rgba(255, 255, 255, 0.18) 0%,
          rgba(255, 255, 255, 0.10) 100%);
        backdrop-filter: blur(40px) saturate(200%) brightness(1.05);
        -webkit-backdrop-filter: blur(40px) saturate(200%) brightness(1.05);
        border: 1px solid rgba(255, 255, 255, 0.35);
        border-radius: 28px;
        padding: 32px 24px 28px;
        text-align: center;
        box-shadow:
          0 16px 48px rgba(0, 0, 0, 0.22),
          inset 0 1px 0 rgba(255, 255, 255, 0.5);
        transform: translateY(30px) scale(0.95);
        opacity: 0;
        transition: all 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
        font-family: 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Inter', sans-serif;
        position: relative;
      }
      .feedback-backdrop.visible .whatsapp-panel {
        transform: translateY(0) scale(1);
        opacity: 1;
      }

      .whatsapp-icon-wrap {
        width: 64px;
        height: 64px;
        margin: 0 auto 18px;
        border-radius: 50%;
        background: linear-gradient(135deg, #25D366 0%, #128C7E 100%);
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow:
          0 0 24px rgba(37, 211, 102, 0.45),
          0 0 48px rgba(37, 211, 102, 0.15);
        animation: thankyou-pop 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
      }
      .whatsapp-icon-wrap svg {
        width: 34px;
        height: 34px;
        fill: white;
      }

      .whatsapp-title {
        font-size: 18px;
        font-weight: 700;
        color: rgba(255, 255, 255, 0.95);
        margin: 0 0 8px;
      }

      .whatsapp-text {
        font-size: 14px;
        color: rgba(255, 255, 255, 0.6);
        margin: 0 0 24px;
        line-height: 1.5;
      }

      .whatsapp-actions {
        display: flex;
        gap: 10px;
      }

      .whatsapp-btn-cancel {
        flex: 1;
        padding: 13px 18px;
        background: rgba(255, 255, 255, 0.1);
        border: 1.5px solid rgba(255, 255, 255, 0.25);
        color: rgba(255, 255, 255, 0.8);
        border-radius: 14px;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.25s ease;
      }
      .whatsapp-btn-cancel:hover {
        background: rgba(255, 255, 255, 0.18);
        border-color: rgba(255, 255, 255, 0.4);
      }

      .whatsapp-btn-continue {
        flex: 1.4;
        padding: 13px 22px;
        background: linear-gradient(135deg, #25D366 0%, #128C7E 100%);
        color: white;
        border: none;
        border-radius: 14px;
        font-size: 14px;
        font-weight: 700;
        letter-spacing: 0.2px;
        cursor: pointer;
        box-shadow:
          0 6px 20px rgba(37, 211, 102, 0.4),
          inset 0 1px 0 rgba(255, 255, 255, 0.2);
        transition: all 0.28s cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      .whatsapp-btn-continue:hover {
        background: linear-gradient(135deg, #128C7E 0%, #075E54 100%);
        box-shadow:
          0 8px 28px rgba(37, 211, 102, 0.5),
          inset 0 1px 0 rgba(255, 255, 255, 0.25);
        transform: translateY(-2px);
      }
      .whatsapp-btn-continue:active {
        transform: scale(0.97);
      }

      .whatsapp-close-btn {
        position: absolute;
        top: -10px;
        right: -10px;
        width: 34px;
        height: 34px;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgba(200, 50, 50, 0.8);
        backdrop-filter: blur(10px);
        border: 2px solid rgba(255, 255, 255, 0.4);
        border-radius: 50%;
        cursor: pointer;
        transition: all 0.22s ease;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
        z-index: 2;
      }
      .whatsapp-close-btn:hover {
        background: rgba(220, 60, 60, 0.9);
        transform: scale(1.08);
      }
      .whatsapp-close-btn svg {
        width: 16px;
        height: 16px;
        stroke: white;
      }

      /* Premium dark-glass override */
      .feedback-backdrop {
        background:
          radial-gradient(circle at 18% 18%, rgba(37, 99, 235, 0.16), transparent 26%),
          radial-gradient(circle at 82% 18%, rgba(148, 163, 184, 0.08), transparent 22%),
          linear-gradient(145deg, rgba(10, 10, 10, 0.84) 0%, rgba(18, 18, 18, 0.78) 52%, rgba(33, 33, 35, 0.72) 100%);
        backdrop-filter: blur(18px) saturate(145%);
        -webkit-backdrop-filter: blur(18px) saturate(145%);
      }

      @keyframes feedbackGlassFloat {
        0%,
        100% {
          translate: 0 0;
        }

        50% {
          translate: 0 -4px;
        }
      }

      .feedback-panel,
      .thankyou-panel,
      .whatsapp-panel {
        background:
          linear-gradient(155deg, rgba(255, 255, 255, 0.07) 0%, rgba(255, 255, 255, 0.02) 22%, rgba(255, 255, 255, 0.01) 100%),
          linear-gradient(145deg, rgba(11, 11, 14, 0.78) 0%, rgba(28, 28, 32, 0.58) 100%);
        backdrop-filter: blur(20px) saturate(140%);
        -webkit-backdrop-filter: blur(20px) saturate(140%);
        border: 1px solid transparent;
        border-radius: 30px;
        box-shadow:
          0 20px 60px rgba(0, 0, 0, 0.6),
          0 0 0 1px rgba(255, 255, 255, 0.05) inset,
          0 0 34px rgba(37, 99, 235, 0.12);
        overflow: hidden;
        translate: 0 0;
      }

      .feedback-panel::before,
      .thankyou-panel::before,
      .whatsapp-panel::before {
        content: "";
        position: absolute;
        inset: 0;
        border-radius: 30px;
        background:
          linear-gradient(160deg, rgba(255, 255, 255, 0.12) 0%, rgba(255, 255, 255, 0.03) 22%, transparent 48%),
          radial-gradient(circle at top right, rgba(96, 165, 250, 0.14), transparent 34%);
        pointer-events: none;
      }

      .feedback-panel::after,
      .thankyou-panel::after,
      .whatsapp-panel::after {
        content: "";
        position: absolute;
        inset: auto -12% -28% 52%;
        height: 140px;
        border-radius: 50%;
        background: radial-gradient(circle, rgba(37, 99, 235, 0.14) 0%, transparent 72%);
        filter: blur(22px);
        opacity: 0.78;
        pointer-events: none;
      }

      .feedback-panel > *,
      .thankyou-panel > *,
      .whatsapp-panel > * {
        position: relative;
        z-index: 1;
      }

      .feedback-backdrop.visible .feedback-panel,
      .feedback-backdrop.visible .thankyou-panel,
      .feedback-backdrop.visible .whatsapp-panel {
        animation: feedbackGlassFloat 4.8s ease-in-out 0.45s infinite;
      }

      .feedback-close-btn,
      .thankyou-close-btn,
      .whatsapp-close-btn {
        top: 16px;
        right: 16px;
        width: 38px;
        height: 38px;
        background: rgba(255, 255, 255, 0.055);
        border: 1px solid rgba(255, 255, 255, 0.06);
        box-shadow:
          0 10px 24px rgba(0, 0, 0, 0.34),
          inset 0 1px 0 rgba(255, 255, 255, 0.08);
        backdrop-filter: blur(16px) saturate(135%);
        -webkit-backdrop-filter: blur(16px) saturate(135%);
      }

      .feedback-close-btn:hover,
      .thankyou-close-btn:hover,
      .whatsapp-close-btn:hover {
        background: rgba(17, 24, 39, 0.94);
        transform: translateY(-1px);
        box-shadow:
          0 12px 28px rgba(0, 0, 0, 0.38),
          0 0 18px rgba(59, 130, 246, 0.14);
      }

      .feedback-icon-wrap {
        background: linear-gradient(135deg, #0f2b68 0%, #2563eb 42%, #60a5fa 100%);
        box-shadow:
          0 0 22px rgba(59, 130, 246, 0.34),
          0 0 46px rgba(59, 130, 246, 0.14);
      }

      .thankyou-check {
        background: linear-gradient(135deg, #1d4ed8 0%, #60a5fa 100%);
        box-shadow:
          0 0 24px rgba(59, 130, 246, 0.36),
          0 0 48px rgba(59, 130, 246, 0.14);
      }

      .whatsapp-icon-wrap {
        box-shadow:
          0 0 24px rgba(37, 211, 102, 0.4),
          0 0 48px rgba(37, 211, 102, 0.14);
      }

      .feedback-title,
      .thankyou-title,
      .whatsapp-title {
        color: rgba(247, 250, 255, 0.96);
        letter-spacing: -0.04em;
      }

      .feedback-subtitle,
      .thankyou-text,
      .whatsapp-text {
        color: rgba(188, 204, 232, 0.76);
      }

      .feedback-textarea {
        background: rgba(6, 12, 24, 0.68);
        border: 1px solid rgba(148, 163, 184, 0.1);
        box-shadow:
          inset 0 1px 0 rgba(255, 255, 255, 0.05),
          inset 0 12px 28px rgba(0, 0, 0, 0.18);
      }

      .feedback-textarea::placeholder {
        color: rgba(135, 152, 180, 0.68);
      }

      .feedback-textarea:focus {
        background: rgba(9, 14, 28, 0.88);
        border-color: rgba(96, 165, 250, 0.44);
        box-shadow:
          0 0 0 4px rgba(37, 99, 235, 0.18),
          inset 0 1px 0 rgba(255, 255, 255, 0.05);
      }

      .feedback-btn-skip,
      .whatsapp-btn-cancel {
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(148, 163, 184, 0.12);
        color: rgba(238, 244, 255, 0.88);
      }

      .feedback-btn-skip:hover,
      .whatsapp-btn-cancel:hover {
        background: rgba(16, 24, 40, 0.92);
        border-color: rgba(96, 165, 250, 0.22);
        transform: translateY(-1px) scale(1.02);
      }

      .feedback-btn-submit {
        background: linear-gradient(135deg, #0f2b68 0%, #2563eb 42%, #60a5fa 100%);
        box-shadow:
          0 16px 30px rgba(37, 99, 235, 0.34),
          0 0 20px rgba(59, 130, 246, 0.18);
      }

      .feedback-btn-submit:hover {
        background: linear-gradient(135deg, #12357d 0%, #1d4ed8 42%, #60a5fa 100%);
        box-shadow:
          0 18px 34px rgba(37, 99, 235, 0.42),
          0 0 24px rgba(96, 165, 250, 0.22);
        transform: translateY(-2px) scale(1.02);
      }

      @media (prefers-reduced-motion: reduce) {
        .feedback-backdrop,
        .feedback-panel,
        .thankyou-panel,
        .whatsapp-panel,
        .thankyou-check,
        .whatsapp-icon-wrap,
        .feedback-btn-submit {
          animation: none !important;
          transition: none !important;
        }

        .feedback-backdrop.visible .feedback-panel,
        .feedback-backdrop.visible .thankyou-panel,
        .feedback-backdrop.visible .whatsapp-panel {
          animation: none !important;
          translate: 0 0 !important;
        }
      }

    `;
        document.head.appendChild(style);
    }

    /* ──────────────── FEEDBACK POPUP ──────────────── */

    private _buildFeedbackPopup(): void {
        if (!this._overlay) return;

        const backdrop = document.createElement('div');
        backdrop.className = 'feedback-backdrop';
        backdrop.id = 'feedback-popup-backdrop';
        backdrop.style.pointerEvents = 'none';
        backdrop.style.display = 'none';

        backdrop.innerHTML = `
      <div class="feedback-panel">
        <!-- Close X -->
        <button class="feedback-close-btn" id="feedback-close-x" aria-label="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>

        <!-- Icon -->
        <div class="feedback-icon-wrap">
          <svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
          </svg>
        </div>

        <!-- Title -->
        <h3 class="feedback-title">How is your experience with SpaceCheck XR?</h3>
        <p class="feedback-subtitle">We'd love to hear your thoughts</p>

        <!-- Textarea -->
        <textarea class="feedback-textarea" id="feedback-text"
          placeholder="Tell us what you liked, what could be better, or any suggestions you have. Your feedback helps us improve SpaceCheck XR for everyone!"></textarea>

        <!-- Buttons -->
        <div class="feedback-actions">
          <button class="feedback-btn-skip" id="feedback-skip">Skip</button>
          <button class="feedback-btn-submit" id="feedback-submit">Submit Feedback</button>
        </div>
      </div>
    `;

        this._overlay.appendChild(backdrop);
        this._popup = backdrop;

        // Event listeners
        const closeX = backdrop.querySelector('#feedback-close-x');
        const skipBtn = backdrop.querySelector('#feedback-skip');
        const submitBtn = backdrop.querySelector('#feedback-submit');

        closeX?.addEventListener('click', () => this._closeFeedback());
        skipBtn?.addEventListener('click', () => this._closeFeedback());
        submitBtn?.addEventListener('click', () => this._submitFeedback());

        // Also close on backdrop click
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) this._closeFeedback();
        });
    }

    /* ──────────────── THANK YOU POPUP ──────────────── */

    private _buildThankYouPopup(): void {
        if (!this._overlay) return;

        const backdrop = document.createElement('div');
        backdrop.className = 'feedback-backdrop';
        backdrop.id = 'thankyou-popup-backdrop';
        backdrop.style.pointerEvents = 'none';
        backdrop.style.display = 'none';

        backdrop.innerHTML = `
      <div class="thankyou-panel">
        <!-- Close X -->
        <button class="thankyou-close-btn" id="thankyou-close-x" aria-label="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>

        <!-- Check Icon -->
        <div class="thankyou-check">
          <svg viewBox="0 0 24 24">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        </div>

        <h3 class="thankyou-title">Thank You</h3>
        <p class="thankyou-text">Your feedback means a lot to us.<br>We'll use it to make SpaceCheck XR even better.</p>
      </div>
    `;

        this._overlay.appendChild(backdrop);
        this._thankYouPopup = backdrop;

        const closeX = backdrop.querySelector('#thankyou-close-x');
        closeX?.addEventListener('click', () => this._closeThankYou());

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) this._closeThankYou();
        });
    }

    /* ──────────────── TIMER ──────────────── */

    private _schedulePopup(): void {
        setTimeout(() => {
            if (this._hasShown || this._feedbackSubmitted) return;

            // Check cooldowns in localStorage
            try {
                var submittedAt = localStorage.getItem(FEEDBACK_SUBMITTED_KEY);
                if (submittedAt && Date.now() - Number(submittedAt) < FEEDBACK_SUBMIT_COOLDOWN) {
                    console.log('[Feedback] Suppressed: submitted within 7 days');
                    return;
                }
                var lastShown = localStorage.getItem(FEEDBACK_LAST_SHOWN_KEY);
                if (lastShown && Date.now() - Number(lastShown) < FEEDBACK_AUTO_COOLDOWN) {
                    console.log('[Feedback] Suppressed: shown within 24 hours');
                    return;
                }
            } catch (e) { /* localStorage unavailable */ }

            // Record that we showed it and display
            try { localStorage.setItem(FEEDBACK_LAST_SHOWN_KEY, String(Date.now())); } catch (e) {}
            this._showFeedback();
        }, this._delayMs);
    }

    /* ──────────────── SHOW / HIDE ──────────────── */

    private _showFeedback(fromButton = false): void {
        if (!this._popup) return;
        // Auto-popup (timer) respects _hasShown; button click always opens
        if (!fromButton && this._hasShown) return;
        this._hasShown = true;

        // Reset form state so user can submit again
        const textarea = this._popup.querySelector('#feedback-text') as HTMLTextAreaElement;
        const submitBtn = this._popup.querySelector('#feedback-submit') as HTMLButtonElement;
        if (textarea) textarea.value = '';
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Submit Feedback'; }

        this._popup.style.display = 'flex';
        this._popup.style.pointerEvents = 'auto';
        // Small delay to trigger CSS transition
        requestAnimationFrame(() => {
            this._popup?.classList.add('visible');
        });
    }

    private _closeFeedback(): void {
        if (!this._popup) return;
        this._popup.classList.remove('visible');
        this._popup.style.pointerEvents = 'none';
        // Hide after transition ends
        setTimeout(() => {
            if (this._popup && !this._popup.classList.contains('visible')) {
                this._popup.style.display = 'none';
            }
        }, 400);
    }

    private _showThankYou(): void {
        if (!this._thankYouPopup) return;
        this._thankYouPopup.style.display = 'flex';
        this._thankYouPopup.style.pointerEvents = 'auto';
        requestAnimationFrame(() => {
            this._thankYouPopup?.classList.add('visible');
        });

        // Auto-close after 3 seconds
        setTimeout(() => this._closeThankYou(), 3000);
    }

    private _closeThankYou(): void {
        if (!this._thankYouPopup) return;
        this._thankYouPopup.classList.remove('visible');
        this._thankYouPopup.style.pointerEvents = 'none';
        setTimeout(() => {
            if (this._thankYouPopup && !this._thankYouPopup.classList.contains('visible')) {
                this._thankYouPopup.style.display = 'none';
            }
        }, 400);
    }

    /* ──────────────── FLOATING ACTION BUTTONS ──────────────── */

    private _setupFABListeners(): void {
        window.addEventListener('fab-whatsapp-click', () => this._showWhatsApp());
        window.addEventListener('fab-feedback-click', () => this._showFeedback(true));
    }

    /* ──────────────── WHATSAPP POPUP ──────────────── */

    private _buildWhatsAppPopup(): void {
        if (!this._overlay) return;

        const backdrop = document.createElement('div');
        backdrop.className = 'feedback-backdrop';
        backdrop.id = 'whatsapp-popup-backdrop';
        backdrop.style.pointerEvents = 'none';
        backdrop.style.display = 'none';

        backdrop.innerHTML = `
      <div class="whatsapp-panel">
        <!-- Close X -->
        <button class="whatsapp-close-btn" id="whatsapp-close-x" aria-label="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>

        <!-- WhatsApp Icon -->
        <div class="whatsapp-icon-wrap">
          <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
          </svg>
        </div>

        <h3 class="whatsapp-title">Contact via WhatsApp</h3>
        <p class="whatsapp-text">You will be redirected to WhatsApp to contact the owner of the house.</p>

        <!-- Buttons -->
        <div class="whatsapp-actions">
          <button class="whatsapp-btn-cancel" id="whatsapp-cancel">Cancel</button>
          <button class="whatsapp-btn-continue" id="whatsapp-continue">Continue</button>
        </div>
      </div>
    `;

        this._overlay.appendChild(backdrop);
        this._whatsappPopup = backdrop;

        const closeX = backdrop.querySelector('#whatsapp-close-x');
        const cancelBtn = backdrop.querySelector('#whatsapp-cancel');
        const continueBtn = backdrop.querySelector('#whatsapp-continue');

        closeX?.addEventListener('click', () => this._closeWhatsApp());
        cancelBtn?.addEventListener('click', () => this._closeWhatsApp());
        continueBtn?.addEventListener('click', () => {
            this._closeWhatsApp();
            window.open('https://wa.me/917075570655', '_blank');
        });

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) this._closeWhatsApp();
        });
    }

    private _showWhatsApp(): void {
        if (!this._whatsappPopup) return;
        this._whatsappPopup.style.display = 'flex';
        this._whatsappPopup.style.pointerEvents = 'auto';
        requestAnimationFrame(() => {
            this._whatsappPopup?.classList.add('visible');
        });
    }

    private _closeWhatsApp(): void {
        if (!this._whatsappPopup) return;
        this._whatsappPopup.classList.remove('visible');
        this._whatsappPopup.style.pointerEvents = 'none';
        setTimeout(() => {
            if (this._whatsappPopup && !this._whatsappPopup.classList.contains('visible')) {
                this._whatsappPopup.style.display = 'none';
            }
        }, 400);
    }

    /* ──────────────── SUBMIT ──────────────── */

    private _getUserInfo(): { name: string; email: string } {
        // Try APP_USER first
        const appUser = (window as any).APP_USER;
        if (appUser?.name || appUser?.email) {
            return {
                name: appUser.name || appUser.email || 'Anonymous',
                email: appUser.email || ''
            };
        }

        // Fallback: localStorage (same storage key as auth.ts)
        try {
            const raw = localStorage.getItem('navme_auth_data');
            if (raw) {
                const data = JSON.parse(raw);
                return {
                    name: data.name || data.email || 'Anonymous',
                    email: data.email || ''
                };
            }
        } catch { /* ignore */ }

        return { name: 'Anonymous', email: '' };
    }

    private async _submitFeedback(): Promise<void> {
        const textarea = this._popup?.querySelector('#feedback-text') as HTMLTextAreaElement;
        const submitBtn = this._popup?.querySelector('#feedback-submit') as HTMLButtonElement;

        const feedbackText = textarea?.value?.trim();
        if (!feedbackText) {
            // Highlight if empty
            textarea.style.borderColor = 'rgba(239, 68, 68, 0.7)';
            textarea.style.boxShadow = '0 0 0 4px rgba(239, 68, 68, 0.15)';
            textarea.setAttribute('placeholder', 'Please write something before submitting...');
            setTimeout(() => {
                textarea.style.borderColor = '';
                textarea.style.boxShadow = '';
                textarea.setAttribute('placeholder', 'Tell us what you liked, what could be better, or any suggestions you have. Your feedback helps us improve SpaceCheck XR for everyone!');
            }, 2000);
            return;
        }

        // Disable submit while saving
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = 'Sending...';
        }

        const userInfo = this._getUserInfo();
        console.log('[Feedback] Submitting:', { user: userInfo.name, email: userInfo.email, feedback: feedbackText.substring(0, 50) + '...' });

        try {
            const { data, error } = await supabase
                .from('ar_ropin_feedback')
                .insert({
                    user_name: userInfo.name,
                    user_email: userInfo.email,
                    feedback: feedbackText
                });

            if (error) {
                console.error('[Feedback] ❌ Save failed:', JSON.stringify(error));
                alert('Failed to save feedback: ' + (error.message || JSON.stringify(error)));
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = 'Submit Feedback';
                }
                return;
            }

            console.log('[Feedback] ✅ Saved successfully:', data);
            this._feedbackSubmitted = true;
            try { localStorage.setItem(FEEDBACK_SUBMITTED_KEY, String(Date.now())); } catch (e) {}

            // Close feedback, show thank-you
            this._closeFeedback();
            setTimeout(() => this._showThankYou(), 350);

        } catch (e: any) {
            console.error('[Feedback] ❌ Exception:', e);
            alert('Error submitting feedback: ' + (e?.message || String(e)));
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Submit Feedback';
            }
        }
    }
}
