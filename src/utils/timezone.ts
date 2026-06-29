import { getDisplayTimeZone } from "../data/featureFlags";

function toIanaTimeZone(tz: string): string {
  const normalized = String(tz || "").trim().toUpperCase();
  switch (normalized) {
    case "EST":
      return "America/New_York";
    default:
      return "America/New_York";
  }
}

function formatDateWithOptions(value: string | number | Date, options: Intl.DateTimeFormatOptions): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    ...options,
    timeZone: toIanaTimeZone(getDisplayTimeZone()),
  }).format(date);
}

export function formatDateInFeatureTimeZone(value: string | number | Date): string {
  return formatDateWithOptions(value, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export function formatDateTimeInFeatureTimeZone(value: string | number | Date): string {
  return formatDateWithOptions(value, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

/** Compact capture timestamp for PDF reports (e.g. Jun 03, 2026 10:00 AM). */
export function formatPdfCapturedAt(value: string | number | Date): string {
  return formatDateWithOptions(value, {
    month: "short",
    day: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

/** Internal only — dates still format in EST; label is not shown in the UI/PDF. */
export function getFeatureTimeZoneLabel(): string {
  return getDisplayTimeZone();
}
