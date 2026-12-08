"""Build display-only in-city and connected outside road geometry from exported GeoJSON.
Run after prepare_data.py. No source roads or routing data are modified.
"""
import json
import sys
from collections import defaultdict, deque
from pathlib import Path
from shapely.geometry import shape, mapping, MultiLineString, Point
from shapely import union_all
from shapely.ops import transform
from pyproj import Transformer

DATA = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / 'public/data'
OUTPUT = Path(sys.argv[2]) if len(sys.argv) > 2 else DATA
OUTPUT.mkdir(parents=True, exist_ok=True)
roads = json.loads((DATA / 'roads.geojson').read_text())['features']
barangays = {f['properties']['barangay_name']: shape(f['geometry']) for f in json.loads((DATA / 'barangays.geojson').read_text())['features']}
city = union_all(list(barangays.values()))
# Buffer in metric UTM zone 51N, not latitude/longitude degrees.
project = Transformer.from_crs(4326, 32651, always_xy=True).transform
unproject = Transformer.from_crs(32651, 4326, always_xy=True).transform
BUFFER_METERS = 500
buffer_metric = transform(project, city).buffer(BUFFER_METERS, quad_segs=32)
buffer_wgs84 = transform(unproject, buffer_metric)


def lines(geometry):
    if geometry.geom_type == 'LineString':
        return [geometry] if not geometry.is_empty and geometry.length > 0 else []
    if hasattr(geometry, 'geoms'):
        return [line for part in geometry.geoms for line in lines(part)]
    return []

# Use exact shared original endpoints; do not connect roads merely because they cross on the map.
# This is undirected display connectivity, not a routing or accessibility calculation.
geoms = [shape(f['geometry']) for f in roads]
inside = [lines(g.intersection(city)) for g in geoms]
outside = [lines(g.difference(city).intersection(buffer_wgs84)) for g in geoms]
endpoints = [(tuple(g.coords[0]), tuple(g.coords[-1])) for g in geoms]
node_to_roads = defaultdict(list)
for i, nodes in enumerate(endpoints):
    for node in set(nodes):
        node_to_roads[node].append(i)

# Exterior-only components, seeded by adjacency to roads with in-city geometry.
# Keep exterior components that connect to the in-city road network.
external = {i for i, parts in enumerate(inside) if not parts and outside[i]}
connected_external = set()
remaining = set(external)
while remaining:
    seed = min(remaining)
    remaining.remove(seed)
    queue = deque([seed]); component = [seed]; neighbors = set()
    while queue:
        i = queue.popleft()
        for node in endpoints[i]:
            for j in node_to_roads[node]:
                if j in remaining:
                    remaining.remove(j); queue.append(j); component.append(j)
                elif inside[j]:
                    neighbors.add(j)
    if neighbors:
        connected_external.update(component)

features = []
def emit(i, parts, is_outside, areas):
    if not parts:
        return
    geometry = parts[0] if len(parts) == 1 else MultiLineString(parts)
    features.append({'type':'Feature','geometry':mapping(geometry),'properties':{
        'id':roads[i]['properties']['id'], 'outside':is_outside, 'areas':areas}})

for i, road in enumerate(roads):
    areas = road['properties']['areas']
    emit(i, inside[i], False, areas)
    if inside[i] or i in connected_external:
        emit(i, outside[i], True, [])

# Tag each connected exterior component with its actual city-boundary attachment
# barangays. Do not split at internal barangay boundaries or apply a barangay buffer.
# An exterior component can attach to more than one boundary barangay, in which
# case its full geometry is visible in each of those barangays' views.
# The tolerance is about 1 mm in WGS84, only for geometric boundary roundoff.
EPS = 1e-8
boundary = city.boundary
boundary_barangays = {name: polygon for name, polygon in barangays.items()
                      if polygon.intersection(boundary).length > 1e-10}
interior_features = [f for f in features if not f['properties']['outside']]
parts = []
endpoint_index = defaultdict(list)
for feature in features:
    if not feature['properties']['outside']:
        continue
    for line in lines(shape(feature['geometry'])):
        i = len(parts)
        nodes = (tuple(line.coords[0]), tuple(line.coords[-1]))
        names = set()
        for node in set(nodes):
            endpoint_index[node].append(i)
            point = Point(node)
            if point.distance(boundary) <= EPS:
                names.update(name for name, polygon in boundary_barangays.items()
                             if point.distance(polygon) <= EPS)
        parts.append((feature['properties']['id'], line, nodes, names))

remaining = set(range(len(parts)))
# Group by ID and attachment set, preserving all geometry and road IDs.
tagged = defaultdict(list)
while remaining:
    seed = min(remaining)
    remaining.remove(seed)
    queue = deque([seed]); component = []; names = set()
    while queue:
        i = queue.popleft(); component.append(i)
        _, _, nodes, local_names = parts[i]
        names.update(local_names)
        for node in nodes:
            for j in endpoint_index[node]:
                if j in remaining:
                    remaining.remove(j); queue.append(j)
    # Clipping may disconnect a component at the buffer edge. Only retain
    # components still attached to the city boundary inside the buffer.
    if not names:
        continue
    for i in component:
        road_id, line, _, _ = parts[i]
        tagged[(road_id, tuple(sorted(names)))].append(line)

features = interior_features
for (road_id, names), geometries in tagged.items():
    geometry = geometries[0] if len(geometries) == 1 else MultiLineString(geometries)
    features.append({'type': 'Feature', 'geometry': mapping(geometry), 'properties': {
        'id': road_id, 'outside': True, 'areas': list(names)}})

(OUTPUT / 'road_display.geojson').write_text(json.dumps({'type':'FeatureCollection','features':features},separators=(',',':'),allow_nan=False))
print(f'{sum(bool(p) for p in inside)} in-city segments; {sum(bool(a and b) for a,b in zip(inside,outside))} crossing segments; {len(connected_external)} connected exterior-only segments; {len(external)-len(connected_external)} isolated exterior-only segments omitted from display.')

# The dashed line is the outer boundary only, not the city/inner edge of a ring.
buffer_feature = {'type':'Feature','geometry':mapping(buffer_wgs84.boundary),'properties':{'buffer_m':BUFFER_METERS,'areas':sorted(boundary_barangays)}}
(OUTPUT / 'outlier_buffer.geojson').write_text(json.dumps({'type':'FeatureCollection','features':[buffer_feature]},separators=(',',':'),allow_nan=False))
print(f'{len(features)} display features, {sum(f["properties"]["outside"] for f in features)} external features; {len(boundary_barangays)} boundary barangays.')
