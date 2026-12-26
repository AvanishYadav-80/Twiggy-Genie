import type { CityName } from "./types.js";

export const CITY_COORDS: Record<CityName, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: {
    lat: 12.9716,
    lng: 77.5946,
    defaultAddress: "14, Indiranagar 100ft Rd, Bengaluru 560038",
  },
  Mumbai: {
    lat: 19.076,
    lng: 72.8777,
    defaultAddress: "42, Pali Hill, Bandra West, Mumbai 400050",
  },
  Delhi: {
    lat: 28.6139,
    lng: 77.209,
    defaultAddress: "18, Khan Market, New Delhi 110003",
  },
  Hyderabad: {
    lat: 17.385,
    lng: 78.4867,
    defaultAddress: "7, Road No 12, Banjara Hills, Hyderabad 500034",
  },
  Pune: {
    lat: 18.5204,
    lng: 73.8567,
    defaultAddress: "25, Lane 7, Koregaon Park, Pune 411001",
  },
  Chennai: {
    lat: 13.0827,
    lng: 80.2707,
    defaultAddress: "9, Khader Nawaz Khan Rd, Nungambakkam, Chennai 600006",
  },
};

export function normalizeCity(city?: string | null): string {
  if (!city) return "Bengaluru";
  const lower = city.trim().toLowerCase();
  const aliases: Record<string, CityName> = {
    bengaluru: "Bengaluru",
    bangalore: "Bengaluru",
    blr: "Bengaluru",
    mumbai: "Mumbai",
    bombay: "Mumbai",
    bom: "Mumbai",
    delhi: "Delhi",
    "new delhi": "Delhi",
    ncr: "Delhi",
    del: "Delhi",
    hyderabad: "Hyderabad",
    hyd: "Hyderabad",
    pune: "Pune",
    pnq: "Pune",
    chennai: "Chennai",
    madras: "Chennai",
    maa: "Chennai",
  };
  return aliases[lower] ?? city.trim();
}

export function getDefaultCoordsForCity(city: string): { lat: number; lng: number; defaultAddress: string } {
  const normalized = normalizeCity(city) as CityName;
  return CITY_COORDS[normalized] ?? CITY_COORDS.Bengaluru;
}

/**
 * Great-circle Haversine distance in kilometers.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Travel time model: urban Indian road distance ≈ 1.35x straight-line distance,
 * average scooter speed ≈ 22 km/h (~2.7 min/km), plus 4 min pickup/handoff overhead.
 */
export function calculateTravelMinutes(distanceKm: number): number {
  const roadKm = distanceKm * 1.35;
  const travel = Math.round(4 + roadKm * 2.5);
  return Math.max(5, Math.min(travel, 60));
}

export function calculateEtaMinutes(prepMinutes: number, distanceKm: number): number {
  return Math.round(prepMinutes + calculateTravelMinutes(distanceKm));
}
