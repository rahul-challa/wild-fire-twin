export type LonLat = [lon: number, lat: number];

const KM_PER_DEG = 111.195;
const RAD = Math.PI / 180;

/** Local flat-earth offset in km (x east, y north). Accurate to well under 1% at fire scale. */
export function toLocalKm(origin: LonLat, p: LonLat): [number, number] {
  return [
    (p[0] - origin[0]) * KM_PER_DEG * Math.cos(origin[1] * RAD),
    (p[1] - origin[1]) * KM_PER_DEG,
  ];
}

export function fromLocalKm(origin: LonLat, x: number, y: number): LonLat {
  return [
    origin[0] + x / (KM_PER_DEG * Math.cos(origin[1] * RAD)),
    origin[1] + y / KM_PER_DEG,
  ];
}

export function distanceKm(a: LonLat, b: LonLat): number {
  const [x, y] = toLocalKm(a, b);
  return Math.hypot(x, y);
}

function inRing(p: LonLat, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as LonLat;
    const [xj, yj] = ring[j] as LonLat;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Even-odd point-in-multipolygon, holes included. */
export function inMultiPolygon(p: LonLat, polys: number[][][][]): boolean {
  return polys.some((rings) => rings.reduce((acc, r) => (inRing(p, r) ? !acc : acc), false));
}

/** Uniform grid index: cheap to build, and enough to make radius queries local. */
export class GridIndex<T> {
  private cells = new Map<string, T[]>();
  constructor(items: readonly T[], private at: (t: T) => LonLat, private cell = 0.05) {
    for (const it of items) {
      const [lon, lat] = at(it);
      const k = `${Math.floor(lon / cell)},${Math.floor(lat / cell)}`;
      const bucket = this.cells.get(k);
      if (bucket) bucket.push(it);
      else this.cells.set(k, [it]);
    }
  }

  /** Every item within `km` of `c`. */
  within(c: LonLat, km: number): T[] {
    const dLat = km / KM_PER_DEG;
    // Cells are widest-needed at the poleward edge of the search box.
    const dLon = km / (KM_PER_DEG * Math.cos((Math.abs(c[1]) + dLat) * RAD));
    const out: T[] = [];
    for (let i = Math.floor((c[0] - dLon) / this.cell); i <= Math.floor((c[0] + dLon) / this.cell); i++)
      for (let j = Math.floor((c[1] - dLat) / this.cell); j <= Math.floor((c[1] + dLat) / this.cell); j++)
        for (const it of this.cells.get(`${i},${j}`) ?? []) if (distanceKm(c, this.at(it)) <= km) out.push(it);
    return out;
  }
}
