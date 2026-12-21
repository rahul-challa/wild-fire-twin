import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./style.css";
import { $, ago, compass, eta, h, num, plural } from "./dom";
import { GridIndex, inMultiPolygon, type LonLat } from "./engine/geo";
import { exposedFacilities, footprint, spreadRates, type Conditions, type Exposure } from "./engine/spread";
import { at, CATEGORIES, SNAPSHOT_HOURS, unpackFacilities, type Category, type Facility, type FacilityFile, type Hotspot, type Snapshot } from "./engine/types";
import { COLORS, FireMap } from "./map";

const LABEL: Record<Category, string> = { medical: "Medical", education: "Schools", emergency: "Fire & police" };
const MAX_HOURS = 12;

/** Illustrative strong-wind cases in fire-prone places. Not reconstructions of past fires. */
const PRESETS: { name: string; where: LonLat; c: Conditions }[] = [
  { name: "Altadena", where: [-118.093, 34.186], c: { windMph: 40, windFromDeg: 40, humidityPct: 12 } },
  { name: "Paradise", where: [-121.4347, 39.8134], c: { windMph: 35, windFromDeg: 55, humidityPct: 12 } },
  { name: "Santa Rosa", where: [-122.6289, 38.6086], c: { windMph: 40, windFromDeg: 35, humidityPct: 12 } },
  { name: "Oakland Hills", where: [-122.2215, 37.8595], c: { windMph: 25, windFromDeg: 55, humidityPct: 14 } },
];

const state = {
  mode: "live" as "live" | "sim",
  selected: null as string | null,
  liveHours: SNAPSHOT_HOURS,
  sim: { origin: null as LonLat | null, c: { windMph: 20, windFromDeg: 45, humidityPct: 20 } as Conditions, hours: 3, note: "" },
};

let snap: Snapshot | null = null;
let facilities: GridIndex<Facility> | null = null;
let california: number[][][][] = [];
let loadError = "";

const hotspot = () => snap?.hotspots.find((s) => s.id === state.selected) ?? null;
const title = (s: Hotspot) =>
  s.incident ? `Near ${s.incident.name}` : s.county ? `${s.county} County` : `Heat source at ${s.lat.toFixed(2)}, ${s.lon.toFixed(2)}`;
const kind = (s: Hotspot) =>
  s.incident?.kind === "prescribed" ? "Prescribed burn nearby" : s.incident ? "Reported fire nearby" : "Unconfirmed";
const disclaimer = () => h("p", { class: "note fine" }, "Demonstration only. In an emergency, follow CAL FIRE and local officials.");

/* ---------- map ---------- */

function startMap(): FireMap {
  try {
    return new FireMap("map", {
      onHotspot: (id) => { if (state.mode === "live") select(id); },
      onClick: (p) => { if (state.mode === "sim") void ignite(p); },
    });
  } catch (e) {
    document.body.append(h("div", { class: "fatal" }, h("h1", {}, "The map could not start"),
      h("p", { class: "lead" }, "Wildfire Twin needs WebGL. Turn on hardware acceleration or try another browser.")));
    throw e;
  }
}
const map = startMap();

function projection(): { origin: LonLat; c: Conditions; hours: number } | null {
  if (state.mode === "sim") return state.sim.origin && { origin: state.sim.origin, c: state.sim.c, hours: state.sim.hours };
  const s = hotspot();
  return s?.weather ? { origin: at(s), c: s.weather, hours: state.liveHours } : null;
}

function join(): Exposure[] {
  const p = projection();
  return p && facilities ? exposedFacilities(p.origin, p.c, p.hours, facilities) : [];
}

function drawSpread(exposed: Exposure[]) {
  const p = projection();
  if (!p) return map.setSpread([], [], null);
  const r = spreadRates(p.c);
  map.setSpread(
    [1, 2, 3].map((k) => footprint(p.origin, r, (p.hours * k) / 3)),
    exposed.map((x) => ({ facility: x.facility, sub: `${x.facility.type}, reached in ${eta(x.etaHours)}` })),
    state.mode === "sim" ? p.origin : null,
  );
}

function fitProjection() {
  const p = projection();
  if (p) map.fit(footprint(p.origin, spreadRates(p.c), Math.max(p.hours, 2)));
}

/* ---------- actions ---------- */

function select(id: string | null) {
  state.selected = id;
  state.liveHours = SNAPSHOT_HOURS;
  render();
  $("panel").scrollTop = 0;
  $("panel").focus({ preventScroll: true });
  const s = hotspot();
  if (!s) map.fitCalifornia();
  else if (s.weather) fitProjection();
  else map.fit([at(s)]);
}

let weatherRequest = 0;
async function ignite(p: LonLat, preset?: Conditions) {
  stop();
  if (california.length && !inMultiPolygon(p, california)) {
    state.sim.note = "That point is outside California. Facility data only covers the state.";
    return render();
  }
  state.sim.origin = p;
  const request = ++weatherRequest;
  if (preset) {
    state.sim.c = { ...preset };
    state.sim.note = "Strong-wind example. Adjust the conditions below.";
    render();
    return fitProjection();
  }
  state.sim.note = "Getting current weather here…";
  render();
  try {
    const q = `latitude=${p[1].toFixed(3)}&longitude=${p[0].toFixed(3)}&current=relative_humidity_2m,wind_speed_10m,wind_direction_10m&wind_speed_unit=mph`;
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error();
    const { current } = await res.json();
    if (request !== weatherRequest) return;
    state.sim.c = {
      windMph: Math.min(80, Math.round(current.wind_speed_10m)),
      windFromDeg: Math.round(current.wind_direction_10m) % 360,
      humidityPct: Math.max(5, Math.round(current.relative_humidity_2m)),
    };
    state.sim.note = "Using current weather at this point.";
  } catch {
    if (request !== weatherRequest) return;
    state.sim.note = "Weather is unavailable, so these are manual conditions.";
  }
  render();
  fitProjection();
}

let timer = 0;
function stop() {
  clearInterval(timer);
  timer = 0;
}

function play() {
  if (timer) {
    stop();
    return render();
  }
  const end = state.sim.hours;
  let t = 0;
  timer = window.setInterval(() => {
    t = Math.min(end, t + end / 60);
    state.sim.hours = t;
    if (t < end) return update();
    stop();
    render();
  }, 60);
  render();
}

function setMode(mode: "live" | "sim") {
  if (mode === state.mode) return;
  stop();
  weatherRequest++;
  state.mode = mode;
  state.sim.note = "";
  map.setPickMode(mode === "sim");
  render();
  $("panel").scrollTop = 0;
  if (projection()) fitProjection();
  else map.fitCalifornia();
}

function download(rows: Exposure[]) {
  // Leading = + - @ would run as a formula in a spreadsheet; names come from an open dataset.
  const q = (s: string) => `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  const csv = ["name,type,category,latitude,longitude,eta_hours", ...rows.map(({ facility: f, etaHours }) =>
    [q(f.name || "Unnamed"), q(f.type), f.category, f.lat, f.lon, etaHours.toFixed(2)].join())].join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  h("a", { href: url, download: "wildfire-twin-exposure.csv" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyLink(e: Event) {
  const b = e.currentTarget as HTMLElement;
  try {
    await navigator.clipboard.writeText(location.href);
    b.textContent = "Copied";
  } catch {
    b.textContent = "Copy the address bar";
  }
  setTimeout(() => (b.textContent = "Copy link"), 1800);
}

/* ---------- views ---------- */

const dot = (color: string) => h("i", { style: `background:${color}` });
const present = (nodes: (Node | false | null | "")[]) => nodes.filter(Boolean) as Node[];

function results(rows: Exposure[], hours: number): HTMLElement {
  if (!facilities) return h("p", { class: "note" }, loadError || "Loading facilities…");
  const LIMIT = 60;
  return h("section", { class: "results" },
    h("div", { class: "hero" }, h("strong", {}, num(rows.length)), h("span", {}, `${rows.length === 1 ? "facility" : "facilities"} in the path within ${eta(hours)}`)),
    h("div", { class: "cats" }, ...CATEGORIES.map((c) =>
      h("div", {}, dot(COLORS[c]), h("b", {}, num(rows.filter((r) => r.facility.category === c).length)), LABEL[c]))),
    rows.length > 0 && h("div", { class: "actions" },
      h("button", { onclick: () => download(rows) }, "Download CSV"),
      state.mode === "sim" && h("button", { onclick: copyLink }, "Copy link")),
    rows.length > 0 && h("ol", { class: "list", "aria-label": "Facilities by arrival time" }, ...rows.slice(0, LIMIT).map(({ facility: f, etaHours }) =>
      h("li", { class: "row" }, dot(COLORS[f.category]),
        h("span", {}, h("b", {}, f.name || `Unnamed ${f.type.toLowerCase()}`), h("small", {}, f.type)), h("time", {}, eta(etaHours))))),
    rows.length > LIMIT && h("p", { class: "note" }, `Showing the first ${LIMIT}. The CSV has all ${num(rows.length)}.`),
  );
}

function slider(id: string, label: string, value: number, [min, max, step]: [number, number, number], show: (v: number) => string, set: (v: number) => void): HTMLElement {
  const out = h("output", { for: id, id: `${id}-out` }, show(value));
  const input = h("input", { type: "range", id, min, max, step, value, "aria-valuetext": show(value), oninput: (e) => {
    const v = +(e.target as HTMLInputElement).value;
    if (timer) { stop(); $("play").textContent = "Play spread"; }
    set(v);
    out.textContent = show(v);
    input.setAttribute("aria-valuetext", show(v));
    update();
  } });
  return h("div", { class: "slider" }, h("label", { for: id }, label), out, input);
}

function chart(daily: Snapshot["daily"]): HTMLElement {
  const max = Math.max(1, ...daily.map((d) => d.count));
  return h("figure", { class: "chart" },
    h("figcaption", {}, "Satellite detections per day"),
    h("div", { class: "bars" }, ...daily.map((d, i) => {
      const date = new Date(`${d.date}T12:00:00`);
      const last = i === daily.length - 1;
      return h("div", { class: "bar", tabindex: 0, role: "img", "aria-label": `${date.toDateString()}: ${plural(d.count, "detection")}${last ? " so far" : ""}` },
        h("em", {}, num(d.count)),
        h("div", {}, h("i", { style: `height:${(d.count / max) * 100}%` })),
        h("span", {}, last ? "Today" : date.toLocaleDateString("en-US", { weekday: "short" })));
    })));
}

function liveView(): Node[] {
  if (!snap) return present([
    h("p", { class: "note" }, loadError || "Loading live data…"),
    loadError && h("div", { class: "actions" }, h("button", { onclick: () => location.reload() }, "Try again")),
  ]);
  const s = hotspot();
  if (s) return hotspotView(s);
  const list = snap.hotspots;
  return [
    h("h1", {}, "California right now"),
    h("p", { class: "lead" }, "Satellite heat detections from the last 48 hours, and what the wind could push them toward."),
    h("div", { class: "tiles" },
      h("div", {}, h("b", {}, num(list.length)), "heat sources"),
      h("div", {}, h("b", {}, num(list.filter((x) => x.exposed).length)), `with facilities in the ${SNAPSHOT_HOURS}-hour path`),
      h("div", {}, h("b", {}, num(Math.round(Math.max(0, ...list.map((x) => x.frpTotal)))), h("small", {}, " MW")), "strongest source")),
    chart(snap.daily),
    h("h2", {}, "Heat sources"),
    list.length
      ? h("ul", { class: "list" }, ...list.map((x) => h("li", {}, h("button", { class: "row", onclick: () => select(x.id) },
          dot(COLORS.fire),
          h("span", {}, h("b", {}, title(x)), h("small", {}, `${kind(x)} · seen ${ago(x.lastSeen)}`)),
          h("time", {}, x.exposed === null ? "No wind data" : x.exposed ? `${num(x.exposed)} in path` : "Clear")))))
      : h("p", { class: "note" }, "No heat sources detected in the last 48 hours. Try the simulator."),
  ];
}

function hotspotView(s: Hotspot): Node[] {
  const w = s.weather;
  const i = s.incident;
  const facts: [string, string][] = [
    ["Location", `${s.lat.toFixed(3)}, ${s.lon.toFixed(3)}`],
    ["Last seen", ago(s.lastSeen)],
    ["Detections", num(s.detections)],
    ["Radiative power", `${s.frpTotal} MW`],
  ];
  if (i?.acres) facts.push(["Reported size", `${num(Math.ceil(i.acres))} ${i.acres > 1 ? "acres" : "acre"}`]);
  if (i?.containedPct != null) facts.push(["Contained", `${i.containedPct}%`]);
  if (w) facts.push(
    ["Wind", `${Math.round(w.windMph)} mph from ${compass(w.windFromDeg)}`],
    ["Humidity", `${Math.round(w.humidityPct)}%`],
    ["Projected speed", `${(spreadRates(w).head / 1.609344).toFixed(2)} mph`]);
  return present([
    h("button", { class: "ghost back", onclick: () => select(null) }, "← All heat sources"),
    h("h1", {}, title(s)),
    h("p", { class: "lead" }, i
      ? `${kind(s)}${i.county ? `, ${i.county} County` : ""}. Matched by location only.`
      : "No reported incident nearby. This could be a controlled burn, an industrial site or a new fire."),
    h("dl", { class: "facts" }, ...facts.map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v)))),
    w
      ? slider("horizon", "Look ahead", state.liveHours, [1, MAX_HOURS, 0.5], eta, (v) => (state.liveHours = v))
      : h("p", { class: "note" }, "No wind data at the last update, so there is no projection."),
    w && h("button", { class: "wide", onclick: () => {
      state.sim.origin = at(s);
      state.sim.c = { windMph: Math.min(80, Math.round(w.windMph)), windFromDeg: Math.round(w.windFromDeg) % 360, humidityPct: Math.max(5, Math.round(w.humidityPct)) };
      state.sim.hours = state.liveHours;
      setMode("sim");
    } }, "Change the wind in the simulator"),
    w && h("div", { id: "results" }),
  ]);
}

function simView(): Node[] {
  const { origin, c, note } = state.sim;
  return present([
    h("h1", {}, "What if it started here?"),
    h("p", { class: "lead" }, origin ? "Click the map to move the fire, or change the conditions." : "Click anywhere in California to start a fire, or pick a place."),
    h("div", { class: "chips", role: "group", "aria-label": "Example places" }, ...PRESETS.map((p) =>
      h("button", { onclick: () => { state.sim.hours = 3; void ignite(p.where, p.c); } }, p.name))),
    note && h("p", { class: "note", role: "status" }, note),
    ...(origin ? [
      slider("wind", "Wind speed", c.windMph, [0, 80, 1], (v) => `${v} mph`, (v) => (c.windMph = v)),
      slider("dir", "Wind from", c.windFromDeg, [0, 359, 1], (v) => `${compass(v)} ${v}°`, (v) => (c.windFromDeg = v)),
      slider("rh", "Humidity", c.humidityPct, [5, 100, 1], (v) => `${v}%`, (v) => (c.humidityPct = v)),
      slider("horizon", "Look ahead", state.sim.hours, [0.25, MAX_HOURS, 0.25], eta, (v) => (state.sim.hours = v)),
      h("div", { class: "actions" },
        h("button", { class: "primary", id: "play", onclick: play }, timer ? "Pause" : "Play spread"),
        h("button", { onclick: () => {
          stop();
          weatherRequest++;
          state.sim.origin = null;
          state.sim.note = "";
          render();
          map.fitCalifornia();
        } }, "Clear")),
      h("div", { id: "results" }),
    ] : []),
  ]);
}

/** Cheap refresh for slider drags and playback: map, results and URL, without rebuilding controls. */
function update() {
  const rows = join();
  const hours = projection()?.hours ?? 0;
  drawSpread(rows);
  $("results")?.replaceChildren(results(rows, hours));
  if (!timer) return syncUrl();
  $<HTMLInputElement>("horizon").value = String(hours);
  $("horizon-out").textContent = eta(hours);
}

function render() {
  for (const m of ["live", "sim"] as const) $(`tab-${m}`).setAttribute("aria-selected", String(state.mode === m));
  $("panel").setAttribute("aria-labelledby", `tab-${state.mode}`);
  $("panel").replaceChildren(...(state.mode === "live" ? liveView() : simView()), disclaimer());
  $("hint").hidden = !(state.mode === "sim" && !state.sim.origin);
  map.setHotspots(state.mode === "live" ? (snap?.hotspots ?? []) : [], title, state.selected);
  update();
}

/* ---------- URL state ---------- */

function syncUrl() {
  const { origin, c, hours } = state.sim;
  const query = state.mode === "live" ? "" : origin
    ? `?sim=${[origin[1].toFixed(4), origin[0].toFixed(4), c.windMph, c.windFromDeg, c.humidityPct, +hours.toFixed(2)].join()}`
    : "?sim";
  try {
    history.replaceState(null, "", location.pathname + query);
  } catch { /* browsers rate-limit this during fast drags; the next update catches up */ }
}

function readUrl() {
  const raw = new URLSearchParams(location.search).get("sim");
  if (raw === null) return;
  state.mode = "sim";
  const v = raw.split(",").map(Number);
  if (v.length !== 6 || !v.every(Number.isFinite)) return;
  const [lat, lon, wind, dir, rh, hours] = v as [number, number, number, number, number, number];
  if (lat < 32 || lat > 43 || lon < -125 || lon > -114) return;
  const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
  state.sim.origin = [lon, lat];
  state.sim.c = { windMph: clamp(wind, 0, 80), windFromDeg: clamp(dir, 0, 359), humidityPct: clamp(rh, 5, 100) };
  state.sim.hours = clamp(hours, 0.25, MAX_HOURS);
}

/* ---------- start ---------- */

async function json<T>(name: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/${name}.json`, init);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  return res.json();
}

function showFreshness() {
  if (!snap) return;
  const stale = Date.now() - Date.parse(snap.generatedAt) > 6 * 3_600_000;
  $("fresh").textContent = `${stale ? "Out of date, updated" : "Updated"} ${ago(snap.generatedAt)}`;
  $("fresh").classList.toggle("stale", stale);
  $("sources").replaceChildren(...snap.sources.map((s) => h("li", {}, h("b", {}, s.name), `: ${s.detail}`)));
}

async function refresh(): Promise<boolean> {
  const next = await json<Snapshot>("snapshot", { cache: "no-cache" });
  const changed = next.generatedAt !== snap?.generatedAt;
  // Keep an open detail view stable; it picks up new data once closed.
  if (changed && !hotspot()) snap = next;
  showFreshness();
  return changed;
}

$("tab-live").onclick = () => setMode("live");
$("tab-sim").onclick = () => setMode("sim");
$("about-btn").onclick = () => $<HTMLDialogElement>("about").showModal();
$("about").onclick = (e) => { if (e.target === $("about")) $<HTMLDialogElement>("about").close(); };
$("hint").textContent = "Click the map to start a fire";
$("legend").replaceChildren(
  h("div", {}, dot(COLORS.fire), "Heat source"),
  h("div", {}, h("i", { class: "ring" }), "Projected spread"),
  ...CATEGORIES.map((c) => h("div", {}, dot(COLORS[c]), LABEL[c])));

readUrl();
const data = Promise.allSettled([
  refresh(),
  json<FacilityFile>("facilities").then(unpackFacilities),
  json<{ coordinates: number[][][][] }>("california").then((g) => { california = g.coordinates; map.setOutline(california); }),
]);
map.setPickMode(state.mode === "sim");
render();
if (projection()) fitProjection();

const settled = await data;
if (settled.some((j) => j.status === "rejected")) loadError = "Some data could not be loaded. Check your connection and try again.";
const loaded = settled[1];
if (loaded.status === "fulfilled") {
  facilities = new GridIndex(loaded.value, at);
  map.setFacilities(loaded.value);
}
render();

setInterval(showFreshness, 60_000);
setInterval(async () => {
  if (document.hidden) return;
  if ((await refresh().catch(() => false)) && state.mode === "live" && !hotspot()) render();
}, 5 * 60_000);
