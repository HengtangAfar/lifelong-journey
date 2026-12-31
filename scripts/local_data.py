#!/usr/bin/env python3
"""为浮生图志生成独立的本机运行版；不改源码或发布占位文件。"""
import argparse
import csv
from http.client import HTTPException
import importlib.util
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request

if __name__ == '__main__':
    sys.dont_write_bytecode = True

import build_transport_places
import import_local_regions
import prepare_release as release

ROOT = release.ROOT
AIRPORT_URL = 'https://davidmegginson.github.io/ourairports-data/airports.csv'
DATAV_TERMS = 'https://help.aliyun.com/zh/datav/datav-7-0/user-guide/datav-geoatlas-widgets/'
HYDRO_TERMS = 'https://www.hydrosheds.org/products/hydrobasins'
STATE = 'LOCAL_INSTALL.json'
FORMAT = 'lifelong-journey-local-v1'
CITY = 'data/cn-cities-poly.js'
REGIONS = (CITY, 'data/cn-provinces.js', 'data/cn-counties.js')
RAIL = 'data/rail-places.js'
AIR = 'data/airport-places.js'
LAYERS = {
    'water': ('boundaries', '海陆、河流与湖海 · Natural Earth（不含 FIR）'),
    'terrain': ('terrain', '地表、人口、气候与道路 · ESA / WorldPop / Beck / Natural Earth'),
    'physical': ('physical', '高程、夜光与群系 · Terrain Tiles / NASA / RESOLVE / ESA（数百张瓦片）'),
    'basins': ('basins', '流域 · HydroBASINS（专用协议）'),
}
PACKS = {key: f'data/environment/{name}.js' for key, (name, _) in LAYERS.items()}
KNOWN = {*REGIONS, RAIL, AIR, *PACKS.values()}


def menu():
    print('浮生图志 · 本地数据安装')
    print('将为您安装：机场名称（OurAirports）+ 国内省、市、区县边界（DataV / 高德，数百次请求）')
    print(f'DataV 地图数据来自高德，限本人学习交流，勿转发生成文件：\n{DATAV_TERMS}')
    print('（如需安装额外环境图层、查看状态或启动本机版，请使用命令行参数，详见 docs/LOCAL_DATA.md）')
    ans = input('确认已阅读说明、仅用于本人学习交流并开始安装？[Y/n] ').strip().lower()
    if ans not in ('', 'y', 'yes'):
        return []
    return ['--airports', '--districts', '--accept-datav']


def parse(argv):
    p = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    p.add_argument('--status', action='store_true', help='查看本机版及校验结果')
    p.add_argument('--serve', action='store_true', help='在本机 127.0.0.1:8000 打开已安装版本')
    p.add_argument('--sync', action='store_true', help='更新运行版源码，保留已安装图层')
    p.add_argument('--plan', action='store_true', help='只列计划，不创建文件或联网')
    p.add_argument('--datav', action='store_true', help='DataV 省和市')
    p.add_argument('--districts', action='store_true', help='DataV 省、市及区县（含 --datav）')
    p.add_argument('--accept-datav', action='store_true', help='确认符合 DataV 使用说明，仅限本人学习交流')
    p.add_argument('--accept-hydrosheds', action='store_true', help='接受 HydroSHEDS 数据使用协议')
    for key, (_, label) in LAYERS.items():
        p.add_argument('--' + key, action='store_true', help=label)
    p.add_argument('--airports', action='store_true', help='下载 OurAirports 机场名称')
    p.add_argument('--airport-file', type=Path, help='改用本地 airports.csv')
    p.add_argument('--stations', type=Path, help='本地 station_name.js，只读取文本')
    for key, level in [('cities', '市'), ('provinces', '省'), ('counties', '区县')]:
        p.add_argument('--' + key, type=Path, help=level + '级 GeoJSON 文件或目录')
    p.add_argument('--crs', choices=['wgs84', 'gcj02'], help='本地 GeoJSON 坐标系')
    a = p.parse_args(argv)
    a.datav |= a.districts
    a.layers = [key for key in LAYERS if getattr(a, key)]
    a.install = bool(a.sync or a.datav or a.cities or a.layers or a.airports or a.airport_file or a.stations)
    if a.status and (a.install or a.serve or a.plan):
        p.error('--status 请单独使用')
    if a.airports and a.airport_file:
        p.error('请选择在线或本地机场表之一')
    if a.datav and a.cities:
        p.error('请选择在线或本地行政区之一')
    if ((a.provinces or a.counties or a.crs) and not a.cities) or (a.cities and not a.crs):
        p.error('本地行政区需同时指定 --cities 和 --crs wgs84|gcj02')
    if not a.plan:
        if a.datav and not a.accept_datav:
            p.error(f'仅供学习交流，阅读并符合说明后加 --accept-datav：{DATAV_TERMS}')
        if a.basins and not a.accept_hydrosheds:
            p.error(f'阅读并接受许可后加 --accept-hydrosheds：{HYDRO_TERMS}')
    return a


def airports(path, full=False):
    table = {}
    rank = {'large_airport': 3, 'medium_airport': 2, 'small_airport': 1}
    with path.open(encoding='utf-8-sig', newline='') as stream:
        reader = csv.DictReader(stream, strict=True)
        if not {'iata_code', 'name', 'type'}.issubset(reader.fieldnames or []):
            raise ValueError('机场 CSV 缺少 iata_code、name 或 type 列')
        for row in reader:
            code = (row['iata_code'] or '').strip().upper()
            name = (row['name'] or '').strip()
            if (not re.fullmatch('[A-Z]{3}', code) or not row['type'] or row['type'] == 'closed'
                    or not name or re.search(r'[<>\x00-\x1f]', name)):
                continue
            score = (row.get('scheduled_service') == 'yes', rank.get(row['type'], 0), name)
            if code not in table or score > table[code]:
                table[code] = score
    if not table or (full and len(table) < 5000):
        raise ValueError('机场表为空或下载不完整，请检查来源')
    return {code: table[code][-1] for code in sorted(table)}


def download_airports(cache):
    path = cache / 'airports.csv'
    if path.exists():
        try:
            return airports(path, full=True)
        except (csv.Error, ValueError):
            print('缓存表无效，将重新下载。')
    part = path.with_suffix('.part')
    print('正在下载 OurAirports 机场表…', flush=True)
    with urllib.request.urlopen(AIRPORT_URL, timeout=60) as response, part.open('wb') as target:
        total = int(response.headers.get('Content-Length', 0))
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk:
                break
            target.write(chunk)
            if target.tell() > 100 * 1024**2:
                raise ValueError('机场响应超过 100 MiB，已停止')
            print(f'已下载 {target.tell()/1024**2:.1f} MiB', flush=True)
        if total and target.tell() != total:
            raise ValueError('机场表下载中断，请重试')
    rows = airports(part, full=True)
    part.replace(path)
    return rows


def write_js(path, key, data):
    payload = json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    path.write_text(f'window.{key} = {payload};\n', encoding='utf-8')


def inventory(app):
    files = {}
    for item in app.rglob('*'):
        if item.is_symlink():
            raise ValueError(f'本机版中发现符号链接：{item}')
        if item.is_file() and item != app / STATE and item.name != '.DS_Store':
            files[item.relative_to(app).as_posix()] = release.digest(item)
    return files


def previous(app):
    if app.parent.is_symlink() or app.is_symlink() or (app / STATE).is_symlink():
        raise ValueError('本机目录不能使用符号链接')
    if not app.exists():
        return {}
    if not (app / STATE).is_file():
        raise ValueError(f'{app} 已存在且不受安装工具管理。请先移走原目录。')
    state = json.loads((app / STATE).read_text(encoding='utf-8'))
    if (state.get('format') != FORMAT or state.get('files') != inventory(app)
            or not set(state['sources']) <= KNOWN.intersection(state['files'])):
        raise ValueError('本机版文件被修改或增减。请先备份并移走 local-only/app 后重新安装。')
    return state['sources']


def check_geo():
    modules = ('numpy', 'rasterio', 'shapefile', 'shapely', 'PIL')
    if not shutil.which('curl'):
        raise ValueError('环境图层还需要 curl，请安装后重试。')
    if any(importlib.util.find_spec(name) is None for name in modules):
        raise ValueError('环境图层需要额外依赖，请在虚拟环境中执行 python -m pip install -r scripts/requirements-geo.txt')


def make_pack(layer, app, cache):
    basic = layer in ('water', 'terrain')
    script = 'build_environment.py' if basic else 'build_extra_environment.py'
    command = [sys.executable, '-B', '-u', str(ROOT / 'scripts' / script), str(cache / 'environment'),
               '--layer', layer, '--output-dir', str(app / 'data/environment')]
    if basic:
        command.append('--fetch')
    subprocess.run(command, check=True)
    with (app / PACKS[layer]).open('rb') as stream:
        if f'EnvironmentData.register("{LAYERS[layer][0]}"'.encode() not in stream.read(512):
            raise ValueError(f'{layer} 生成失败')


def assemble(args, app, old, cache, prior, withheld):
    sources = dict(prior)
    rebuilt = set()
    if args.cities or args.datav:
        import download_regions
        dest = app.parent / 'regions'
        if args.datav:
            counts = download_regions.build(cache=cache / 'datav', output=dest, districts=args.districts)
            origin = 'DataV / 高德 · 仅限学习交流'
        else:
            counts = import_local_regions.build(cities=args.cities, provinces=args.provinces,
                                                counties=args.counties, crs=args.crs, output=dest)
            origin = '自备 GeoJSON · 仅统计本地覆盖地区'
        # Never combine incompatible county geometry or station extents with new cities.
        changed = CITY not in sources or release.digest(dest / Path(CITY).name) != release.digest(old / CITY)
        if changed or args.cities:
            for name in REGIONS:
                sources.pop(name, None)
        if changed and RAIL in sources and not args.stations:
            stations = read_rows(old / RAIL, 'FP_RAIL_PLACES')
            write_js(app / RAIL, 'FP_RAIL_PLACES', [row[:3] for row in stations])
            rebuilt.add(RAIL)
            sources[RAIL] = '自备站名表 · 重新导入可更新同音站范围'
        for name, count in counts.items():
            relative = 'data/' + name
            if relative not in REGIONS:
                raise ValueError('未知行政区图层')
            (dest / name).replace(app / relative)
            rebuilt.add(relative)
            sources[relative] = f'{origin} · {count} 条'
            print(f'{name}：{count} 条')
    for name in sources.keys() - rebuilt:
        shutil.copyfile(old / name, app / name)
    if args.stations:
        rows = build_transport_places.build(args.stations.expanduser().read_text(encoding='utf-8-sig'),
                                            read_rows(app / CITY, 'FP_CN_CITIES_POLY'))
        write_js(app / RAIL, 'FP_RAIL_PLACES', rows)
        sources[RAIL] = f'自备站名表 · {len(rows)} 条'
    if args.airports or args.airport_file:
        table = download_airports(cache) if args.airports else airports(args.airport_file.expanduser())
        write_js(app / AIR, 'FP_AIRPORT_PLACES', table)
        label = 'OurAirports' if args.airports else '自备机场表'
        sources[AIR] = f'{label} · {len(table)} 条'
    for layer in args.layers:
        print('正在处理：' + LAYERS[layer][1], flush=True)
        make_pack(layer, app, cache)
        sources[PACKS[layer]] = LAYERS[layer][1]
    if not set(sources) <= KNOWN.intersection(withheld):
        raise ValueError('源码的数据清单已变化，请重新检查本地安装项目')
    runtime = {'format': 'lifelong-journey-runtime-data-v1', 'chinaBoundarySource': 'original',
               'omitted': sorted(withheld - sources.keys()), 'review': 'docs/DATA_SOURCES.md',
               'installed': {key: release.digest(app / key) for key in sorted(sources)}}
    if PACKS['water'] in sources:
        runtime['missingLayers'] = ['fir']
    write_js(app / release.RUNTIME_METADATA, 'FP_RELEASE_DATA', runtime)
    state = {'format': FORMAT, 'sources': sources, 'files': inventory(app)}
    (app / STATE).write_text(json.dumps(state, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return sources


def read_rows(path, name):
    text = path.read_text(encoding='utf-8')
    return json.loads(text.split(f'window.{name} = ', 1)[1].strip().removesuffix(';'))


def install(args, root=ROOT):
    folder = root / 'local-only'
    old, cache = folder / 'app', folder / 'cache'
    if args.layers:
        check_geo()
    if folder.is_symlink():
        raise ValueError('本机目录不能使用符号链接')
    if cache.is_symlink() or any(item.is_symlink() for item in cache.rglob('*')):
        raise ValueError('缓存中不能包含符号链接')
    cache.mkdir(exist_ok=True, parents=True)
    lock = folder / '.installing'
    try:
        lock.mkdir()
    except FileExistsError:
        raise ValueError('另一个安装可能正在运行。确认已停止后再移走 local-only/.installing。')
    try:
        prior = previous(old)
        with tempfile.TemporaryDirectory(dir=folder) as stage:
            app = Path(stage) / 'app'
            # Build from the same clean, reviewed foundation as a GitHub export.
            with tempfile.TemporaryDirectory() as scratch:
                clean = Path(scratch) / 'release'
                report = release.prepare(clean, root)
                shutil.copytree(clean, app, ignore=shutil.ignore_patterns(
                    'scripts', 'tests', '.gitignore', '.gitattributes', 'RELEASE_*'))
            omitted = {row['path'] for row in report['withheld']}
            result = assemble(args, app, old, cache, prior, omitted)
            backup = folder / '.previous'
            if backup.exists() or backup.is_symlink():
                raise ValueError('请先检查并移走 local-only/.previous 中的旧版本')
            if previous(old) != prior:
                raise ValueError('安装期间本机版发生变化，请重试')
            if old.exists():
                old.rename(backup)
            try:
                app.rename(old)
            except BaseException:
                if backup.exists():
                    backup.rename(old)
                raise
            if backup.exists():
                shutil.rmtree(backup)
            return result
    finally:
        lock.rmdir()


def describe(args):
    if args.datav:
        print('DataV / 高德 · 仅供学习交流：' + ('省市及区县（数百次请求）' if args.districts else '省市（35 份）'))
        print(DATAV_TERMS)
    if args.cities:
        print('自备 GeoJSON · 替换整套行政区，仅统计所提供地区')
    if args.stations:
        print('自备站名表 · 离线导入')
    if args.airports or args.airport_file:
        print('OurAirports · 机场表' if args.airports else '自备机场表 · 离线导入')
    for key in args.layers:
        print(LAYERS[key][1])
    if args.basins:
        print(HYDRO_TERMS)
    if args.install:
        print('目标：local-only/app/ · 请勿提交或公开此目录', flush=True)
    if args.serve:
        print('本机预览：http://127.0.0.1:8000/')


def main(argv):
    if not argv:
        if not sys.stdin.isatty():
            parse(['--help'])
        argv = menu()
        if not argv:
            print('已取消。')
            return
    args = parse(argv)
    if not (args.install or args.status or args.serve):
        raise ValueError('请选择安装项目，运行 --help 查看选项。')
    describe(args)
    if args.plan:
        return
    app = ROOT / 'local-only/app'
    sources = install(args) if args.install else previous(app)
    if not app.exists():
        if args.serve:
            raise ValueError('尚未安装本机版，请先运行 python3 scripts/local_data.py')
        print('尚未安装本机版。')
        return
    print(f'本机版：已安装 {len(sources)}/{len(KNOWN)} 个数据文件')
    for name, label in sorted(sources.items()):
        print(f'  {Path(name).stem}：{label}')
    print('入口：local-only/app/index.html')
    if args.serve:
        from functools import partial
        from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
        with ThreadingHTTPServer(('127.0.0.1', 8000), partial(SimpleHTTPRequestHandler, directory=str(app))) as server:
            print('请打开 http://127.0.0.1:8000/ ，按 Ctrl+C 停止。', flush=True)
            server.serve_forever()
    else:
        print('启动：python3 scripts/local_data.py --serve')


if __name__ == '__main__':
    try:
        main(sys.argv[1:])
    except (KeyboardInterrupt, EOFError):
        sys.exit('\n已停止。')
    except (OSError, HTTPException, ValueError, RuntimeError, KeyError, IndexError, csv.Error, subprocess.CalledProcessError) as error:
        sys.exit(f'未完成：{error}\n检查网络、来源及参数后重试。详见 docs/LOCAL_DATA.md。')
