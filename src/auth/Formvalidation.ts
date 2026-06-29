// Shared client-side validation for PJ login and journey forms.

export const NAME_VALIDATION_MESSAGE =
  "Please enter a valid name (minimum 3 characters).";
export const EMAIL_VALIDATION_MESSAGE =
  "Please enter a valid email address.";
export const MEDIA_VALIDATION_MESSAGE =
  "Please upload a screenshot or screen recording before continuing.";

const EMAIL_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

/** Letters and spaces only; at least 3 characters; not digits-only. */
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
