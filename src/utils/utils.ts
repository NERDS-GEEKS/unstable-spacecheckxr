// ═══════════════════════════════════════════════════════════════
// UTILITY FUNCTIONS
// JWT decoder, storage helpers, etc.
// ═══════════════════════════════════════════════════════════════

import { STORAGE_KEY, SEVEN_DAYS_MS, ICON_POSITION_STORAGE_KEY } from "../data/constants";
import type { AuthData } from "../data/types";

export {
  isWorldLocalizationReady,
  isNavGuidanceUiSuppressed,
} from "../../customtrackingui";

// ────────────────────────────────────────────────
// JWT DECODER
// ────────────────────────────────────────────────
export function decodeJwt(token: string): any {
    try {
        const base64Url = token.split('.')[1];
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const jsonPayload = decodeURIComponent(
            atob(base64)
                .split('')
                .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
                .join('')
        );
        return JSON.parse(jsonPayload);
    } catch (error) {
        console.error("Failed to decode JWT:", error);
        return null;
    }
}

// ────────────────────────────────────────────────
// AUTH STORAGE
// ────────────────────────────────────────────────
export function saveAuthToStorage(name: string, email: string): void {
    const data: AuthData = { name, email, timestamp: Date.now() };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

export function getAuthFromStorage(): AuthData | null {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;

        const data: AuthData = JSON.parse(raw);
        if (Date.now() - data.timestamp > SEVEN_DAYS_MS) {
            console.log("Auth session expired");
            localStorage.removeItem(STORAGE_KEY);
            return null;
        }
        return data;
    } catch (e) {
        console.error("Storage parse error", e);
        localStorage.removeItem(STORAGE_KEY);
        return null;
    }
}

export function clearAuthFromStorage(): void {
    localStorage.removeItem(STORAGE_KEY);
}

// ────────────────────────────────────────────────
// ICON POSITION STORAGE
// ────────────────────────────────────────────────
export function loadIconPosition(): 'left' | 'right' {
    try {
        const saved = localStorage.getItem(ICON_POSITION_STORAGE_KEY);
        if (saved === 'left' || saved === 'right') return saved;
    } catch (error) {
        console.warn('Could not load saved search icon position:', error);
    }
    return 'right';
}

export function saveIconPosition(position: 'left' | 'right'): void {
    try {
        localStorage.setItem(ICON_POSITION_STORAGE_KEY, position);
    } catch (error) {
        console.warn('Could not save search icon position:', error);
    }
}

// ────────────────────────────────────────────────
// PJ FORM VALIDATION (login + journey capture)
// ────────────────────────────────────────────────
export const NAME_VALIDATION_MESSAGE =
    "Please enter a valid name (minimum 3 characters).";
export const EMAIL_VALIDATION_MESSAGE =
    "Please enter a valid email address.";
export const MEDIA_VALIDATION_MESSAGE =
    "A 10-second screen recording and snapshot are required before continuing.";
export const RECORDING_VALIDATION_MESSAGE =
    "A 10-second screen recording is required before continuing.";
export const SNAPSHOT_VALIDATION_MESSAGE =
    "A snapshot is required before continuing.";

const EMAIL_PATTERN =
    /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

const NAME_PATTERN = /^[A-Za-z]+(?:\s+[A-Za-z]+)*$/;

export type ValidationResult = { valid: true } | { valid: false; message: string };

export function validateName(raw: string): ValidationResult {
    const name = raw.trim();
    if (name.length < 3) {
        return { valid: false, message: NAME_VALIDATION_MESSAGE };
    }
    if (/^\d+$/.test(name.replace(/\s/g, ""))) {
        return { valid: false, message: NAME_VALIDATION_MESSAGE };
    }
    if (!NAME_PATTERN.test(name)) {
        return { valid: false, message: NAME_VALIDATION_MESSAGE };
    }
    return { valid: true };
}

export function validateEmail(raw: string): ValidationResult {
    const email = raw.trim();
    if (!email || !EMAIL_PATTERN.test(email)) {
        return { valid: false, message: EMAIL_VALIDATION_MESSAGE };
    }
    return { valid: true };
}

export function validateMediaPresent(hasMedia: boolean): ValidationResult {
    if (!hasMedia) {
        return { valid: false, message: MEDIA_VALIDATION_MESSAGE };
    }
    return { valid: true };
}

export function validateRecordingPresent(hasVideo: boolean): ValidationResult {
    if (!hasVideo) {
        return { valid: false, message: RECORDING_VALIDATION_MESSAGE };
    }
    return { valid: true };
}

export function validateSnapshotPresent(hasSnapshot: boolean): ValidationResult {
    if (!hasSnapshot) {
        return { valid: false, message: SNAPSHOT_VALIDATION_MESSAGE };
    }
    return { valid: true };
}

export function validatePjUser(
    user: { name?: string; email?: string } | null | undefined,
): ValidationResult {
    if (!user) {
        return { valid: false, message: EMAIL_VALIDATION_MESSAGE };
    }
    const nameResult = validateName(user.name ?? "");
    if (!nameResult.valid) return nameResult;
    return validateEmail(user.email ?? "");
}

export function scrollToAndFocusField(
    field: HTMLElement | null | undefined,
): void {
    if (!field) return;
    field.scrollIntoView({ behavior: "smooth", block: "center" });
    if (
        field instanceof HTMLInputElement ||
        field instanceof HTMLTextAreaElement
    ) {
        field.focus({ preventScroll: true });
    }
}