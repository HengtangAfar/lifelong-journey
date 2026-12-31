#!/usr/bin/env python3
"""Convert local Tianditu GeoJSON; preserve the original bundle and coordinates."""
import hashlib
import json
import math
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data'
INPUTS = {kind: DATA / ('中国_' + kind + '.geojson') for kind in ['省', '市', '县']}
# Source forest-management areas are not administrative cities/counties.
AUXILIARY = {'629700', '629800', '629900'}


def read(path):
    if not path.is_file():
        raise ValueError(f'{path.name}：缺少本地输入文件。发布版未附天地图原始数据。')
    data = json.loads(path.read_text(encoding='utf-8-sig'))
    crs = data.get('crs', {}).get('properties', {}).get('name', '')
    if data.get('type') != 'FeatureCollection' or crs != 'urn:ogc:def:crs:EPSG::4490':
        raise ValueError(f'{path.name}: expected CGCS2000 / EPSG:4490 GeoJSON')
    polygons, lines = {}, []
    for feature in data['features']:
        props, geometry = feature['properties'], feature['geometry']
        if geometry['type'] == 'MultiLineString':
            lines.extend(geometry['coordinates'])
            continue
        code = props.get('gb', '')
        if geometry['type'] != 'MultiPolygon' or len(code) != 9 or not code.startswith('156') or not code.isdigit():
            raise ValueError(f'{path.name}: unsupported feature {props}')
        code = code[3:]
        if code in polygons:
            raise ValueError(f'{path.name}: duplicate {code}')
        for polygon in geometry['coordinates']:
            for ring in polygon:
                if len(ring) < 4 or ring[0] != ring[-1]:
                    raise ValueError(f'{code}: unclosed or empty ring')
                if any(len(p) != 2 or not all(math.isfinite(v) for v in p) or not (-180 <= p[0] <= 180 and -90 <= p[1] <= 90) for p in ring):
                    raise ValueError(f'{code}: invalid coordinates')
        polygons[code] = {'name': props['name'], 'g': geometry['coordinates']}
    return polygons, lines


def area(ring):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:])) / 2


def shape(code, item):
    geometry = item['g']
    points = [p for polygon in geometry for ring in polygon for p in ring]
    box = [min(p[0] for p in points), min(p[1] for p in points), max(p[0] for p in points), max(p[1] for p in points)]
    ring = max((p[0] for p in geometry), key=lambda r: abs(area(r)))
    scale = area(ring) * 6
    if abs(scale) < 1e-12:
        raise ValueError(f'{code}: degenerate main polygon')
    x = sum((a[0] + b[0]) * (a[0] * b[1] - b[0] * a[1]) for a, b in zip(ring, ring[1:])) / scale
    y = sum((a[1] + b[1]) * (a[0] * b[1] - b[0] * a[1]) for a, b in zip(ring, ring[1:])) / scale
    return {'a': code, 'n': item['name'], 'b': box, 'ct': [round(y, 6), round(x, 6)], 'g': geometry}


def boundary_lines(provinces, shared):
    """Separate shared provincial edges from the authoritative exterior outline."""
    edges = defaultdict(set)
    for code, province in provinces.items():
        for polygon in province['g']:
            for ring in polygon:
                for a, b in zip(ring, ring[1:]):
                    if a != b:
                        edges[tuple(sorted((tuple(a), tuple(b))))].add(code)
    remaining = {edge for edge, owners in edges.items() if (len(owners) > 1) == shared}
    neighbors = defaultdict(set)
    for a, b in remaining:
        neighbors[a].add(b)
        neighbors[b].add(a)
    lines = []
    while remaining:
        edge = min(remaining)
        remaining.remove(edge)
        chain = list(edge)
        for reverse in [False, True]:
            if reverse:
                chain.reverse()
            while True:
                tail = chain[-1]
                candidates = [p for p in neighbors[tail] if tuple(sorted((tail, p))) in remaining]
                if not candidates:
                    break
                next_point = min(candidates)
                remaining.remove(tuple(sorted((tail, next_point))))
                chain.append(next_point)
        lines.append([v for p in chain for v in p])
    return lines


def build():
    source = {kind: read(path) for kind, path in INPUTS.items()}
    provinces = source['省'][0]
    cities = {k: v for k, v in source['市'][0].items() if k not in AUXILIARY}
    counties, excluded = {}, []
    for code, county in source['县'][0].items():
        if code in AUXILIARY or code in cities and code.endswith('00'):
            excluded.append({'code': code, 'name': county['name'], 'reason': 'reference area' if code in AUXILIARY else 'repeated city/province outline, not a county'})
            continue
        parent = code[:4] + '00'
        if parent not in cities:
            parent = code if code in cities else code[:2] + '0000'
        if parent not in cities:
            raise ValueError(f'{code}: no city-level parent')
        counties[code] = {**shape(code, county), 'parent': parent}
    province_rows = [{**shape(k[:2], v), 'p': v['name']} for k, v in sorted(provinces.items())]
    city_rows = []
    for code, item in sorted(cities.items()):
        province = provinces.get(code[:2] + '0000')
        if not province:
            raise ValueError(f'{code}: no province')
        row = {**shape(code, item), 'p': province['name'], 'c': {'71': '中国台湾', '81': '中国香港', '82': '中国澳门'}.get(code[:2], '中国')}
        # Retain existing city keys used by saved home preferences and journals.
        if code in {'810000', '820000'}:
            row['officialName'] = row['n']
            row['n'] = {'810000': '香港', '820000': '澳门'}[code]
        city_rows.append(row)
    if len(province_rows) != 34 or len(city_rows) < 350 or len(counties) < 2800:
        raise ValueError('Incomplete province/city/county inputs')
    meta = {'source': '天地图', 'edition': '2026-10', 'crs': 'EPSG:4490', 'usage': '地图可视化',
            'counts': {'provinces': len(province_rows), 'cities': len(city_rows), 'counties': len(counties)},
            'inputs': {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in INPUTS.values()},
            'auxiliary': [{'code': k, 'name': source['市'][0][k]['name']} for k in sorted(AUXILIARY) if k in source['市'][0]],
            'countyExclusions': excluded}
    bundle = {'meta': meta, 'provinces': province_rows, 'cities': city_rows,
              'provinceLines': boundary_lines(provinces, True),
              'outlineLines': boundary_lines(provinces, False), 'referenceLines': source['省'][1]}
    header = '// User-provided Tianditu visualization data; CGCS2000 lon/lat, no GCJ-02 offset.' + chr(10)
    for name, key, value in [('cn-tianditu.js', 'FP_TDT_CHINA', bundle),
                              ('cn-tianditu-counties.js', 'FP_TDT_CHINA_COUNTIES', [counties[k] for k in sorted(counties)])]:
        (DATA / name).write_text(header + 'window.' + key + ' = ' + json.dumps(value, ensure_ascii=False, separators=(',', ':')) + ';\n', encoding='utf-8')
    return meta


if __name__ == '__main__':
    try:
        print(json.dumps(build(), ensure_ascii=False, indent=2))
    except (OSError, ValueError) as error:
        raise SystemExit(str(error)) from None
