# Wildfire Twin

**Live app: [rahulchalla.com/wild-fire-twin](https://rahulchalla.com/wild-fire-twin/)**

Wildfire Twin maps live satellite fire detections across California and projects where the wind could push them. It lists the hospitals, schools and fire stations in the path, with an estimated arrival time for each. You can also start a simulated fire anywhere in the state.

![A simulated fire in Altadena with 88 facilities in its projected path](web/public/og.png)

> This is a demonstration, not a safety tool. In an emergency, follow [CAL FIRE](https://www.fire.ca.gov/incidents) and local officials.

## Two versions, one idea

| | Hosted app (`web/`) | Streaming pipeline (repository root) |
|---|---|---|
| Purpose | Public demo that runs for free | High-volume event processing, run locally |
| Ingest | Scheduled GitHub Actions job | Kafka |
| Spatial join | TypeScript grid index | Spark Structured Streaming with Apache Sedona |
| Storage | Static JSON on GitHub Pages | DuckDB |
| Interface | MapLibre GL | Streamlit and PyDeck |
| Spread shape | Wind-driven ellipse with arrival times | Triangular wind cone |

The streaming pipeline is the original UC Riverside project. See [docs/STREAMING.md](docs/STREAMING.md) to run it.

## How the hosted app works

```mermaid
flowchart LR
  A[NASA FIRMS<br>VIIRS detections] --> J
  B[NIFC WFIGS<br>incidents] --> J
  C[Open-Meteo<br>wind and humidity] --> J
  J[GitHub Actions, every 30 min<br>cluster, enrich, join] --> P[GitHub Pages<br>snapshot.json]
  P --> U[Browser]
  F[31,779 facilities<br>OpenStreetMap] --> J
  F --> U
  C -->|weather at the clicked point| U
```

1. **Cluster.** Detections from the last 48 hours within 1.5 km of each other become one heat source.
2. **Enrich.** Each source gets current weather and is matched to reported incidents by location. If weather is missing, the app shows no projection instead of guessing.
3. **Project.** The fire grows as an ellipse. The head moves at 10% of wind speed (Cruz & Alexander 2019), slowed by a humidity factor, and the shape follows Alexander (1985).
4. **Join.** A grid index narrows the candidates. Because the ellipse grows self-similarly, each arrival time is the root of a quadratic, so no time-stepping is needed.

The scheduled job and the browser simulator import the same engine from [`web/src/engine`](web/src/engine). Tests check the join against a brute-force polygon test.

**Not modelled:** terrain, vegetation, roads, water, flying embers and firefighting. The humidity factor is a simple heuristic. A heat detection may also be a controlled burn or an industrial site.

## Run it locally

You need Node.js 22 or later. No API keys are required.

```bash
cd web
npm install
npm run snapshot   # fetch live data
npm run dev
```

Run the checks with `npm test` and `npm run typecheck`.

## Team

**Prince Savsaviya:** Implemented the overall system architecture, Kafka producer scripts, and the simulation stress-testing frameworks. Designed the latency measurement pipelines and verified P95 SLAs.

**Viswanadh R. Challa:** Developed the core Apache Spark and Sedona streaming job. Re-wrote the complex mathematical polygon UDFs into purely native JVM Spark SQL extensions, driving the primary 10x latency optimization.

**Ali Rezayi Nejad:** Engineered the Streamlit dashboard, integrating DuckDB live polling, Folium interactive selectors, and PyDeck visualization. Formulated the H3HexagonLayer aggregation strategy for state-wide rendering.

**Anish Ashok Kale:** Managed spatial data procurement and transformations. Designed the semantic string-categorization logic to avoid runtime POI joins, and constructed the H3 Resolution 7 dataset partitioning pipelines.

The hosted web app was added later by Rahul Challa.

## Data credits

NASA FIRMS, NIFC WFIGS, [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) and the U.S. Census Bureau. Facilities and map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL). Map tiles by [OpenFreeMap](https://openfreemap.org/).
