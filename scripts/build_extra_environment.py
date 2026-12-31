#!/usr/bin/env python3
"""Build extra offline layers for lifelong_journey's Geographic Atlas:
  - data/environment/physical.js : Elevation (0.05°/0.01°), VIIRS Nighttime Lights (0.05°/0.01°), Biomes (0.05°)
  - data/environment/basins.js   : HydroBASINS Level 3 watershed polygons (Chinese named)

Select --layer physical to build without HydroBASINS. Select --layer basins
only after reviewing the HydroSHEDS terms. See docs/DATA_SOURCES.md.
Sources:
  - Mapzen / AWS Open Data Terrarium DEM tiles (EPSG:3857 -> EPSG:4326 meters)
  - NASA GIBS VIIRS Black Marble 2016-01-01 (EPSG:4326 500m tiles)
  - RESOLVE Ecoregions 2017 (BIOME_NUM 1..14)
  - ESA land cover (if no local terrain.js is available)
  - HydroSHEDS HydroBASINS v1c Level 3 (as, eu, si, na, sa, af, au)
"""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor, as_completed
import gzip
import io
import json
import math
from pathlib import Path
import re
import subprocess
import zipfile

import numpy as np
from PIL import Image
from rasterio.features import rasterize
from rasterio.transform import from_origin
import shapefile
from shapely import make_valid
from shapely.geometry import Point, shape
from shapely.prepared import prep

OUT = Path(__file__).resolve().parents[1] / 'data' / 'environment'
TERRAIN_JS = OUT / 'terrain.js'
TERRARIUM_TILE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
GIBS_TILE = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/VIIRS_Black_Marble/default/2016-01-01/500m/{z}/{r}/{c}.png'
ECOREGIONS_URL = 'https://storage.googleapis.com/teow2016/Ecoregions2017.zip'
HYBAS_URL = 'https://data.hydrosheds.org/file/hydrobasins/standard/hybas_{reg}_lev03_v1c.zip'
HYBAS_REGIONS = ['as', 'eu', 'si', 'na', 'sa', 'af', 'au']

# Curated anchor points (lat, lng, Chinese watershed name)
BASIN_ANCHORS = [
    # China major basins
    (32.06, 118.80, '长江流域'),
    (30.58, 114.27, '长江流域'),
    (29.56, 106.55, '长江流域'),
    (30.67, 104.06, '长江流域'),
    (34.75, 113.62, '黄河流域'),
    (36.06, 103.83, '黄河流域'),
    (40.82, 111.75, '黄河流域'),
    (36.65, 117.12, '黄河流域'),
    (23.13, 113.26, '珠江流域'),
    (22.82, 108.37, '珠江流域'),
    (25.04, 102.71, '珠江流域'),
    (32.94, 117.39, '淮河流域'),
    (34.26, 117.18, '淮河流域'),
    (39.90, 116.40, '海河流域'),
    (39.13, 117.20, '海河流域'),
    (38.04, 114.51, '海河流域'),
    (45.75, 126.65, '黑龙江与松花江流域'),
    (43.82, 125.32, '黑龙江与松花江流域'),
    (41.80, 123.43, '辽河流域'),
    (26.07, 119.30, '东南诸河'),
    (24.48, 118.09, '东南诸河'),
    (28.00, 120.67, '东南诸河'),
    (30.27, 120.15, '钱塘江与东南诸河'),
    (25.03, 121.56, '台湾诸河'),
    (20.02, 110.35, '海南岛水系'),
    (21.99, 100.80, '澜沧江-湄公河流域'),
    (11.56, 104.92, '澜沧江-湄公河流域'),
    (25.12, 98.85, '怒江-萨尔温江流域'),
    (29.65, 91.10, '雅鲁藏布江流域'),
    (23.81, 90.41, '恒河-布拉马普特拉流域'),
    (32.50, 84.50, '青藏内流区'),
    (36.90, 99.90, '青海湖与柴达木内流区'),
    (40.55, 81.28, '塔里木内流区'),
    (43.82, 87.62, '准噶尔内流区'),
    (39.77, 98.51, '河西内流区'),
    (22.50, 103.90, '红河流域'),
    (21.03, 105.85, '红河流域'),
    # East / South / Central Asia
    (35.68, 139.69, '日本列岛水系'),
    (34.69, 135.50, '日本列岛水系'),
    (37.57, 126.98, '朝鲜半岛水系'),
    (53.15, 107.35, '叶尼塞-贝加尔流域'),
    (56.01, 92.87, '叶尼塞-贝加尔流域'),
    (47.92, 106.92, '叶尼塞-贝加尔流域'),
    (62.03, 129.73, '勒拿河流域'),
    (55.01, 82.93, '鄂毕河流域'),
    (41.30, 69.24, '咸海内流区（锡尔-阿姆河）'),
    (39.65, 66.96, '咸海内流区（锡尔-阿姆河）'),
    (43.24, 76.95, '伊犁河-巴尔喀什湖内流区'),
    (42.50, 77.50, '中亚内流区'),
    (28.61, 77.21, '恒河流域'),
    (22.57, 88.36, '恒河流域'),
    (31.52, 74.36, '印度河流域'),
    (24.86, 67.01, '印度河流域'),
    (16.87, 96.20, '伊洛瓦底江流域'),
    (13.76, 100.50, '湄南河流域'),
    (33.31, 44.37, '底格里斯-幼发拉底流域'),
    (1.35, 103.82, '马来半岛与巽他水系'),
    (14.60, 120.98, '菲律宾群岛水系'),
    # Europe
    (55.75, 37.62, '伏尔加河流域'),
    (59.93, 30.31, '波罗的海水系'),
    (45.46, 9.19, '波河流域'),
    (44.49, 11.34, '波河流域'),
    (41.90, 12.50, '亚平宁水系'),
    (48.21, 16.37, '多瑙河流域'),
    (47.50, 19.04, '多瑙河流域'),
    (50.94, 6.96, '莱茵河流域'),
    (47.37, 8.54, '莱茵河流域'),
    (48.86, 2.35, '塞纳河流域'),
    (45.76, 4.83, '罗讷河流域'),
    (51.51, -0.13, '不列颠岛水系'),
    (40.42, -3.70, '伊比利亚水系'),
    (59.33, 18.07, '北欧水系'),
    (50.45, 30.52, '第聂伯河流域'),
    (47.23, 39.70, '顿河流域'),
    # Americas, Africa, Oceania
    (38.63, -90.20, '密西西比河流域'),
    (43.65, -79.38, '圣劳伦斯-五大湖流域'),
    (40.71, -74.01, '北大西洋沿海诸河'),
    (36.17, -115.14, '科罗拉多河流域'),
    (45.52, -122.68, '哥伦比亚河流域'),
    (-3.12, -60.02, '亚马孙河流域'),
    (-34.60, -58.38, '拉普拉塔河流域'),
    (30.04, 31.24, '尼罗河流域'),
    (-4.32, 15.31, '刚果河流域'),
    (-26.20, 28.04, '奥兰治-林波波流域'),
    (-34.93, 138.60, '墨累-达令流域'),
    (-33.87, 151.21, '澳大利亚东岸诸河'),
]

REGION_FALLBACK = {
    'as': ('亚洲内流区', '亚洲沿海诸河'),
    'eu': ('欧亚内流区', '欧洲沿海诸河'),
    'si': ('西伯利亚内流区', '北亚流域'),
    'na': ('北美内流区', '北美沿海诸河'),
    'sa': ('南美内流区', '南美沿海诸河'),
    'af': ('非洲内流区', '非洲沿海诸河'),
    'au': ('澳洲内流区', '大洋洲沿海诸河'),
}


def compact(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':'))


def fetch(path, url):
    if path.is_file() and zipfile.is_zipfile(path):
        return path
    part = path.with_suffix(path.suffix + '.part')
    subprocess.run(['curl', '-fsSL', '--retry', '3', '--connect-timeout', '30', '-o', str(part), url], check=True)
    if not zipfile.is_zipfile(part):
        raise ValueError(f'Unexpected response from {url}')
    part.replace(path)
    return path


def emit(name, meta, raw, output_dir=OUT):
    data = base64.b64encode(gzip.compress(raw, compresslevel=7, mtime=0)).decode('ascii')
    doc = '/* Generated by scripts/build_extra_environment.py. */\n'
    doc += 'window.FP.EnvironmentData.register(' + compact(name) + ',' + compact(meta) + ',"' + data + '");\n'
    path = output_dir / (name + '.js')
    tmp = path.with_suffix('.part')
    tmp.write_text(doc, encoding='utf8')
    tmp.replace(path)
    print(f'EMITTED {path.name}: {len(raw)/1024/1024:.2f} MB decoded, {path.stat().st_size/1024/1024:.2f} MB on disk')


def load_existing_land_masks(path=TERRAIN_JS):
    txt = path.read_text(encoding='utf8')
    m = re.search(r'register\("terrain",(\[.*?\]),"([^"]+)"\)', txt)
    if not m:
        raise ValueError('Could not parse terrain.js header')
    meta = json.loads(m.group(1))
    if meta[:2] != [[3600, 7200], [4000, 4000]]:
        raise ValueError(f'Unexpected terrain grid sizes in {path}')
    raw = gzip.decompress(base64.b64decode(m.group(2)))
    gh, gw = meta[0]
    eh, ew = meta[1]
    g_arr = np.frombuffer(raw[:gh * gw], dtype=np.uint8).reshape((gh, gw))
    e_arr = np.frombuffer(raw[gh * gw:gh * gw + eh * ew], dtype=np.uint8).reshape((eh, ew))
    # cover = val & 15; land is cover > 0 (and not pure open ocean; keep cover==9 inland water too)
    g_land = (g_arr & 15) > 0
    e_land = (e_arr & 15) > 0
    # Note: build_environment.py zeroed out East Asia copy in g_arr[640:1440, 5540:6340]
    return g_land, e_land


def land_masks(cache, output_dir, terrain=None):
    candidates = [terrain] if terrain is not None else [output_dir / 'terrain.js', TERRAIN_JS]
    for path in candidates:
        if not path.is_file() and terrain is None:
            continue
        with path.open('rb') as src:
            if src.read(80).startswith(b'/* Dataset omitted') and terrain is None:
                continue
        print(f'Using land cover from {path}', flush=True)
        return load_existing_land_masks(path)

    # Only request the two cover grids, not the rest of the terrain pack.
    if __package__:
        from .build_environment import cover_sources, fetch_inputs, land_cover_grids
    else:
        from build_environment import cover_sources, fetch_inputs, land_cover_grids
    fetch_inputs(cache, cover_sources())
    globe, east = land_cover_grids(cache)
    globe[640:1440, 5540:6340] = 0
    return globe > 0, east > 0


def fetch_tile(path, url, side):
    def valid(file):
        try:
            with Image.open(file) as img:
                if img.format != 'PNG' or img.size != (side, side):
                    return False
                img.verify()
            return True
        except (OSError, SyntaxError):
            return False

    if valid(path):
        return path
    part = path.with_suffix('.part')
    subprocess.run(['curl', '-fsSL', '--retry', '3', '--connect-timeout', '20', '-o', str(part), url], check=True)
    if not valid(part):
        raise ValueError(f'Unexpected tile from {url}')
    part.replace(path)
    return path


def fetch_tiles(cache, tasks, worker):
    size = 0
    with ThreadPoolExecutor(max_workers=6) as ex:
        futures = [ex.submit(worker, cache, *task) for task in tasks]
        try:
            for i, future in enumerate(as_completed(futures), 1):
                size += future.result().stat().st_size
                if i % 20 == 0 or i == len(tasks):
                    print(f'[{i}/{len(tasks)}] tiles ready: {size / 1024**2:.1f} MiB (including cache)', flush=True)
        except BaseException:
            for future in futures:
                future.cancel()
            raise


def fetch_terrarium_tile(cache, z, x, y):
    tdir = cache / 'terrarium' / str(z)
    tdir.mkdir(exist_ok=True, parents=True)
    path = tdir / f'{x}_{y}.png'
    url = TERRARIUM_TILE.format(z=z, x=x, y=y)
    return fetch_tile(path, url, 256)


def sample_terrarium_bbox(cache, z, lat_min, lat_max, lng_min, lng_max, out_h, out_w):
    n = 1 << z
    def lng_to_x(lng):
        return (lng + 180.0) / 360.0 * n
    def lat_to_y(lat):
        lc = max(-85.0511, min(85.0511, lat))
        lr = math.radians(lc)
        return (1.0 - math.log(math.tan(lr) + 1.0 / math.cos(lr)) / math.pi) / 2.0 * n

    x0 = max(0, int(math.floor(lng_to_x(lng_min))))
    x1 = min(n - 1, int(math.floor(lng_to_x(lng_max - 1e-6))))
    y0 = max(0, int(math.floor(lat_to_y(lat_max))))
    y1 = min(n - 1, int(math.floor(lat_to_y(lat_min + 1e-6))))
    tasks = [(z, tx, ty) for ty in range(y0, y1 + 1) for tx in range(x0, x1 + 1)]
    print(f'Fetching {len(tasks)} AWS Terrarium z={z} tiles ({out_h}x{out_w})...')
    fetch_tiles(cache, tasks, fetch_terrarium_tile)

    mh = (y1 - y0 + 1) * 256
    mw = (x1 - x0 + 1) * 256
    mosaic = np.zeros((mh, mw), dtype=np.float32)
    for tz, tx, ty in tasks:
        im = Image.open(cache / 'terrarium' / str(tz) / f'{tx}_{ty}.png').convert('RGB')
        rgb = np.asarray(im, dtype=np.float32)
        elev = (rgb[:, :, 0] * 256.0 + rgb[:, :, 1] + rgb[:, :, 2] / 256.0) - 32768.0
        ry = (ty - y0) * 256
        rx = (tx - x0) * 256
        mosaic[ry:ry + 256, rx:rx + 256] = elev

    # Reproject EPSG:3857 mosaic directly to exact EPSG:4326 pixel centers
    lats = lat_max - (np.arange(out_h, dtype=np.float64) + 0.5) * (lat_max - lat_min) / out_h
    lngs = lng_min + (np.arange(out_w, dtype=np.float64) + 0.5) * (lng_max - lng_min) / out_w
    lats_c = np.clip(lats, -85.0511, 85.0511)
    lr = np.radians(lats_c)
    py_f = ((1.0 - np.log(np.tan(lr) + 1.0 / np.cos(lr)) / math.pi) / 2.0 * n - y0) * 256.0
    px_f = ((lngs + 180.0) / 360.0 * n - x0) * 256.0
    py_i = np.clip(np.floor(py_f).astype(np.int32), 0, mh - 1)
    px_i = np.clip(np.floor(px_f).astype(np.int32), 0, mw - 1)
    return mosaic[py_i[:, None], px_i[None, :]].astype(np.int16)


def fetch_elevation_grids(cache):
    g_elev = sample_terrarium_bbox(cache, 4, -90.0, 90.0, -180.0, 180.0, 3600, 7200)
    e_elev = sample_terrarium_bbox(cache, 7, 18.0, 58.0, 97.0, 137.0, 4000, 4000)
    print(f'Terrarium elevation loaded: global {g_elev.shape} [{g_elev.min()}..{g_elev.max()}m], east {e_elev.shape} [{e_elev.min()}..{e_elev.max()}m]')
    return g_elev, e_elev


def classify_elevation(elev, land_mask):
    out = np.zeros(elev.shape, dtype=np.uint8)
    valid = land_mask & (elev > -12000) & (elev < 10000)
    out[valid & (elev < 0)] = 1
    out[valid & (elev >= 0) & (elev < 200)] = 2
    out[valid & (elev >= 200) & (elev < 500)] = 3
    out[valid & (elev >= 500) & (elev < 1000)] = 4
    out[valid & (elev >= 1000) & (elev < 2000)] = 5
    out[valid & (elev >= 2000) & (elev < 3500)] = 6
    out[valid & (elev >= 3500) & (elev < 5000)] = 7
    out[valid & (elev >= 5000)] = 8
    return out


def fetch_gibs_tile(cache, z, r, c):
    tdir = cache / 'gibs'
    tdir.mkdir(exist_ok=True, parents=True)
    path = tdir / f'bm_{z}_{r}_{c}.png'
    url = GIBS_TILE.format(z=z, r=r, c=c)
    return fetch_tile(path, url, 512)


def fetch_nightlights_grids(cache):
    # z=4: 10 rows x 20 cols, each 512x512 = 18° x 18°
    tasks4 = [(4, r, c) for r in range(10) for c in range(20)]
    print(f'Fetching {len(tasks4)} NASA Black Marble z=4 global tiles...')
    fetch_tiles(cache, tasks4, fetch_gibs_tile)
    mosaic4 = np.zeros((10 * 512, 20 * 512), dtype=np.uint8)
    for z, r, c in tasks4:
        im = Image.open(cache / 'gibs' / f'bm_{z}_{r}_{c}.png').convert('RGB')
        arr = np.asarray(im, dtype=np.float32)
        lum = np.clip(0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2], 0, 255).astype(np.uint8)
        mosaic4[r * 512:(r + 1) * 512, c * 512:(c + 1) * 512] = lum
    g_lum = np.asarray(Image.fromarray(mosaic4, mode='L').resize((7200, 3600), Image.Resampling.BILINEAR), dtype=np.uint8)

    # z=5: 20 rows x 40 cols, each 512x512 = 9° x 9°
    # East Asia patch: lng 97..137 -> x from -180 is 277..317 -> cols 30..35 (270..324 -> 90..144)
    # lat 18..58 -> y from 90N is 32..72 -> rows 3..7 (27..72 -> 63N..18N)
    tasks5 = [(5, r, c) for r in range(3, 8) for c in range(30, 36)]
    print(f'Fetching {len(tasks5)} NASA Black Marble z=5 East Asia tiles...')
    fetch_tiles(cache, tasks5, fetch_gibs_tile)
    mosaic5 = np.zeros((5 * 512, 6 * 512), dtype=np.uint8)
    for z, r, c in tasks5:
        im = Image.open(cache / 'gibs' / f'bm_{z}_{r}_{c}.png').convert('RGB')
        arr = np.asarray(im, dtype=np.float32)
        lum = np.clip(0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2], 0, 255).astype(np.uint8)
        mosaic5[(r - 3) * 512:(r - 2) * 512, (c - 30) * 512:(c - 29) * 512] = lum
    # Crop exact 97..137E, 18..58N inside [90..144E, 18..63N] (54° x 45°)
    px_per_deg = 512.0 / 9.0
    x0 = int(round((97.0 - 90.0) * px_per_deg))
    x1 = int(round((137.0 - 90.0) * px_per_deg))
    y0 = int(round((63.0 - 58.0) * px_per_deg))
    y1 = int(round((63.0 - 18.0) * px_per_deg))
    crop5 = mosaic5[y0:y1, x0:x1]
    e_lum = np.asarray(Image.fromarray(crop5, mode='L').resize((4000, 4000), Image.Resampling.BILINEAR), dtype=np.uint8)
    print(f'Nightlights loaded: global {g_lum.shape}, east {e_lum.shape}')
    return g_lum, e_lum


def classify_nightlight(lum, land_mask):
    out = np.zeros(lum.shape, dtype=np.uint8)
    out[land_mask & (lum < 6)] = 1
    out[land_mask & (lum >= 6) & (lum < 18)] = 2
    out[land_mask & (lum >= 18) & (lum < 42)] = 3
    out[land_mask & (lum >= 42) & (lum < 85)] = 4
    out[land_mask & (lum >= 85) & (lum < 145)] = 5
    out[land_mask & (lum >= 145) & (lum < 205)] = 6
    out[land_mask & (lum >= 205)] = 7
    return out


def build_biomes_grid(cache):
    print('Fetching RESOLVE Ecoregions 2017...', flush=True)
    zpath = fetch(cache / 'Ecoregions2017.zip', ECOREGIONS_URL)
    print(f'Rasterizing RESOLVE Ecoregions 2017 biomes ({zpath.stat().st_size / 1024**2:.1f} MiB)...', flush=True)
    shapes_list = []
    with zipfile.ZipFile(zpath) as z:
        names = z.namelist()
        reader = shapefile.Reader(encoding='latin1', encodingErrors='replace', **{
            ext: io.BytesIO(z.read(next(s for s in names if s.endswith('.' + ext))))
            for ext in ('shp', 'dbf', 'shx')
        })
        for row in reader.iterShapeRecords():
            bnum = int(row.record['BIOME_NUM'] or 0)
            if 1 <= bnum <= 14:
                shapes_list.append((row.shape.__geo_interface__, bnum))
    grid = rasterize(
        shapes_list,
        out_shape=(3600, 7200),
        fill=0,
        dtype='uint8',
        transform=from_origin(-180, 90, 0.05, 0.05),
        all_touched=False,
    )
    print(f'Biomes rasterized: {grid.shape}, classes={sorted(set(np.unique(grid).tolist()))}')
    return grid


def build_physical_pack(cache, output_dir=OUT, terrain=None):
    g_land, e_land = land_masks(cache, output_dir, terrain)
    g_elev_raw, e_elev_raw = fetch_elevation_grids(cache)
    g_elev = classify_elevation(g_elev_raw, g_land)
    e_elev = classify_elevation(e_elev_raw, e_land)
    g_lum, e_lum = fetch_nightlights_grids(cache)
    g_nl = classify_nightlight(g_lum, g_land)
    e_nl = classify_nightlight(e_lum, e_land)
    g_packed = g_elev | (g_nl << 4)
    e_packed = e_elev | (e_nl << 4)
    g_packed[640:1440, 5540:6340] = 0
    g_biome = build_biomes_grid(cache)
    meta = [[3600, 7200], [4000, 4000], [3600, 7200]]
    emit('physical', meta, g_packed.tobytes() + e_packed.tobytes() + g_biome.tobytes(), output_dir)


def iter_polygons(g):
    if g.is_empty:
        return
    if g.geom_type == 'Polygon':
        yield g
    elif hasattr(g, 'geoms'):
        for m in g.geoms:
            yield from iter_polygons(m)


def build_basins_pack(cache, output_dir=OUT):
    data = bytearray()

    def number(value):
        while value >= 128:
            data.append(128 | (value & 127))
            value >>= 7
        data.append(value)

    def write_part(rings):
        number(len(rings))
        for pts in rings:
            number(len(pts))
            px = py = 0
            for x, y in pts:
                for delta in (x - px, y - py):
                    number((delta << 1) ^ (delta >> 31))
                px, py = x, y

    anchors = [(Point(lng, lat), nm) for lat, lng, nm in BASIN_ANCHORS]
    rows = []
    seen_ids = set()

    size = 0
    for i, reg in enumerate(HYBAS_REGIONS, 1):
        print(f'[{i}/{len(HYBAS_REGIONS)}] HydroBASINS region: {reg}', flush=True)
        zpath = fetch(cache / f'hybas_{reg}_lev03_v1c.zip', HYBAS_URL.format(reg=reg))
        size += zpath.stat().st_size
        with zipfile.ZipFile(zpath) as z:
            names = z.namelist()
            reader = shapefile.Reader(encoding='latin1', encodingErrors='replace', **{
                ext: io.BytesIO(z.read(next(s for s in names if s.endswith('.' + ext))))
                for ext in ('shp', 'dbf', 'shx')
            })
            for row in reader.iterShapeRecords():
                rec = row.record.as_dict()
                hybas_id = str(rec.get('HYBAS_ID', ''))
                if hybas_id in seen_ids:
                    continue
                seen_ids.add(hybas_id)
                endor = int(rec.get('ENDO') or 0) > 0
                g = shape(row.shape.__geo_interface__)
                if not g.is_valid:
                    g = make_valid(g)
                pg = prep(g)
                name = ''
                for pt, nm in anchors:
                    if pg.contains(pt):
                        name = nm
                        break
                if not name:
                    endo_nm, coast_nm = REGION_FALLBACK[reg]
                    name = endo_nm if endor else coast_nm
                count = 0
                for p in iter_polygons(g.simplify(0.035, preserve_topology=True)):
                    if p.area < 0.05:
                        continue
                    rings = []
                    for ring in [p.exterior, *p.interiors]:
                        pts = [(round(x * 10000), round(y * 10000)) for x, y, *_ in ring.coords[:-1]]
                        if len(set(pts)) >= 3:
                            rings.append(pts)
                    if not rings:
                        continue
                    count += 1
                    write_part(rings)
                if count:
                    rows.append([hybas_id, name, count])

    if not rows:
        raise ValueError('No HydroBASINS polygons found')
    print(f'Total HydroBASINS polygons encoded: {len(rows)} ({size / 1024**2:.1f} MiB including cache)')
    emit('basins', {'basin': rows}, bytes(data), output_dir)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('cache', type=Path)
    ap.add_argument('--layer', choices=['physical', 'basins', 'all'], default='all',
                    help='the legacy all build includes missing HydroBASINS data')
    ap.add_argument('--output-dir', type=Path, default=OUT, help='Directory for the generated JS files')
    ap.add_argument('--terrain', type=Path, help='Use an existing terrain.js for the land mask')
    args = ap.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    if args.layer in ('physical', 'all'):
        build_physical_pack(args.cache, args.output_dir, args.terrain)
    if args.layer == 'basins' or (args.layer == 'all' and not (args.output_dir / 'basins.js').exists()):
        build_basins_pack(args.cache, args.output_dir)
