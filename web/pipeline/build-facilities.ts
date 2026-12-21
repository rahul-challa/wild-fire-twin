/**
 * One-off: turn the OpenStreetMap extract (scripts/fetch_osm_pois.py) into web/public/data/facilities.json.
 * Usage: npm run facilities -- ../data/riverside_pois.csv
 */
import { readFileSync, writeFileSync } from "node:fs";
import { GridIndex, inMultiPolygon } from "../src/engine/geo";
import { at, type Category, type Facility, type FacilityFile } from "../src/engine/types";

const TYPES: Record<string, Category> = {
  Hospital: "medical", Clinic: "medical", Doctors: "medical",
  School: "education", "Prep School": "education", Kindergarten: "education",
  College: "education", University: "education",
  "Fire Station": "emergency", Police: "emergency", "Ambulance Station": "emergency",
};
const MERGE_KM = 0.25;

const src = process.argv[2];
if (!src) throw new Error("usage: build-facilities <pois.csv>");
const ca = JSON.parse(readFileSync("public/data/california.json", "utf8")).coordinates;

const rows: Facility[] = [];
for (const line of readFileSync(src, "utf8").split(/\r?\n/).slice(1)) {
  const m = line.match(/^\d+,([-\d.]+),([-\d.]+),([^,]*),(.*)$/);
  const category = m && TYPES[m[3]!];
  if (!m || !category) continue;
  const lat = +(+m[1]!).toFixed(5);
  const lon = +(+m[2]!).toFixed(5);
  if (!inMultiPolygon([lon, lat], ca)) continue;
  const raw = m[4]!.replace(/^"|"$/g, "").replace(/""/g, '"').trim();
  rows.push({ lon, lat, category, type: m[3]!, name: /^(unnamed|unknown)/i.test(raw) ? "" : raw });
}

// OSM maps each school building separately. Collapse those into sites: a row is dropped when a
// kept row of the same category is within MERGE_KM and has the same name, or this row has none.
rows.sort((a, b) => Number(!a.name) - Number(!b.name));
const index = new GridIndex(rows, at);
const kept = new Set<Facility>();
for (const r of rows) {
  const dup = index
    .within(at(r), MERGE_KM)
    .some((o) => kept.has(o) && o.category === r.category && (!r.name || o.name.toLowerCase() === r.name.toLowerCase()));
  if (!dup) kept.add(r);
}

const labels = Object.keys(TYPES);
const file: FacilityFile = {
  types: labels.map((label) => ({ label, category: TYPES[label]! })),
  rows: [...kept].map((r) => [r.lon, r.lat, labels.indexOf(r.type), r.name]),
};
writeFileSync("public/data/facilities.json", JSON.stringify(file));
const by = Object.groupBy([...kept], (r) => r.category);
console.log(`${rows.length} rows in California -> ${kept.size} sites`, Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v!.length])));
