"""Export preliminary B3 results from the original simulation output ZIP.
Run from the project with Python 3.10+ (standard library only):
  python scripts/prepare_accessibility.py path/to/drive-download.zip
No graph simulation is performed here. Only original measured outputs are exported.
"""
import argparse
import csv
import hashlib
import io
import json
import math
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile


def require(condition, message):
    if not condition:
        raise ValueError(message)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('outputs_zip', type=Path)
    parser.add_argument('--data-dir', type=Path, default=Path(__file__).resolve().parents[1] / 'public' / 'data')
    args = parser.parse_args()
    data = args.data_dir
    roads = json.loads((data / 'roads.geojson').read_text(encoding='utf-8'))
    barangays = json.loads((data / 'barangays.geojson').read_text(encoding='utf-8'))
    eligible = {f['properties']['id'] for f in roads['features'] if f['properties']['closure_candidate'] is True}
    names = {f['properties']['barangay_name'] for f in barangays['features']}
    with ZipFile(args.outputs_zip) as z:
        manifest = json.loads(z.read('simulation/simulation_summary.json'))
        require(manifest['status'] == 'complete', 'Simulation not complete')
        meta = manifest['methodology']
        require(meta['caps'][0] == 1.0, 'Expected C=1 primary result')
        def verify(path, expected):
            h = hashlib.sha256()
            with z.open(path) as f:
                for block in iter(lambda: f.read(1024*1024), b''):
                    h.update(block)
            require(h.hexdigest() == expected, f'Checksum mismatch: {path}')
        for path in ('segment_accessibility_loss.csv','barangay_accessibility_loss.csv','simulation_candidates.csv'):
            verify('simulation/'+path, manifest['output_sha256'][path])
        verify('baseline/baseline_origins.csv', meta['inputs_sha256']['origins'])
        verify('baseline/hospital_nodes.csv', meta['inputs_sha256']['hospitals'])
        def rows(path):
            with z.open(path) as f, io.TextIOWrapper(f, encoding='utf-8-sig', newline='') as text:
                yield from csv.DictReader(text)
        def loss(value):
            v = float(value)
            require(math.isfinite(v) and 0 <= v <= 1, f'Invalid loss: {value}')
            return v
        def number(value):
            v = float(value)
            require(math.isfinite(v) and v >= 0, f'Invalid numeric value: {value}')
            return v
        def optional(value):
            return number(value) if value and value.lower() not in ('nan','inf') else None
        def count(value):
            v = int(value)
            require(v >= 0, f'Invalid count: {value}')
            return v
        baseline = {}
        for row in rows('baseline/baseline_barangays.csv'):
            name = row['barangay']; require(name in names and name not in baseline, f'Invalid baseline barangay: {name}')
            baseline[name] = {'total': count(row['total_origin_nodes']), 'reachable': count(row['reachable_origin_nodes']),
                              'meanDistanceKm': optional(row['mean_distance_km']), 'nearestHospital': row['predominant_nearest_hospital'] or None}
            require(baseline[name]['total'] == baseline[name]['reachable'] + count(row['unreachable_origin_nodes']), 'Baseline count mismatch')
        require(set(baseline) == names, 'Baseline barangay coverage mismatch')
        origin_totals = defaultdict(int); origin_reachable = defaultdict(int); origin_distances = defaultdict(float)
        for row in rows('baseline/baseline_origins.csv'):
            name = row['barangay']; require(name in names, f'Unknown origin barangay: {name}')
            origin_totals[name] += 1
            if row['reachable'].lower() == 'true':
                origin_reachable[name] += 1
                origin_distances[name] += number(row['distance_m'])
        for name,b in baseline.items():
            require(b['total'] == origin_totals[name] and b['reachable'] == origin_reachable[name], f'Origin count mismatch: {name}')
            if b['reachable']:
                require(abs(b['meanDistanceKm'] - origin_distances[name]/b['reachable']/1000) < 1e-8, f'Baseline mean mismatch: {name}')
        total = sum(origin_totals.values()); reachable = sum(origin_reachable.values())
        require(total == meta['origins'] and reachable == meta['reachable_origins'] == meta['eligible_origins'], 'Manifest origin counts mismatch')
        records = {}
        for row in rows('simulation/segment_accessibility_loss.csv'):
            sid = row['physical_segment_id']; require(sid in eligible and sid not in records, f'Invalid candidate ID: {sid}')
            require(count(row['total_origins']) == total and count(row['loss_eligible_origins']) == reachable and count(row['loss_eligible_barangays']) == len(names), f'Cohort mismatch: {sid}')
            r = {'id':sid, 'loss':loss(row['accessibility_loss']), 'affectedOrigins':count(row['affected_origins']),
                 'isolatedOrigins':count(row['newly_isolated_origins']), 'detourOrigins':count(row['detour_origins']),
                 'affectedBarangays':count(row['affected_barangays']), 'postReachable':count(row['post_reachable_origins']),
                 'pairedReachable':count(row['paired_reachable_origins']), 'meanAddedM':optional(row['mean_added_distance_m']),
                 'impacts':[]}
            require(r['affectedOrigins'] == r['isolatedOrigins'] + r['detourOrigins'] and r['postReachable'] == reachable-r['isolatedOrigins'], f'Impact mismatch: {sid}')
            records[sid] = r
        require(set(records) == eligible and len(records) == manifest['scenario_count'], 'Candidate coverage mismatch')
        candidates = {row['physical_segment_id'] for row in rows('simulation/simulation_candidates.csv')}
        require(candidates == eligible, 'Candidate table mismatch')
        # Retain every affected barangay, plus validate the complete dense table.
        # Omitted rows have verified zero loss and zero affected origins.
        seen = defaultdict(set); sums = defaultdict(float); aggregates = defaultdict(lambda:[0,0,0,0]); n=0
        for row in rows('simulation/barangay_accessibility_loss.csv'):
            sid,name = row['physical_segment_id'],row['barangay']; n+=1
            require(sid in records and name in names and name not in seen[sid], 'Unknown or duplicate segment/barangay result')
            seen[sid].add(name); v=loss(row['accessibility_loss']); sums[sid]+=v
            affected=count(row['affected_origins']); isolated=count(row['newly_isolated_origins']); detour=count(row['detour_origins'])
            require(affected==isolated+detour and count(row['loss_eligible_origins'])==baseline[name]['reachable'], 'Barangay cohort or impact mismatch')
            a=aggregates[sid]; a[0]+=affected; a[1]+=isolated; a[2]+=detour; a[3]+=int(affected>0)
            require(affected>0 or v==0, 'Nonzero loss in unaffected barangay')
            if affected:
                records[sid]['impacts'].append({'barangay':name,'loss':v,'affectedOrigins':affected,'isolatedOrigins':isolated,'detourOrigins':detour,'meanAddedM':optional(row['mean_added_distance_m']),'pairedReachable':count(row['paired_reachable_origins'])})
        require(n==manifest['barangay_row_count'], 'Barangay result count mismatch')
        for sid,r in records.items():
            require(seen[sid]==names and abs(sums[sid]/len(names)-r['loss'])<1e-10, f'Equal-barangay loss mismatch: {sid}')
            require(aggregates[sid]==[r['affectedOrigins'],r['isolatedOrigins'],r['detourOrigins'],r['affectedBarangays']], f'Aggregate mismatch: {sid}')
            r['impacts'].sort(key=lambda v:(-v['loss'],v['barangay']))
        payload={'method':'B3','metric':'normalized_accessibility_loss','scenario':'reference','penalty':1,'weighting':'equal_barangay','source':'simulation/segment_accessibility_loss.csv','status':'preliminary','sourceChecksums':manifest['output_sha256'],'baseline':{'total':total,'reachable':reachable,'meanDistanceKm':sum(origin_distances.values())/reachable/1000,'barangays':baseline},'records':[records[k] for k in sorted(records)]}
        path=data/'segment_accessibility.json'
        path.write_text(json.dumps(payload,ensure_ascii=False,separators=(',',':'),allow_nan=False),encoding='utf-8')
        print(f'Wrote {path}: {len(records):,} candidates, {n:,} validated barangay rows, {sum(len(r["impacts"]) for r in records.values()):,} affected barangay records.')

if __name__=='__main__':
    main()