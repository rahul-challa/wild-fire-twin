import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import type { Detection, Incident, Weather } from "../src/engine/types";
import type { LonLat } from "../src/engine/geo";

// Node allows 250 ms per address by default, which is too short for distant hosts from CI runners.
setDefaultAutoSelectFamilyAttemptTimeout(5_000);

async function get(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { "User-Agent": "wildfire-twin/2.0" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) {
      if (attempt === 3) {
        const { message, cause } = e as Error & { cause?: { code?: string; message?: string } };
        throw new Error(`${new URL(url).host}: ${message} ${cause?.code ?? cause?.message ?? ""}`.trim(), { cause });
      }
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
}

/** Primary and backup NASA servers with identical files. */
const FIRMS_HOSTS = ["firms", "firms2"];
export const SATELLITES = [
  { name: "NOAA-20 VIIRS", path: "noaa-20-viirs-c2/csv/J1_VIIRS_C2" },
  { name: "NOAA-21 VIIRS", path: "noaa-21-viirs-c2/csv/J2_VIIRS_C2" },
  { name: "Suomi NPP VIIRS", path: "suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2" },
];

export function parseFirms(csv: string): Detection[] {
  const [head, ...lines] = csv.trim().split(/\r?\n/);
  const cols = head!.split(",");
  const need = (c: string) => {
    const i = cols.indexOf(c);
    if (i < 0) throw new Error(`FIRMS format changed: no "${c}" column`);
    return i;
  };
  const [lat, lon, frp, date, time, conf] = ["latitude", "longitude", "frp", "acq_date", "acq_time", "confidence"].map(need) as [number, number, number, number, number, number];
  return lines.map((l) => {
    const f = l.split(",");
    const t = f[time]!.padStart(4, "0");
    return {
      lat: +f[lat]!, lon: +f[lon]!, frp: +f[frp]!,
      time: `${f[date]}T${t.slice(0, 2)}:${t.slice(2)}:00Z`,
      confidence: f[conf] as Detection["confidence"],
    };
  });
}

/** Public 7-day files: no API key needed. */
export async function fetchFirms(path: string): Promise<Detection[]> {
  let last: unknown;
  for (const host of FIRMS_HOSTS) {
    try {
      const url = `https://${host}.modaps.eosdis.nasa.gov/data/active_fire/${path}_USA_contiguous_and_Hawaii_7d.csv`;
      return parseFirms(await (await get(url)).text());
    } catch (e) {
      console.error((e as Error).message);
      last = e;
    }
  }
  throw last;
}

/** The snapshot currently live on the site. */
export const fetchPublished = async () =>
  (await get("https://rahulchalla.com/wild-fire-twin/data/snapshot.json")).json();

export async function fetchIncidents(): Promise<Incident[]> {
  const q = new URLSearchParams({
    where: "POOState='US-CA'",
    outFields: "IncidentName,IncidentSize,PercentContained,FireDiscoveryDateTime,IncidentTypeCategory,POOCounty",
    f: "geojson",
  });
  const json: any = await (await get(`https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0/query?${q}`)).json();
  if (!Array.isArray(json.features)) throw new Error("WFIGS: unexpected response");
  return json.features
    .filter((f: any) => f.geometry && ["WF", "RX"].includes(f.properties.IncidentTypeCategory))
    .map(({ geometry, properties: p }: any): Incident => ({
      name: String(p.IncidentName ?? "Unnamed").trim(),
      kind: p.IncidentTypeCategory === "RX" ? "prescribed" : "wildfire",
      lon: +geometry.coordinates[0].toFixed(4), lat: +geometry.coordinates[1].toFixed(4),
      acres: p.IncidentSize ?? null, containedPct: p.PercentContained ?? null, county: p.POOCounty ?? null,
      discovered: p.FireDiscoveryDateTime ? new Date(p.FireDiscoveryDateTime).toISOString() : null,
    }));
}

/** Current conditions for many points; batched because Open-Meteo accepts coordinate lists. */
export async function fetchWeather(points: LonLat[]): Promise<Weather[]> {
  const out: Weather[] = [];
  for (let i = 0; i < points.length; i += 50) {
    const batch = points.slice(i, i + 50);
    const q = new URLSearchParams({
      latitude: batch.map((p) => p[1].toFixed(3)).join(), longitude: batch.map((p) => p[0].toFixed(3)).join(),
      current: "temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
      temperature_unit: "fahrenheit", wind_speed_unit: "mph",
    });
    const json: any = await (await get(`https://api.open-meteo.com/v1/forecast?${q}`)).json();
    const list = Array.isArray(json) ? json : [json];
    if (list.length !== batch.length) throw new Error("Open-Meteo: wrong number of results");
    for (const { current: c } of list)
      out.push({
        tempF: c.temperature_2m, humidityPct: c.relative_humidity_2m, windMph: c.wind_speed_10m,
        windFromDeg: c.wind_direction_10m, gustMph: c.wind_gusts_10m, observedAt: `${c.time}:00Z`,
      });
  }
  return out;
}
