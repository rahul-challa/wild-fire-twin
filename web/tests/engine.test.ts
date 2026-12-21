import { describe, expect, it } from "vitest";
import { clusterDetections, matchIncident } from "../src/engine/cluster";
import { distanceKm, fromLocalKm, GridIndex, inMultiPolygon, type LonLat } from "../src/engine/geo";
import { arrivalHours, drynessFactor, exposedFacilities, footprint, spreadRates } from "../src/engine/spread";
import { at, type Detection, type Facility, type Incident } from "../src/engine/types";
import { parseFirms } from "../pipeline/sources";

const O: LonLat = [-118.5, 34.1];
const windy = { windMph: 30, windFromDeg: 45, humidityPct: 10 };
const site = (p: LonLat, name = "x"): Facility => ({ lon: p[0], lat: p[1], category: "medical", type: "Hospital", name });

describe("spread model", () => {
  it("moves the head at 10% of wind speed in dry air, downwind", () => {
    const r = spreadRates(windy);
    expect(r.head).toBeCloseTo(4.828, 3);
    expect(r.headingDeg).toBe(225);
  });
  it("is a circle in calm air", () => {
    const r = spreadRates({ windMph: 0, windFromDeg: 0, humidityPct: 10 });
    expect(r.lengthToBreadth).toBe(1);
    expect(r.back).toBeCloseTo(r.head);
    expect(r.flank).toBeCloseTo(r.head);
  });
  it("slows with humidity, within bounds", () => {
    expect([5, 20, 50, 80, 100].map(drynessFactor)).toEqual([1, 1, expect.closeTo(0.575), expect.closeTo(0.15), 0.15]);
  });
  it("puts every perimeter point at exactly the requested arrival time", () => {
    for (const windMph of [0, 5, 20, 45, 80])
      for (const windFromDeg of [0, 77, 180, 301]) {
        const r = spreadRates({ windMph, windFromDeg, humidityPct: 15 });
        for (const p of footprint(O, r, 3)) expect(arrivalHours(O, r, p)).toBeCloseTo(3, 6);
      }
  });
  it("reaches downwind before upwind", () => {
    const r = spreadRates(windy);
    expect(arrivalHours(O, r, fromLocalKm(O, -1, -1))).toBeLessThan(arrivalHours(O, r, fromLocalKm(O, 1, 1)));
    expect(arrivalHours(O, r, O)).toBe(0);
  });
});

describe("spatial join", () => {
  // Deterministic scatter within ~60 km.
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const sites = Array.from({ length: 4000 }, (_, i) => site(fromLocalKm(O, (rnd() - 0.5) * 120, (rnd() - 0.5) * 120), `s${i}`));
  const index = new GridIndex(sites, at);

  it("matches a brute-force polygon test", () => {
    for (const hours of [1, 6, 12]) {
      const ring = footprint(O, spreadRates(windy), hours, 2000);
      const brute = sites.filter((s) => inMultiPolygon(at(s), [[ring]])).map((s) => s.name).sort();
      const joined = exposedFacilities(O, windy, hours, index);
      expect(joined.map((j) => j.facility.name).sort()).toEqual(brute);
      expect(joined.map((j) => j.etaHours)).toEqual(joined.map((j) => j.etaHours).toSorted((a, b) => a - b));
    }
  });
  it("radius query misses nothing", () => {
    expect(index.within(O, 25).length).toBe(sites.filter((s) => distanceKm(O, at(s)) <= 25).length);
  });
});

describe("ingest", () => {
  const det = (p: LonLat): Detection => ({ lon: p[0], lat: p[1], frp: 1, time: "2026-01-01T00:00:00Z", confidence: "nominal" });
  it("chains nearby detections and separates distant ones", () => {
    const ds = [det(O), det(fromLocalKm(O, 1.2, 0)), det(fromLocalKm(O, 2.4, 0)), det(fromLocalKm(O, 9, 0))];
    expect(clusterDetections(ds).map((g) => g.length)).toEqual([3, 1]);
  });
  it("matches incidents by burned area and ignores distant ones", () => {
    const inc = (km: number, acres: number | null): Incident => {
      const [lon, lat] = fromLocalKm(O, km, 0);
      return { name: `${km}`, kind: "wildfire", lon, lat, acres, containedPct: null, county: null, discovered: null };
    };
    expect(matchIncident(O, [inc(8, 30000)])?.name).toBe("8");
    expect(matchIncident(O, [inc(8, 10)])).toBeNull();
    expect(matchIncident(O, [inc(2, null), inc(1, null)])?.name).toBe("1");
  });
  it("parses FIRMS rows, including short times", () => {
    const csv = "latitude,longitude,bright_ti4,acq_date,acq_time,confidence,frp\n34.1,-118.5,300,2026-12-20,933,high,4.2\n";
    expect(parseFirms(csv)).toEqual([{ lat: 34.1, lon: -118.5, frp: 4.2, time: "2026-12-20T09:33:00Z", confidence: "high" }]);
    expect(() => parseFirms("a,b\n1,2")).toThrow(/format changed/);
  });
});
