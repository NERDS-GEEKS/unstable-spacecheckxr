// ═══════════════════════════════════════════════════════════════
// DESTINATION DATA
// All destination arrays and mappings
// ═══════════════════════════════════════════════════════════════

import type { Destination, DistanceDestination } from "./types";

// ────────────────────────────────────────────────
// MAIN DESTINATIONS (for DestinationSearchUI)
// ────────────────────────────────────────────────
export const destinations: Destination[] = [
    {
        id: "a6ec6e1b26344a48851d3a83ef448a67",
        name: "Office",
        category: "Office",
        description: "An office is a physical or virtual space where administrative, professional, or clerical work is done, serving as a hub for an organization's planning, communication, and record-keeping, but the term also refers to a position of authority or duty, like the office of the president.",
        position: () => [-3.59, 0, 5.45],
    },
    {
        id: "b781af0587e9429fb86959a220a62bdd",
        name: "Dining room",
        category: "Dining room",
        description: "A dining room is a dedicated space, often next to the kitchen, centered around a table and chairs for eating meals, socializing, and family gatherings.",
        position: () => [2.43, -0.40, 7.13],
    },
    {
        id: "6668b7db8422483598579630b50ddfd0",
        name: "Car Garage",
        category: "Car Garage",
        description: "A car garage is a dedicated space for storing, maintaining, and repairing vehicles, often equipped with tools, equipment, and workbenches.",
        position: () => [8.39, -0.47, 13.2],
    },
    {
        id: "708bfe9106184654b97c3858cff9aade",
        name: "kitchen",
        category: "Kitchen",
        description: "A kitchen is a room or area equipped with appliances and facilities for cooking, preparing, and storing food.",
        position: () => [7.68, 0, 4.12],
    },
    {
        id: "f4f083780e324c2f8c2b0a42f894d5ce",
        name: "Break Fast",
        category: "Break Fast",
        description: "A breakfast room is a space designed for enjoying morning meals, often featuring a table, chairs, and sometimes a small kitchenette.",
        position: () => [4.89, -0.25, 13.4],
    },
    {
        id: "95775cd788d64b069f6a3c24711e40ab",
        name: "Great Room",
        category: "Great Room",
        description: "A great room is a versatile, open-concept space that combines living, dining, and sometimes kitchen areas, creating a unified and spacious environment.",
        position: () => [1.34, -0.25, 12.2],
    },
    {
        id: "7e333b27e526428d847da379ea7c3dda",
        name: () => {
            const user = window.selectedUser;
            if (!user) return "No user connected";
            return user.email || "Connected User";
        },
        category: "Friend",
        description: "Live location of connected user",
        position: () => [
            window.selectedX ?? 0,
            window.selectedY ?? 0,
            window.selectedZ ?? 0,
        ],
    },
];

// ────────────────────────────────────────────────
// DISTANCE DESTINATIONS (for DistanceCalculator)
// ────────────────────────────────────────────────
export const distanceDestinations: DistanceDestination[] = [
    { id: "a6ec6e1b26344a48851d3a83ef448a67", name: "Office", category: "Office", position: [-3.59, 0, 5.45] },
    { id: "b781af0587e9429fb86959a220a62bdd", name: "Dining room", category: "Dining Room", position: [2.43, -0.40, 7.13] },
    { id: "6668b7db8422483598579630b50ddfd0", name: "Car Garage", category: "Car Garage", position: [8.39, -0.47, 13.2] },
    { id: "708bfe9106184654b97c3858cff9aade", name: "Kitchen", category: "Kitchen", position: [7.68, 0, 4.12] },
    { id: "f4f083780e324c2f8c2b0a42f894d5ce", name: "Break Fast", category: "Break Fast", position: [4.89, -0.25, 13.4] },
    { id: "5389fd36a79640a0a1bd31f8c8bcd31e", name: "Sofa", category: "Sofa", position: [1.2, -0.25, 13.4] },
];

// ────────────────────────────────────────────────
// GET DYNAMIC USER DESTINATION
// ────────────────────────────────────────────────
export function getDynamicUserDestination(): DistanceDestination {
    return {
        id: "5389fd36a79640a0a1bd31f8c8bcd31e",
        name: window.selectedUser?.name ?? window.selectedUser?.email ?? "Dynamic Destination",
        category: "Sofa",
        position: () => [
            window.selectedX ?? 0,
            window.selectedY ?? 0,
            window.selectedZ ?? 0,
        ],
    };
}

// ────────────────────────────────────────────────
// NODE MAPPINGS (for scene navigation)
// ────────────────────────────────────────────────
export const nodeMap: Record<string, string> = {
    "a6ec6e1b26344a48851d3a83ef448a67": "Office0",
    "b781af0587e9429fb86959a220a62bdd": "Dining room0",
    "6668b7db8422483598579630b50ddfd0": "Car Garage0",
    "5558b7db8422483598579630b50ddfd0": "Kitchen0",
    "f4f083780e324c2f8c2b0a42f894d5ce": "Break fast0",
    "95775cd788d64b069f6a3c24711e40ab": "Great room0",
};

// ────────────────────────────────────────────────
// LAYER CLIP MAPPINGS (for animations)
// ────────────────────────────────────────────────
export const layerClipMap: Record<string, string> = {
    "a6ec6e1b26344a48851d3a83ef448a67": "Office0",
    "b781af0587e9429fb86959a220a62bdd": "Dining room0",
    "6668b7db8422483598579630b50ddfd0": "Car Garage0",
    "5558b7db8422483598579630b50ddfd0": "Kitchen0",
    "f4f083780e324c2f8c2b0a42f894d5ce": "Break fast0",
    "95775cd788d64b069f6a3c24711e40ab": "Great room0",
};
