#!/usr/bin/env python3
"""将自行取得且有权使用的省、市、区县 GeoJSON 离线转换到指定暂存目录。"""

import argparse
import json
import re
from pathlib import Path

if __package__:
    from . import build_boundaries as geo
else:
    import build_boundaries as geo


PROVINCES = {
    '11': '北京市', '12': '天津市', '13': '河北省', '14': '山西省', '15': '内蒙古自治区',
    '21': '辽宁省', '22': '吉林省', '23': '黑龙江省', '31': '上海市', '32': '江苏省',
    '33': '浙江省', '34': '安徽省', '35': '福建省', '36': '江西省', '37': '山东省',
    '41': '河南省', '42': '湖北省', '43': '湖南省', '44': '广东省', '45': '广西壮族自治区',
    '46': '海南省', '50': '重庆市', '51': '四川省', '52': '贵州省', '53': '云南省',
    '54': '西藏自治区', '61': '陕西省', '62': '甘肃省', '63': '青海省',
    '64': '宁夏回族自治区', '65': '新疆维吾尔自治区', '71': '台湾省',
    '81': '香港特别行政区', '82': '澳门特别行政区',
}


def region_name(value):
    if not isinstance(value, str) or not value.strip() or re.search(r'''[<>"'&\x00-\x1f\u2028\u2029]''', value):
        raise ValueError('地名须为非空纯文本，请检查 properties.name 和省名')
    return value.strip()


def is_decoration(props):
    # Some collections contain an unnamed decorative line next to the region polygons.
    return not props.get('name') and bool(re.fullmatch(r'[0-9]{6}_JD', str(props.get('adcode'))))


def check_position(point):
    if (not isinstance(point, list) or len(point) < 2 or
            any(type(x) not in (int, float) for x in point[:2]) or
            not -180 <= point[0] <= 180 or not -90 <= point[1] <= 90):
        raise ValueError('坐标须为 [经度, 纬度]，请先将投影坐标转换为经纬度')


def _position(point, crs):
    check_position(point)
    if crs == 'gcj02':
        return [round(x, 7) for x in geo.gcj02_to_wgs84(*point[:2])]
    return point[:2]


def polygons_of(geometry):
    if not isinstance(geometry, dict) or geometry.get('type') not in ('Polygon', 'MultiPolygon'):
        raise ValueError('geometry 须为 Polygon 或 MultiPolygon')
    polygons = geometry.get('coordinates')
    if geometry['type'] == 'Polygon':
        polygons = [polygons]
    if not isinstance(polygons, list) or not polygons:
        raise ValueError('缺少多边形坐标')
    for polygon in polygons:
        if not isinstance(polygon, list) or not polygon:
            raise ValueError('缺少外环')
        for ring in polygon:
            if not isinstance(ring, list) or len(ring) < 3:
                raise ValueError('无效的多边形环')
    return polygons


def _geometry(geometry, crs):
    # Reuse the parsed lists to avoid retaining two copies of large county layers.
    polygons = polygons_of(geometry)
    for polygon in polygons:
        for ring in polygon:
            if len(ring) < 4 or ring[0] != ring[-1]:
                raise ValueError('多边形环须首尾闭合且至少有四个坐标')
            for i, point in enumerate(ring):
                ring[i] = _position(point, crs)
            if geo.ring_area(ring) == 0:
                raise ValueError('多边形环面积为零')
    return polygons


def _county_parent(code, props, cities):
    parent = props.get('parentCode') or props.get('parent')
    if isinstance(parent, dict):
        parent = parent.get('adcode') or parent.get('code')
    province = code[:2] + '0000'
    parent = str(parent).strip() if parent else code[:4] + '00'
    # Province-administered counties can be their own city-level statistical unit.
    if code in cities and not code.endswith('00') and parent in (province, code[:4] + '00'):
        parent = code
    if province in geo.MUNICIPALITIES and province in cities and parent[:2] == code[:2]:
        parent = province
    if parent not in cities or parent[:2] != code[:2]:
        raise ValueError(f'区县 {code} 缺少匹配的市级边界（父级 {parent}），请检查 parentCode')
    return parent


def _row(feature, level, crs, provinces, cities):
    if not isinstance(feature, dict) or feature.get('type') != 'Feature' or not isinstance(feature.get('properties'), dict):
        raise ValueError('须为带 properties 的 Feature')
    props = feature['properties']
    if is_decoration(props):
        return None
    code = str(props.get('adcode') or props.get('code') or '').strip()
    if level == 'province' and len(code) == 2:
        code += '0000'
    prefix = code[:2]
    if not re.fullmatch(r'[0-9]{6}', code) or prefix not in PROVINCES:
        raise ValueError('properties.adcode 或 code 须为六位行政区划代码（省级也可用前两位）')
    name = region_name(props.get('name'))
    polys = _geometry(feature.get('geometry'), crs)
    center = (props.get('centroid') or props.get('center')) if level == 'city' else None
    bbox, ct = geo.compute_bbox_and_center(polys, _position(center, crs) if center else None)
    row = dict(a=code, n=name, b=bbox, g=polys)
    if level == 'province':
        if not code.endswith('0000'):
            raise ValueError(f'{code} 不是省级代码')
        row.update(a=prefix, p=name)
    elif level == 'city':
        if code.endswith('0000') and code not in geo.MUNICIPALITIES and code not in geo.SPECIAL_REGIONS:
            raise ValueError(f'{code} 为省级代码，请使用市级边界')
        if provinces and prefix not in provinces:
            raise ValueError(f'省级文件未覆盖 {code}，请补齐省界或省略 --provinces')
        province = props.get('p') or props.get('province') or props.get('provinceName') or props.get('省名')
        parent = props.get('parent')
        if not province and isinstance(parent, dict) and not code.endswith('0000'):
            if str(parent.get('adcode', prefix)) in (prefix, prefix + '0000'):
                province = parent.get('name')
        province = provinces[prefix]['n'] if provinces else region_name(province or PROVINCES[prefix])
        special = geo.SPECIAL_REGIONS.get(prefix + '0000')
        row.update(p=province, c=special[2] if special else '中国', ct=ct)
    else:
        row['parent'] = _county_parent(code, props, cities)
    return row


def _load(source, level, crs, provinces=None, cities=None):
    if source is None:
        return {}
    path = Path(source).expanduser()
    files = [path]
    if path.is_dir():
        files = sorted(f for f in path.iterdir() if f.is_file() and f.suffix.lower() in ('.json', '.geojson'))
    if not files:
        raise ValueError(f'{path}：未找到 .json 或 .geojson 文件')
    rows = {}
    for file in files:
        if not file.is_file() or file.suffix.lower() not in ('.json', '.geojson'):
            raise ValueError(f'{file}：须是本地 .json 或 .geojson 文件')
        try:
            data = json.loads(file.read_text(encoding='utf-8-sig'))
        except ValueError as exc:
            raise ValueError(f'{file}：无法读取 UTF-8 JSON：{exc}') from exc
        if (not isinstance(data, dict) or data.get('type') != 'FeatureCollection' or
                not isinstance(data.get('features'), list) or not data['features']):
            raise ValueError(f'{file}：须为非空 GeoJSON FeatureCollection')
        for index, feature in enumerate(data['features'], 1):
            try:
                row = _row(feature, level, crs, provinces, cities)
                if row is None:
                    continue
                code = row['a']
                if code in rows:
                    raise ValueError(f'区划代码 {code} 重复，请将同一地区的多个面合成 MultiPolygon')
                rows[code] = row
            except ValueError as exc:
                raise ValueError(f'{file} 第 {index} 个要素：{exc}') from exc
    if not rows:
        raise ValueError(f'{path}：没有可导入的行政区划面')
    return rows


def build(*, cities, crs, output, provinces=None, counties=None):
    """Validate all inputs before writing bundles. Return {filename: region_count}."""
    if crs not in ('wgs84', 'gcj02'):
        raise ValueError('请明确选择坐标系 wgs84 或 gcj02')
    if cities is None:
        raise ValueError('请提供市级边界')
    province_rows = _load(provinces, 'province', crs)
    city_rows = _load(cities, 'city', crs, provinces=province_rows)
    county_rows = _load(counties, 'county', crs, cities=city_rows)
    return write_bundles(output, city_rows, province_rows, county_rows,
                         'Local GeoJSON, WGS-84. Generated by import_local_regions.py')


def write_bundles(output, city_rows, province_rows, county_rows, source):
    layers = {
        'cn-cities-poly.js': ('FP_CN_CITIES_POLY', city_rows),
        'cn-provinces.js': ('FP_CN_PROVINCES', province_rows),
        'cn-counties.js': ('FP_CN_COUNTIES', county_rows),
    }
    dest = Path(output).expanduser()
    dest.mkdir(parents=True, exist_ok=True)
    for filename, (_, rows) in layers.items():
        if rows and ((dest / filename).exists() or (dest / filename).is_symlink()):
            raise FileExistsError(f'暂存文件已存在：{dest / filename}，请换用空目录')
    created = []
    try:
        for filename, (variable, rows) in layers.items():
            if not rows:
                continue
            with (dest / filename).open('x', encoding='utf-8') as target:
                created.append(dest / filename)
                target.write(f'// {source}\nwindow.{variable} = ')
                json.dump([rows[k] for k in sorted(rows)], target, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
                target.write(';\n')
    except BaseException:
        for file in created:
            file.unlink(missing_ok=True)
        raise
    return {name: len(rows) for name, (_, rows) in layers.items() if rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cities', required=True, help='市级 GeoJSON 文件或目录（properties: adcode、name）')
    parser.add_argument('--provinces', help='省级 GeoJSON 文件或目录；不传时前端按市级面分组展示省份')
    parser.add_argument('--counties', help='区县 GeoJSON 文件或目录；非标准父级请提供 parent.adcode 或 parentCode')
    parser.add_argument('--crs', required=True, choices=('wgs84', 'gcj02'), help='所有输入文件的坐标系，坐标顺序为经度、纬度')
    parser.add_argument('--output', required=True, help='暂存目录，不覆盖已有图层')
    try:
        counts = build(**vars(parser.parse_args()))
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    for filename, count in counts.items():
        print(f'{filename}: {count} 个地区')
    print('仅统计已提供边界覆盖的地区；局部数据会影响点亮比例。')


if __name__ == '__main__':
    main()
