"""Convert the supplied processed data mining GeoPackages to display-only WGS84 GeoJSON.
Run: python scripts/prepare_data.py /path/to/processed
"""
import sys, json, pathlib, geopandas as gpd, pandas as pd, shapely
root=pathlib.Path(sys.argv[1]); out=pathlib.Path(__file__).resolve().parents[1]/'public/data'; out.mkdir(parents=True,exist_ok=True)
b=gpd.read_file(root/'barangays_processed.gpkg'); r=gpd.read_file(root/'physical_road_segments_with_exposure.gpkg').reset_index(drop=True); h=gpd.read_file(root/'hospital_access_points_processed.gpkg'); s=gpd.read_file(root/'landslide_susceptibility_processed.gpkg',layer='susceptibility'); u=gpd.read_file(root/'landslide_susceptibility_processed.gpkg',layer='unknown_coverage')
assert r.physical_segment_id.is_unique and b.barangay_name.is_unique
# Membership by positive length of intersection, not endpoint touches. A road can belong to multiple barangays.
pairs=gpd.sjoin(r[['geometry']],b[['barangay_name','geometry']],how='inner',predicate='intersects'); lens=shapely.length(shapely.intersection(pairs.geometry.array,b.loc[pairs.index_right,'geometry'].array)); pairs=pairs.assign(overlap=lens); groups=pairs[pairs.overlap>0.01].sort_values('overlap',ascending=False).groupby(level=0).barangay_name.agg(list).to_dict()
r['areas']=[groups.get(i,[]) for i in r.index]; r['area']=r.areas.map(lambda x:x[0] if x else 'Outside barangay polygons'); r['id']=r.physical_segment_id; r['name']=r.name.fillna('').replace('', 'Unnamed road'); r['high_share']=r.exposure_HL_share+r.exposure_VHL_share
# Screening score, not thesis B1. Missing/unknown/outside shares are retained; not silently mapped to low.
cols=['id','name','area','areas','road_length_m','highway','routing_access_mode','closure_candidate','exposure_LL_share','exposure_ML_share','exposure_HL_share','exposure_VHL_share','exposure_DF_share','exposure_UNKNOWN_share','exposure_OUTSIDE_share','mapped_share','high_share','geometry']
def save(df,name):
 d=json.loads(df.to_crs(4326).to_json(drop_id=True,na='null')); (out/(name+'.geojson')).write_text(json.dumps(d,separators=(',',':'),allow_nan=False)); return d
save(r[cols],'roads'); save(b[['barangay_id','barangay_name','geometry']],'barangays'); save(pd.concat([s[['class_code','geometry']],u[['class_code','geometry']]],ignore_index=True),'susceptibility'); save(h[['entrance_id','hospital_name','eligible_for_routing','geometry']],'hospitals')
area=b.geometry.union_all().area; unknown=u.geometry.union_all().intersection(b.geometry.union_all()).area
summary={'barangays':len(b),'roads':len(r),'hospitals':int(h.hospital_name.nunique()),'susceptibilityCoverage':100*(1-unknown/area),'candidates':int(r.closure_candidate.sum()),'baseline':None,'source':'Processed data mining project (interim, not thesis findings)'}
(out/'summary.json').write_text(json.dumps(summary,indent=2)); print(summary)
