"""Build optional DataV GeoAtlas layers after opt-in in the installer. No standalone CLI."""

import re
from pathlib import Path

if __package__:
    from . import build_boundaries as geo, build_counties, import_local_regions as local
else:
    import build_boundaries as geo
    import build_counties
    import import_local_regions as local


def _validate(data, parent, level):
    if (not isinstance(data, dict) or data.get('type') != 'FeatureCollection' or
            not isinstance(data.get('features'), list) or not data['features']):
        raise ValueError('缺少 GeoJSON FeatureCollection 或 features 为空')
    features = []
    codes = set()
    for feature in data['features']:
        if not isinstance(feature, dict) or not isinstance(feature.get('properties'), dict):
            raise ValueError('要素缺少 properties')
        props = feature['properties']
        code = str(props.get('adcode', ''))
        if local.is_decoration(props):
            continue
        if not re.fullmatch(r'[0-9]{6}', code) or code in codes:
            raise ValueError(f'区划代码缺失、重复或格式无效：{code}')
        props['name'] = local.region_name(props.get('name'))
        if level != 'province' and code[:2] != parent[:2]:
            raise ValueError(f'{code} 与上级区域 {parent} 不匹配')
        if level == 'city':
            if parent in geo.MUNICIPALITIES or parent in geo.SPECIAL_REGIONS:
                if code != parent:
                    raise ValueError(f'预期 {parent} 的完整边界，实际为 {code}')
            elif code.endswith('0000'):
                raise ValueError(f'{parent} 未提供市级边界')
        if level == 'county' and (props.get('level') != 'district' or
                                  (parent not in geo.MUNICIPALITIES and code[:4] != parent[:4])):
            raise ValueError(f'{code} 不是 {parent} 下的区县')
        for poly in local.polygons_of(feature.get('geometry')):
            for ring in poly:
                for point in ring:
                    local.check_position(point)
        center = props.get('centroid') or props.get('center')
        if center:
            local.check_position(center)
        codes.add(code)
        features.append(feature)
    if not codes:
        raise ValueError('缺少行政区划面')
    if level == 'province' and codes != {prefix + '0000' for prefix in local.PROVINCES}:
        raise ValueError('省级区划代码不完整或已变更，请检查数据版本')
    data['features'] = features


def _fetcher(cache, level, expected):
    def fetch(url, cache_name, throttle=0.15):
        match = re.fullmatch(r'datav_([0-9]{6})(?:_full)?\.json', cache_name)
        if not match or url != geo.DATAV_BASE + '/' + cache_name[len('datav_'):]:
            raise ValueError('不是有效的 GeoAtlas 行政区文件')
        code = match.group(1)
        try:
            fc = geo.fetch_json(url, cache_name, throttle, cache_dir=cache,
                                validate=lambda data: _validate(data, code, level))
        except (OSError, ValueError, RuntimeError) as exc:
            raise RuntimeError(f'无法获取或校验 {cache_name}：{exc}') from exc
        for feature in fc['features']:
            key = str(feature['properties']['adcode'])
            if key in expected:
                raise ValueError(f'{cache_name} 出现重复的行政区划代码：{key}')
            expected.add(key)
        if level == 'city':
            print(f'市级边界：已读取 {local.PROVINCES[code[:2]]}，累计 {len(expected)} 个地区', flush=True)
        return fc
    return fetch


def _provinces(national):
    rows = {}
    for feature in national['features']:
        props = feature['properties']
        prefix = str(props['adcode'])[:2]
        polygons = geo.normalize_geometry(feature['geometry'], tol=.003, decimals=4, min_area=0, convert_gcj=True)
        if not polygons:
            raise ValueError(f'{prefix} 没有可用的省级边界')
        rows[prefix] = dict(a=prefix, n=props['name'], p=props['name'],
                            b=geo.compute_bbox_and_center(polygons)[0], g=polygons)
    return rows


def _counties(cache, cities):
    expected = set()
    fetch = _fetcher(cache, 'county', expected)
    rows = {}
    parents = [city for code, city in cities.items() if code not in build_counties.SKIP]
    for index, city in enumerate(parents, 1):
        code = city['a']
        children = build_counties.load(city, fetch=fetch)
        if not children:
            raise ValueError(f'{code} 区县数据为空，请检查缓存或数据版本')
        if not code.endswith('00'):
            expected.add(code)  # Directly administered county: no separate download.
        for row in children:
            if row['a'] in rows:
                raise ValueError(f'重复的区县代码：{row["a"]}')
            row['parent'] = code
            rows[row['a']] = row
        if index % 10 == 0 or index == len(parents):
            print(f'区县边界：已处理 {index}/{len(parents)} 个上级地区，累计 {len(rows)} 个区县', flush=True)
    if rows.keys() != expected or len(rows) < 2600:
        raise ValueError(f'区县边界不完整：仅生成 {len(rows)} 个区县')
    return rows


def build(*, cache: Path, output: Path, districts: bool = False):
    """Download to a resumable cache and stage validated JS bundles, never touching app data."""
    cache, output = Path(cache), Path(output)
    if output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise FileExistsError(f'请使用空暂存目录：{output}')
    if cache.resolve() == output.resolve() or output.resolve() in cache.resolve().parents:
        raise ValueError('缓存目录请放在暂存目录以外')
    print('正在读取 DataV 省级边界…', flush=True)
    national = _fetcher(cache, 'province', set())(
        f'{geo.DATAV_BASE}/100000_full.json', 'datav_100000_full.json')
    provinces = _provinces(national)
    expected = set()
    records = geo.build_china_cities(national=national, fetch=_fetcher(cache, 'city', expected))
    cities = {row['a']: row for row in records}
    if (len(cities) < 350 or len(cities) != len(records) or cities.keys() != expected or
            {code[:2] for code in cities} != provinces.keys()):
        raise ValueError(f'市级边界不完整：仅生成 {len(cities)} 个地区')
    counties = _counties(cache, cities) if districts else {}
    return local.write_bundles(output, cities, provinces, counties,
                               'Alibaba DataV GeoAtlas, converted to WGS-84 by download_regions.py')
