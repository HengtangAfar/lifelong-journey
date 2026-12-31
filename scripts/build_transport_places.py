"""Convert a locally supplied station list without evaluating its JavaScript."""
import argparse
import json
import re
from collections import Counter
from pathlib import Path


def build(text, cities):
    by_name = {c['n'].removesuffix('市'): c for c in cities}
    rows = [s.split('|') for s in text.split('@')[1:]]
    rows = [r for r in rows if len(r) >= 8 and r[1].strip() and re.fullmatch(r'[A-Za-z]{3}', r[2])
            and re.fullmatch(r'[a-zA-Z0-9]+', r[3]) and not re.search(r'[<>\x00-\x1f]', r[1])]
    if len(rows) < 2000:
        raise ValueError('站名文件格式异常或不足 2000 条，请提供有权使用的完整 station_name.js')
    counts = Counter(r[3] for r in rows)
    stations = []
    for _, name, code, roman, _, _, _, city, *_ in rows:
        row = [roman, name, code.upper()]
        # Only duplicate spellings need a city extent, never a station coordinate.
        if counts[roman] > 1 and city in by_name:
            c = by_name[city]
            row.extend([c['p'], c['b']])
        stations.append(row)
    return stations


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('file', type=Path, help='本地 station_name.js')
    parser.add_argument('--output', type=Path, required=True, help='新建的输出文件路径')
    args = parser.parse_args()
    data = Path(__file__).resolve().parents[1] / 'data'
    source = (data / 'cn-cities-poly.js').read_text(encoding='utf-8')
    cities = json.JSONDecoder().raw_decode(source.split('window.FP_CN_CITIES_POLY = ', 1)[1])[0]
    stations = build(args.file.read_text(encoding='utf-8-sig'), cities)
    with args.output.open('x', encoding='utf-8') as stream:
        stream.write('window.FP_RAIL_PLACES = ' + json.dumps(stations, ensure_ascii=False, separators=(',', ':')) + ';\n')
