
export interface RoomInfoWithLocation {
    info_id: string;
    room_id: string;
    info_title: string;
    info_description: string;
    info_type: string;
    start_date: string;
    end_date: string;
    info_is_active: boolean;
    room_name: string;
    category_id: string;
    floor_no: number;
    node_id: number;
    pos_x: number;
    pos_y: number;
    pos_z: number;
    image_url: string;
}

import { supabase } from "./supabaseClient";

export const OfferRepository = {
    async getAllOffersWithLocation(): Promise<RoomInfoWithLocation[]> {
        const { data, error } = await supabase
            .from("ar_ropin_pois")
            .select("*");

        if (error) {
            console.error("Error fetching room info with location:", error);
            return [];
        }

        return (data || []) as RoomInfoWithLocation[];
    },

    async getOffersByRoomId(roomId: string): Promise<RoomInfoWithLocation[]> {
        const { data, error } = await supabase
            .from("ar_ropin_pois")
            .select("*")
            .eq("id", roomId);

        if (error) {
            console.error(`Error fetching info for room ${roomId}:`, error);
            return [];
        }

        return (data || []) as RoomInfoWithLocation[];
    }
};
