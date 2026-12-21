import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { LonLat } from "./engine/geo";
import type { Facility, Hotspot } from "./engine/types";

export const COLORS = { medical: "#338ced", education: "#00a888", emergency: "#ecebf2", fire: "#f0703a" } as const;
maplibregl.setWorkerUrl(workerUrl);

const CALIFORNIA: [number, number, number, number] = [-124.5, 32.4, -114.1, 42.1];

const fc = (features: GeoJSON.Feature[] = []): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
const point = (c: LonLat, properties: GeoJSON.GeoJsonProperties): GeoJSON.Feature => ({
  type: "Feature", geometry: { type: "Point", coordinates: c }, properties,
});
const nameOf = (f: Facility) => f.name || `Unnamed ${f.type.toLowerCase()}`;
const color = ["match", ["get", "category"], "medical", COLORS.medical, "education", COLORS.education, COLORS.emergency] as any;

export interface Handlers {
  onHotspot(id: string): void;
  onClick(p: LonLat): void;
}

export class FireMap {
  readonly map: maplibregl.Map;
  readonly ready: Promise<void>;
  private pickMode = false;

  constructor(container: string, on: Handlers) {
    this.map = new maplibregl.Map({
      container,
      style: "https://tiles.openfreemap.org/styles/dark",
      bounds: CALIFORNIA,
      fitBoundsOptions: { padding: this.padding() },
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    this.ready = new Promise((resolve) => this.map.once("load", () => { this.addLayers(on); resolve(); }));
  }

  /** Keep content clear of the panel: beside it on desktop, above it on phones. */
  private padding(): maplibregl.PaddingOptions {
    return innerWidth > 760
      ? { left: 430, right: 60, top: 90, bottom: 50 }
      : { left: 30, right: 30, top: 80, bottom: innerHeight * 0.5 + 20 };
  }

  private addLayers(on: Handlers) {
    const m = this.map;
    for (const id of ["outline", "facilities", "hotspots", "spread", "exposed", "origin"]) m.addSource(id, { type: "geojson", data: fc() });

    m.addLayer({ id: "outline", type: "line", source: "outline", paint: { "line-color": "#f5f5f7", "line-opacity": 0.35, "line-width": 1.2 } });
    m.addLayer({ id: "facilities", type: "circle", source: "facilities", minzoom: 8, paint: {
      "circle-color": color, "circle-opacity": ["interpolate", ["linear"], ["zoom"], 8, 0.25, 11, 0.6],
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 1.2, 13, 4],
    } });
    m.addLayer({ id: "spread-fill", type: "fill", source: "spread", paint: { "fill-color": COLORS.fire, "fill-opacity": 0.13 } });
    m.addLayer({ id: "spread-line", type: "line", source: "spread", paint: {
      "line-color": COLORS.fire, "line-width": ["case", ["get", "outer"], 2, 1], "line-opacity": ["case", ["get", "outer"], 1, 0.55],
    } });
    m.addLayer({ id: "exposed", type: "circle", source: "exposed", paint: {
      "circle-color": color, "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 3.5, 13, 7],
      "circle-stroke-color": "#0a0a0d", "circle-stroke-width": 2,
    } });
    const size = (k: number) => ["interpolate", ["linear"], ["sqrt", ["get", "frp"]], 0, 5 * k, 30, 20 * k] as any;
    m.addLayer({ id: "hotspots-halo", type: "circle", source: "hotspots", paint: {
      "circle-color": COLORS.fire, "circle-opacity": 0.22, "circle-radius": size(2), "circle-blur": 0.6,
    } });
    m.addLayer({ id: "hotspots", type: "circle", source: "hotspots", paint: {
      "circle-color": COLORS.fire, "circle-radius": size(1), "circle-opacity": 0.9,
      "circle-stroke-color": ["case", ["get", "selected"], "#ffffff", "#0a0a0d"], "circle-stroke-width": ["case", ["get", "selected"], 2.5, 1],
    } });
    m.addLayer({ id: "origin", type: "circle", source: "origin", paint: {
      "circle-color": COLORS.fire, "circle-radius": 7, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5,
    } });

    const tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: "tip" });
    for (const layer of ["facilities", "exposed", "hotspots"]) {
      m.on("mousemove", layer, (e) => {
        const p = e.features?.[0]?.properties;
        if (!p) return;
        if (!this.pickMode) m.getCanvas().style.cursor = "pointer";
        const box = document.createElement("div");
        const title = document.createElement("b");
        title.textContent = p.title;
        box.append(title, document.createElement("br"), p.sub);
        tip.setLngLat(e.lngLat).setDOMContent(box).addTo(m);
      });
      m.on("mouseleave", layer, () => { m.getCanvas().style.cursor = this.pickMode ? "crosshair" : ""; tip.remove(); });
    }
    m.on("click", (e) => {
      // Generous hit box, so small markers work on touch screens.
      const b = 10;
      const hit = !this.pickMode && m.queryRenderedFeatures([[e.point.x - b, e.point.y - b], [e.point.x + b, e.point.y + b]], { layers: ["hotspots"] })[0];
      if (hit) on.onHotspot(String(hit.properties.id));
      else on.onClick([e.lngLat.lng, e.lngLat.lat]);
    });
  }

  /** Safe to call before the map has loaded: updates queue on `ready` in order. */
  private set(id: string, features: GeoJSON.Feature[]) {
    void this.ready.then(() => (this.map.getSource(id) as maplibregl.GeoJSONSource).setData(fc(features)));
  }

  setOutline(coordinates: number[][][][]) {
    this.set("outline", [{ type: "Feature", geometry: { type: "MultiPolygon", coordinates }, properties: {} }]);
  }

  setFacilities(list: Facility[]) {
    this.set("facilities", list.map((f) => point([f.lon, f.lat], { category: f.category, title: nameOf(f), sub: f.type })));
  }

  setHotspots(list: Hotspot[], label: (h: Hotspot) => string, selected: string | null) {
    this.set("hotspots", list.map((s) => point([s.lon, s.lat], {
      id: s.id, frp: s.frpTotal, selected: s.id === selected, title: label(s), sub: `${s.frpTotal} MW radiative power`,
    })));
  }

  setSpread(rings: LonLat[][], exposed: { facility: Facility; sub: string }[], origin: LonLat | null) {
    this.set("spread", rings.map((r, i) => ({
      type: "Feature", geometry: { type: "Polygon", coordinates: [r] }, properties: { outer: i === rings.length - 1 },
    })));
    this.set("exposed", exposed.map(({ facility: f, sub }) => point([f.lon, f.lat], { category: f.category, title: nameOf(f), sub })));
    this.set("origin", origin ? [point(origin, {})] : []);
  }

  setPickMode(on: boolean) {
    this.pickMode = on;
    this.map.getCanvas().style.cursor = on ? "crosshair" : "";
  }

  fit(ring: LonLat[]) {
    const b = new maplibregl.LngLatBounds();
    for (const p of ring) b.extend(p);
    this.map.fitBounds(b, { padding: this.padding(), maxZoom: 13, duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 900 });
  }

  fitCalifornia() {
    this.fit([[CALIFORNIA[0], CALIFORNIA[1]], [CALIFORNIA[2], CALIFORNIA[3]]]);
  }
}
