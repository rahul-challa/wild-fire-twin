import type { LonLat } from "./geo";

export const CATEGORIES = ["medical", "education", "emergency"] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Facility {
  lon: number;
  lat: number;
  category: Category;
  type: string;
  name: string;
}

/** Column-packed facilities.json, to keep the download small. */
export interface FacilityFile {
  types: { label: string; category: Category }[];
  /** [lon, lat, type index, name] */
  rows: [number, number, number, string][];
}

export const unpackFacilities = (f: FacilityFile): Facility[] =>
  f.rows.map(([lon, lat, t, name]) => {
    const type = f.types[t]!;
    return { lon, lat, category: type.category, type: type.label, name };
  });

export interface Weather {
  tempF: number;
  humidityPct: number;
  windMph: number;
  windFromDeg: number;
  gustMph: number;
  observedAt: string;
}

export interface Detection {
  lon: number;
  lat: number;
  /** Fire radiative power, MW. */
  frp: number;
  /** ISO UTC. */
  time: string;
  confidence: "low" | "nominal" | "high";
}

export interface Incident {
  name: string;
  kind: "wildfire" | "prescribed";
  lon: number;
  lat: number;
  acres: number | null;
  containedPct: number | null;
  county: string | null;
  discovered: string | null;
}

export interface Hotspot {
  id: string;
  lon: number;
  lat: number;
  county: string | null;
  detections: number;
  frpTotal: number;
  frpMax: number;
  firstSeen: string;
  lastSeen: string;
  incident: Incident | null;
  /** null when the weather service had no answer: never a made-up default. */
  weather: Weather | null;
  /** Facilities inside the projection at SNAPSHOT_HOURS; null without weather. */
  exposed: number | null;
}

export const SNAPSHOT_HOURS = 6;
export const WINDOW_HOURS = 48;

export interface Snapshot {
  generatedAt: string;
  sources: { name: string; ok: boolean; detail: string }[];
  hotspots: Hotspot[];
  incidents: Incident[];
  detections: Detection[];
  /** Detections per California calendar day, oldest first. */
  daily: { date: string; count: number }[];
}

export const at = (o: { lon: number; lat: number }): LonLat => [o.lon, o.lat];
