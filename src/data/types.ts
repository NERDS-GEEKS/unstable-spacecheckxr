// ═══════════════════════════════════════════════════════════════
// SHARED TYPE DEFINITIONS
// All TypeScript interfaces used across the app
// ═══════════════════════════════════════════════════════════════

// ────────────────────────────────────────────────
// AUTH TYPES
// ────────────────────────────────────────────────
export interface AuthData {
    name: string;
    email: string;
    timestamp: number;
    userType?: 'staff' | 'customer';
    role?: string;
    skills?: string;
    hobbies?: string;
    about?: string;
}

// ────────────────────────────────────────────────
// DESTINATION TYPES
// ────────────────────────────────────────────────
export interface ConstructorProps {
    showSearchBar?: boolean;
    showCategories?: boolean;
    searchPlaceholder?: string;
}

export interface Destination {
    id: string;
    name: string | (() => string);
    category: string;
    description?: string;
    position: () => [number, number, number];
}

export interface DistanceDestination {
    id: string;
    name: string;
    category: string;
    position: [number, number, number] | (() => [number, number, number]);
}

// ────────────────────────────────────────────────
// PEOPLE TYPES
// ────────────────────────────────────────────────
export interface Person {
    name: string;
    email: string;
    latestId: number;
    position: [number, number, number];
    floor?: number;
    lastSeen?: string;
}

// ────────────────────────────────────────────────
// GLOBAL WINDOW EXTENSIONS
// ────────────────────────────────────────────────
declare global {
    interface Window {
        APP_USER?: {
            name: string;
            email: string;
            userType?: 'staff' | 'customer';
            role?: string;
            skills?: string;
            hobbies?: string;
            about?: string;
            userId?: string;
        };
        selectedUser?: {
            email: string;
            name: string;
            position?: { x: number; y: number; z: number };
            floor?: number;
            lastSeen?: string;
            role?: string;
            skills?: string;
            hobbies?: string;
            about?: string;
        };
        selectedX?: number;
        selectedY?: number;
        selectedZ?: number;
    }
}

export { };
