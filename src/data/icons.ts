// ═══════════════════════════════════════════════════════════════
// ALL SVG ICONS
// Category icons and destination-specific icons in one file
// ═══════════════════════════════════════════════════════════════

// ────────────────────────────────────────────────
// CATEGORY ICONS (for filter chips)
// ────────────────────────────────────────────────
export const categoryIcons: Record<string, string> = {
    All: `
  <svg class="chip-icon" viewBox="0 0 14 14">
    <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="2"/>
  </svg>
  `,

    Office: `
  <svg class="chip-icon" viewBox="0 0 24 24">
    <path d="M4 20V6l8-3 8 3v14" fill="none" stroke="currentColor" stroke-width="2"/>
    <path d="M9 20v-6h6v6" fill="none" stroke="currentColor" stroke-width="2"/>
  </svg>
  `,

    washroom: `
  <svg class="chip-icon" viewBox="0 0 24 24">
    <path d="M12 2c4 6 6 9 6 12a6 6 0 1 1-12 0c0-3 2-6 6-12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
  </svg>
  `,

    Travles: `
  <svg class="chip-icon" viewBox="0 0 24 24">
    <rect x="4" y="6" width="16" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/>
    <path d="M8 10h8M8 14h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  </svg>
  `,

    Auditorium: `
  <svg class="chip-icon" viewBox="0 0 24 24">
    <path d="M4 16c4-4 12-4 16 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    <path d="M6 10h12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  </svg>
  `,

    Internship: `
  <svg class="chip-icon" viewBox="0 0 24 24">
    <path d="M12 4L2 9l10 5 10-5-10-5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
    <path d="M6 11v4c0 2 12 2 12 0v-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
    <path d="M12 14v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  </svg>
  `,

    Food: `
  <svg class="chip-icon" viewBox="0 0 24 24">
    <path d="M6 3v18M18 3v18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    <path d="M10 3v6M14 3v6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  </svg>
  `,
};

// ────────────────────────────────────────────────
// DESTINATION ICONS (for destination cards)
// ────────────────────────────────────────────────
export const destinationIcons: Record<string, string> = {
    "1e4a4fec00c1480d9d130a2cbf08c959": `
  <svg viewBox="0 0 24 24" class="destination-icon-svg">
    <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/>
    <path d="M12 10v5M12 7h.01" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
  </svg>
  `,

    "306ce60fc0a34f08b24d781bdcfee99f": `
  <svg viewBox="0 0 24 24" class="destination-icon-svg">
    <path d="M12 2c4 6 6 9 6 12a6 6 0 1 1-12 0c0-3 2-6 6-12z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
  `,

    "6e8c4e3bd5a74e708cedb78f8cba6135": `
  <svg viewBox="0 0 24 24" class="destination-icon-svg">
    <rect x="4" y="6" width="16" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2.2"/>
    <path d="M8 10h8M8 14h5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
  </svg>
  `,

    "ddb59d9a1b724e099a1b2816cd9409b4": `
  <svg viewBox="0 0 24 24" class="destination-icon-svg">
    <path d="M4 20V6l8-3 8 3v14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M9 20v-6h6v6" fill="none" stroke="currentColor" stroke-width="2.2"/>
  </svg>
  `,

    "505bf4e58d9940be88c1ae56175f23c4": `
  <svg viewBox="0 0 24 24" class="destination-icon-svg">
    <path d="M4 16c4-4 12-4 16 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M6 10h12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
  </svg>
  `,

    "d42b4c49888a4dae9081f2cafc077e74": `
  <svg viewBox="0 0 24 24" class="destination-icon-svg">
    <path d="M4 16c4-4 12-4 16 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M8 10h8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
  </svg>
  `,

    "7b1950ad62374494bcf2082e2bd3e50e": `
  <svg viewBox="0 0 24 24" class="destination-icon-svg">
    <path d="M4 16c4-4 12-4 16 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M10 10h4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
  </svg>
  `,

    "be41459d90394c3694ed771a9ce689b5": `
  <svg viewBox="0 0 24 24" class="destination-icon-svg">
    <path d="M6 3v18M18 3v18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M10 3v6M14 3v6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
  </svg>
  `,
};

// ────────────────────────────────────────────────
// DEFAULT ICON
// ────────────────────────────────────────────────
export const defaultDestinationIcon = `
<svg viewBox="0 0 24 24" class="destination-icon-svg">
  <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/>
</svg>
`;

// ────────────────────────────────────────────────
// HELPER FUNCTION
// ────────────────────────────────────────────────
export function getDestinationIcon(destinationId: string): string {
    return destinationIcons[destinationId] || defaultDestinationIcon;
}
