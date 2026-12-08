# Landscrapers — Baguio Road Accessibility

Stage 1 web GIS for the undergraduate thesis. The React/TypeScript/Vite site uses React Leaflet and static GeoJSON; no custom backend, database, API key or basemap tile request is required. The data originate from the separate data mining project, not finalized thesis results.

## Run locally

Install Node.js 22 (or a compatible current LTS version). From this directory:

```sh
npm install
npm run dev
```

Open the local URL Vite prints (usually http://localhost:5173). To deploy: `npm run build` then host `dist/` on a static host. `npm run preview` serves the build locally. The initial npm installation requires internet access. Dependency installation/build could not be verified in the preparation environment because DNS access to npm was blocked. The separate offline HTML uses a native Canvas map and does not require npm.

## Current features

- Data Explorer and Road Prioritization, based on the approved HTML layout.
- Search all 129 barangays; zoom to the selected boundary; filter intersecting roads (intersection length above 0.01 m, not just a touching endpoint).
- Four independently toggleable real data layers; 7,565 road segments and 12 access points representing five hospitals. Susceptibility starts hidden for legibility.
- Click any visible road or ranking row to inspect its details. Back returns to ranking, no default selection. Compact collapsible panels.
- Interim screening: proportion of road geometry in high or very high susceptibility classes (HL + VHL shares), limited to the supplied `closure_candidate` segments. Descending score (rounded to 10 decimal places to treat floating-point noise as ties), tie-break by exact segment ID; this is **not** B1 or a finalized priority/risk score. It does not indicate current closures or predict real-time safety. Unknown and outside shares are retained in road details. Unknown susceptibility areas are mapped separately. The other five methods are disabled pending validated results.
- Citywide susceptibility coverage = 1 − unknown coverage area intersecting city / city area. Hospital reachability is intentionally unavailable until baseline simulation outputs are provided.

## Data and research integration

`public/data/` contains WGS84 GeoJSON files generated from the supplied processed GeoPackages, with original physical segment IDs retained. The map is a display of research geometry, with no external tiles. Original research files are not modified. Data source: the user's data mining project (processed road geometry based on OpenStreetMap, barangay boundaries, landslide susceptibility, hospital access points). Retain upstream source attributions and verify distribution permissions before public deployment.

Rebuild the current web dataset:

```sh
python -m pip install -r requirements.txt
python scripts/prepare_data.py /path/to/processed
```

The four required input GPKGs are `barangays_processed.gpkg`, `physical_road_segments_with_exposure.gpkg`, `landslide_susceptibility_processed.gpkg`, and `hospital_access_points_processed.gpkg`.

Next, obtain `segment_accessibility_loss.csv`, `engineered_features.csv`, `baseline_origins.csv`, `baseline_barangays.csv`, and simulation/feature summaries. Join validated scores on `physical_segment_id` (exported as `id`); do not join by road name or use missing scores as zero. Once the thesis defines B1, B2, B3, B4 and UA, publish their results as separate fields with provenance and enable the corresponding ranking methods. No simulation is rerun by the browser. For baseline `summary.json`, the schema accepts `{"reachable": integer, "total": integer}` after validation. The current value is null. Replace or extend the export script when the final thesis pipeline is ready.

The separate standalone HTML preview reproduces the UI with embedded data and a Canvas renderer; it is not the production React build. The source project uses CSS from the approved prototype to preserve exact styling instead of adding Tailwind at this stage.
