import { distanceKm, GridIndex, type LonLat } from "./geo";
import { at, type Detection, type Incident } from "./types";

/** Single-linkage clustering: detections closer than `km` belong to the same heat source. */
export function clusterDetections(ds: Detection[], km = 1.5): Detection[][] {
  const index = new GridIndex(ds, at);
  const seen = new Set<Detection>();
  const out: Detection[][] = [];
  for (const d of ds) {
    if (seen.has(d)) continue;
    seen.add(d);
    const group = [d];
    for (let i = 0; i < group.length; i++)
      for (const n of index.within(at(group[i]!), km))
        if (!seen.has(n)) {
          seen.add(n);
          group.push(n);
        }
    out.push(group);
  }
  return out;
}

/** Nearest incident whose reported point plausibly covers `p`, allowing for its burned area. */
export function matchIncident(p: LonLat, incidents: Incident[], slackKm = 3): Incident | null {
  let best: Incident | null = null;
  let bestKm = Infinity;
  for (const i of incidents) {
    const radiusKm = Math.sqrt(((i.acres ?? 0) * 0.00404686) / Math.PI);
    const d = distanceKm(p, at(i));
    if (d <= slackKm + 1.5 * radiusKm && d < bestKm) {
      best = i;
      bestKm = d;
    }
  }
  return best;
}
