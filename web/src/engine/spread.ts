import { fromLocalKm, GridIndex, toLocalKm, type LonLat } from "./geo";
import type { Facility } from "./types";

/**
 * Wind-driven elliptical fire growth.
 *
 *  - Forward rate of spread: 10% of the 10 m open wind speed
 *    (Cruz & Alexander 2019, a rule of thumb for dry fuels and strong wind).
 *  - Ellipse shape: length-to-breadth ratio from wind speed (Alexander 1985).
 *  - Humidity damping: a simple linear heuristic of this project, not a fuel-moisture model.
 *
 * Terrain, fuel type, spotting, roads, water and suppression are NOT modelled.
 */
export interface Conditions {
  windMph: number;
  /** Meteorological convention: the direction the wind blows FROM. */
  windFromDeg: number;
  humidityPct: number;
}

export interface SpreadRates {
  /** Forward (head), backing and maximum half-width growth, km per hour. */
  head: number;
  back: number;
  flank: number;
  /** Direction the head travels, degrees clockwise from north. */
  headingDeg: number;
  lengthToBreadth: number;
}

const KMH_PER_MPH = 1.609344;
const MIN_ROS_KMH = 0.05;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 1 at or below 20% RH, falling linearly to 0.15 at 80% and above. */
export const drynessFactor = (rh: number) => clamp(1 - ((rh - 20) / 60) * 0.85, 0.15, 1);

export function spreadRates(c: Conditions): SpreadRates {
  const windKmh = Math.max(0, c.windMph) * KMH_PER_MPH;
  const head = Math.max(MIN_ROS_KMH, 0.1 * windKmh * drynessFactor(c.humidityPct));
  const lb = clamp(1 + 0.0012 * windKmh ** 2.154, 1, 8);
  const root = Math.sqrt(lb * lb - 1);
  const back = (head * (lb - root)) / (lb + root);
  return {
    head,
    back,
    flank: (head + back) / 2 / lb,
    headingDeg: (((c.windFromDeg + 180) % 360) + 360) % 360,
    lengthToBreadth: lb,
  };
}

/** Closed ring for the projected perimeter `hours` after ignition. */
export function footprint(origin: LonLat, r: SpreadRates, hours: number, steps = 72): LonLat[] {
  const a = ((r.head + r.back) / 2) * hours;
  const b = r.flank * hours;
  const shift = ((r.head - r.back) / 2) * hours;
  const th = (r.headingDeg * Math.PI) / 180;
  const ring: LonLat[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const along = shift + a * Math.cos(t);
    const cross = b * Math.sin(t);
    ring.push(
      fromLocalKm(origin, along * Math.sin(th) + cross * Math.cos(th), along * Math.cos(th) - cross * Math.sin(th)),
    );
  }
  ring.push(ring[0]!);
  return ring;
}

/**
 * Hours until the perimeter reaches `p`.
 *
 * The ellipse grows self-similarly, so with s = 1/t the perimeter equation
 * ((x·s − c)/a)² + (y·s/b)² = 1 is a quadratic with exactly one positive root.
 * That gives arrival time directly, with no time-stepping.
 */
export function arrivalHours(origin: LonLat, r: SpreadRates, p: LonLat): number {
  const [e, n] = toLocalKm(origin, p);
  const th = (r.headingDeg * Math.PI) / 180;
  const along = e * Math.sin(th) + n * Math.cos(th);
  const cross = e * Math.cos(th) - n * Math.sin(th);
  if (Math.hypot(along, cross) < 1e-9) return 0;
  const a = (r.head + r.back) / 2;
  const c = (r.head - r.back) / 2;
  const A = (along / a) ** 2 + (cross / r.flank) ** 2;
  const B = (-2 * along * c) / (a * a);
  const C = (c / a) ** 2 - 1;
  return (2 * A) / (-B + Math.sqrt(B * B - 4 * A * C));
}

export interface Exposure {
  facility: Facility;
  etaHours: number;
}

/** Spatial join: facilities the projected perimeter reaches within `hours`, soonest first. */
export function exposedFacilities(
  origin: LonLat,
  c: Conditions,
  hours: number,
  index: GridIndex<Facility>,
): Exposure[] {
  const r = spreadRates(c);
  return index
    .within(origin, r.head * hours)
    .map((facility) => ({ facility, etaHours: arrivalHours(origin, r, [facility.lon, facility.lat]) }))
    .filter((x) => x.etaHours <= hours)
    .sort((x, y) => x.etaHours - y.etaHours);
}
