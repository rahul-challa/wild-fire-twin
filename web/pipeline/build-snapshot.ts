/**
 * Scheduled backend job: ingest -> cluster -> enrich -> spatial join -> publish snapshot.json.
 * With no satellite feed, republishes the live snapshot (its original timestamp intact) for up to a day,
 * then fails so that a lasting outage gets noticed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { clusterDetections, matchIncident } from "../src/engine/cluster";
import { GridIndex, inMultiPolygon } from "../src/engine/geo";
import { exposedFacilities } from "../src/engine/spread";
import { at, SNAPSHOT_HOURS, unpackFacilities, WINDOW_HOURS, type Detection, type Hotspot, type Incident, type Snapshot, type Weather } from "../src/engine/types";
import { fetchFirms, fetchIncidents, fetchPublished, fetchWeather, SATELLITES } from "./sources";

const HOUR = 3_600_000;
const now = Date.now();
const read = (f: string) => JSON.parse(readFileSync(`public/data/${f}`, "utf8"));
const ca = read("california.json").coordinates;
const counties: { name: string; polygons: number[][][][] }[] = JSON.parse(readFileSync("pipeline/counties.json", "utf8"));
const index = new GridIndex(unpackFacilities(read("facilities.json")), at);
const sources: Snapshot["sources"] = [];

async function source<T>(name: string, run: () => Promise<T>, describe: (t: T) => string): Promise<T | null> {
  try {
    const value = await run();
    sources.push({ name, ok: true, detail: describe(value) });
    return value;
  } catch (e) {
    console.error(`[${name}] ${(e as Error).message}`);
    sources.push({ name, ok: false, detail: "Unavailable at last update" });
    return null;
  }
}

const [feeds, incidents] = await Promise.all([
  Promise.all(
    SATELLITES.map((s) =>
      source(s.name, async () => {
        const all = await fetchFirms(s.path);
        if (!all.some((d) => now - Date.parse(d.time) < WINDOW_HOURS * HOUR)) throw new Error("feed is stale");
        return all.filter((d) => d.confidence !== "low" && inMultiPolygon(at(d), ca));
      }, (d) => `${d.length} California detections in 7 days`),
    ),
  ),
  source("WFIGS incidents", fetchIncidents, (i) => `${i.length} current California incidents`),
]);
if (feeds.every((f) => f === null)) {
  const published: Snapshot = await fetchPublished();
  const ageHours = (now - Date.parse(published.generatedAt)) / HOUR;
  if (!(ageHours < 24)) throw new Error("No satellite feed available, and the published data is over a day old");
  writeFileSync("public/data/snapshot.json", JSON.stringify(published));
  console.warn(`No satellite feed available. Keeping published data from ${published.generatedAt}`);
  process.exit(0);
}

const week: Detection[] = feeds.flatMap((f) => f ?? []);
const recent = week.filter((d) => now - Date.parse(d.time) < WINDOW_HOURS * HOUR);
const known: Incident[] = incidents ?? [];

const groups = clusterDetections(recent).map((g) => {
  const frpTotal = g.reduce((s, d) => s + d.frp, 0);
  const weight = (k: "lon" | "lat") =>
    +(frpTotal > 0 ? g.reduce((s, d) => s + d[k] * d.frp, 0) / frpTotal : g.reduce((s, d) => s + d[k], 0) / g.length).toFixed(4);
  const times = g.map((d) => d.time).sort();
  const lon = weight("lon");
  const lat = weight("lat");
  return {
    id: `${lat.toFixed(3)}_${lon.toFixed(3)}`, lon, lat,
    county: counties.find((c) => inMultiPolygon([lon, lat], c.polygons))?.name ?? null,
    detections: g.length,
    frpTotal: +frpTotal.toFixed(1), frpMax: Math.max(...g.map((d) => d.frp)),
    firstSeen: times[0]!, lastSeen: times.at(-1)!, incident: matchIncident([lon, lat], known),
  };
});

const weather: (Weather | null)[] =
  (await source("Open-Meteo weather", () => fetchWeather(groups.map(at)), (w) => `Conditions at ${w.length} locations`)) ??
  groups.map(() => null);

const hotspots: Hotspot[] = groups
  .map((g, i) => {
    const w = weather[i]!;
    return { ...g, weather: w, exposed: w && exposedFacilities(at(g), w, SNAPSHOT_HOURS, index).length };
  })
  .sort((a, b) => Number(b.incident?.kind === "wildfire") - Number(a.incident?.kind === "wildfire") || b.frpTotal - a.frpTotal);

// Calendar days in California, where the fires are.
const day = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const daily = Array.from({ length: 7 }, (_, i) => {
  const date = day(now - (6 - i) * 24 * HOUR);
  return { date, count: week.filter((d) => day(Date.parse(d.time)) === date).length };
});

const snapshot: Snapshot = { generatedAt: new Date(now).toISOString(), sources, hotspots, incidents: known, detections: recent, daily };
writeFileSync("public/data/snapshot.json", JSON.stringify(snapshot));
console.log(`${week.length} detections (7d), ${recent.length} recent -> ${hotspots.length} hotspots, ${known.length} incidents`);
console.table(sources);
