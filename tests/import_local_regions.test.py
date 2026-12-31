import contextlib
import io
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import download_regions
from import_local_regions import build, PROVINCES


def square(x, y, side=1):
    return [[x, y], [x + side, y], [x + side, y + side], [x, y + side], [x, y]]


def feature(code, name, **props):
    return dict(type='Feature', properties=dict(adcode=code, name=name, **props),
                geometry=dict(type='Polygon', coordinates=[square(120, 30)]))


class LocalRegionsTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.out = self.base / 'staged'

    def put(self, filename, *features):
        path = self.base / filename
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps(dict(type='FeatureCollection', features=features)), encoding='utf-8')
        return path

    def read(self, filename):
        return json.loads((self.out / filename).read_text(encoding='utf-8').split(' = ', 1)[1].rstrip(';\n'))

    @unittest.skipUnless(shutil.which('node'), 'Node.js required for application integration')
    def test_cli_bundles_work_in_lookup_with_holes_and_islands(self):
        city = feature(330100, '示例市', center=[120.15, 30.25])
        city['geometry'] = dict(type='MultiPolygon', coordinates=[
            [square(120, 30), square(120.3, 30.3, 0.4)], [square(122, 30)],
        ])
        cities = self.put('cities/city.geojson', city).parent
        provinces = self.put('province.json', feature('33', '示例省'))
        counties = self.put('counties/one.json', feature('330101', '甲区', parent={'adcode': 330100})).parent
        island = feature('330102', '乙区', parentCode='330100')
        island['geometry']['coordinates'] = [square(122, 30)]
        self.put('counties/two.geojson', island)
        subprocess.run([sys.executable, '-B', ROOT / 'scripts/import_local_regions.py',
                        '--cities', cities, '--counties', counties, '--provinces', provinces,
                        '--crs', 'wgs84', '--output', self.out], check=True, stdout=subprocess.PIPE)
        subprocess.run(['node', '-e', '''
            const assert = require('node:assert/strict');
            global.window = global;
            require('./cn-cities-poly.js');
            require('./cn-provinces.js');
            require('./cn-counties.js');
            require(process.argv[1]);
            const g = FP.Gazetteer, lookup = g.countyResolver();
            assert.equal(FP_CN_PROVINCES[0].a, '33');
            const mainland = g.resolve(30.1,120.1);
            assert.deepEqual([mainland.province, mainland.city, mainland.lat, mainland.lng],
                             ['示例省', '示例市', 30.25, 120.15]);
            assert.equal(lookup(mainland.adcode, 30.1,120.1).n, '甲区');
            assert.equal(g.resolve(30.5,120.5).matchType, 'none');
            const island = g.resolve(30.5,122.5);
            assert.equal(island.adcode, '330100');
            assert.equal(lookup(island.adcode, 30.5,122.5).n, '乙区');
        ''', ROOT / 'js/gazetteer.js'], cwd=self.out, check=True)

    def test_optional_layers_and_coordinate_conversion(self):
        self.put('cities/a.json', feature(330100, '甲市', p='甲省', center=[120, 30]))
        self.put('cities/b.json', feature(320100, '乙市', 省名='乙省'))
        counts = build(cities=self.base / 'cities', output=self.out, crs='gcj02')
        self.assertEqual(counts, {'cn-cities-poly.js': 2})
        self.assertEqual(list(self.out.iterdir()), [self.out / 'cn-cities-poly.js'])
        b, a = self.read('cn-cities-poly.js')
        self.assertEqual((a['p'], b['p']), ('甲省', '乙省'))
        self.assertEqual(a['ct'], [30.0025, 119.9954])
        self.assertEqual([round(v, 4) for v in a['g'][0][0][0]], a['ct'][::-1])

    def test_parent_inference_for_municipality_and_directly_administered_county(self):
        cities = self.put('cities.json', feature(110000, '北京市'), feature(429004, '示例市'))
        counties = self.put('counties.json', feature(110101, '甲区', parent=110100),
                            feature(429004, '示例市', parent={'adcode': 420000}))
        build(cities=cities, counties=counties, crs='wgs84', output=self.out)
        self.assertEqual([d['parent'] for d in self.read('cn-counties.js')], ['110000', '429004'])

    def test_invalid_inputs_leave_no_output(self):
        cities = self.put('cities.json', feature(330100, '示例市'))
        open_ring = feature(330101, '甲区')
        open_ring['geometry']['coordinates'][0].pop()
        bad_coord = feature(330101, '甲区')
        bad_coord['geometry']['coordinates'][0][1] = [120, 120]
        row = feature(330101, '甲区')
        for features, error in [([open_ring], '闭合'), ([bad_coord], '经度'), ([row, row], '重复'),
                                ([feature(330102, '乙区', parent=330200)], '缺少匹配'),
                                ([feature(330103, '<非地名>')], '纯文本')]:
            with self.subTest(error=error):
                counties = self.put('invalid.geojson', *features)
                with self.assertRaisesRegex(ValueError, 'invalid.geojson.*' + error):
                    build(cities=cities, counties=counties, crs='wgs84', output=self.out)
                self.assertFalse(self.out.exists())

    def test_existing_layer_is_not_overwritten_or_mixed_with_new_files(self):
        self.out.mkdir()
        existing = self.out / 'cn-counties.js'
        existing.write_bytes(b'old')
        with self.assertRaises(FileExistsError):
            build(cities=self.put('city.json', feature(330100, '甲市')),
                  counties=self.put('county.json', feature(330101, '乙区')),
                  output=self.out, crs='wgs84')
        self.assertEqual(existing.read_bytes(), b'old')
        self.assertEqual(list(self.out.iterdir()), [existing])

    def sample_response(self, request, timeout):
        """Construct a whole hierarchy without using the network or bundling upstream polygons."""
        base, name = request.full_url.rsplit('/', 1)
        self.assertEqual(base, 'https://geo.datav.aliyun.com/areas_v3/bound')
        code = name[:6]
        if name == '100000_full.json':
            rows = [feature(int(prefix + '0000'), label) for prefix, label in PROVINCES.items()]
            rows.append(feature('100000_JD', ''))
        elif not name.endswith('_full.json'):
            rows = [feature(code, PROVINCES[code[:2]])]
        elif code.endswith('0000') and code not in download_regions.geo.MUNICIPALITIES:
            rows = [feature(code[:2] + f'{i:02}00', '示例市') for i in range(1, 15)]
            if code == '420000':
                rows.append(feature('429004', '示例直管市'))
        else:
            rows = [feature(code[:4] + f'{i:02}', '示例区', level='district') for i in range(1, 9)]
        payload = json.dumps(dict(type='FeatureCollection', features=rows))
        return io.BytesIO(payload.encode('utf-8'))

    @mock.patch('time.sleep')
    @mock.patch('urllib.request.urlopen')
    def test_download_stages_complete_layers_and_resumes_cache(self, urlopen, _sleep):
        cache = self.base / 'cache'
        urlopen.side_effect = self.sample_response
        with contextlib.redirect_stdout(io.StringIO()):
            counts = download_regions.build(cache=cache, output=self.out)
            self.assertEqual(counts, {'cn-cities-poly.js': 386, 'cn-provinces.js': 34})
            self.assertEqual(urlopen.call_count, 35)
            with self.assertRaises(FileExistsError):
                download_regions.build(cache=cache, output=self.out)
            # Simulate a single incomplete download. All other responses must be reused.
            (cache / 'datav_330000_full.json').write_bytes(b'{')
            urlopen.reset_mock()
            download_regions.build(cache=cache, output=self.base / 'second')
            self.assertEqual(urlopen.call_count, 1)
            self.assertTrue(urlopen.call_args.args[0].full_url.endswith('/330000_full.json'))
            self.out = self.base / 'third'
            downloaded = download_regions.build(cache=cache, output=self.out, districts=True)
        self.assertGreater(downloaded['cn-counties.js'], 2600)
        rows = {d['a']: d for d in self.read('cn-counties.js')}
        self.assertEqual(rows['330101']['parent'], '330100')
        self.assertEqual(rows['429004']['parent'], '429004')
        self.assertNotIn('460400', {d['parent'] for d in rows.values()})

    @mock.patch('time.sleep')
    @mock.patch('urllib.request.urlopen')
    def test_download_rejects_incomplete_national_file_prior_to_caching(self, urlopen, _sleep):
        fc = dict(type='FeatureCollection', features=[feature('330000', '甲省')])
        urlopen.return_value = io.BytesIO(json.dumps(fc).encode('utf-8'))
        cache = self.base / 'cache'
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(RuntimeError, '省级区划代码不完整'):
            download_regions.build(cache=cache, output=self.out)
        self.assertFalse(self.out.exists())
        self.assertFalse(list(cache.iterdir()))


if __name__ == '__main__':
    unittest.main()
