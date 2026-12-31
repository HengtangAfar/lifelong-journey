"""Offline integration tests for the public distribution's local installer."""
from contextlib import redirect_stdout, redirect_stderr
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import local_data as tool
import prepare_release as release


class InstallerTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name)
        self.root = self.work / 'github'
        release.prepare(self.root)
        self.app = self.root / 'local-only/app'
        self.csv = self.work / 'my-airports.csv'
        self.csv.write_text('iata_code,type,name,scheduled_service\n'
                            'AAA,small_airport,Old,no\nAAA,large_airport,Main,yes\n'
                            'BBB,closed,Closed,yes\nCCC,small_airport,<bad>,no\n', encoding='utf-8')
        self.cities = self.work / 'cities.geojson'
        self.cities.write_text(json.dumps({'type': 'FeatureCollection', 'features': [{
            'type': 'Feature', 'properties': {'name': '测试市', 'adcode': '320100'},
            'geometry': {'type': 'Polygon', 'coordinates': [[[116,30],[117,30],[117,32],[116,30]]]}
        }]}), encoding='utf-8')

    def run_cli(self, *args, ok=True):
        result = subprocess.run([sys.executable, '-B', 'scripts/local_data.py', *args],
                                cwd=self.root, capture_output=True, text=True)
        self.assertEqual(result.returncode == 0, ok, result.stdout + result.stderr)
        return result.stdout if ok else result.stderr

    def test_no_download_or_files_before_opt_in(self):
        with patch.object(tool.urllib.request, 'urlopen', side_effect=AssertionError('unexpected download')):
            with redirect_stderr(io.StringIO()), redirect_stdout(io.StringIO()), patch.object(tool, 'ROOT', self.root):
                for arg in ('--datav', '--districts', '--basins'):
                    with self.assertRaises(SystemExit):
                        tool.main([arg])
                tool.main(['--districts','--water','--physical','--basins','--airports','--plan'])
                tool.main(['--status'])
        self.assertFalse(self.app.parent.exists())

    def test_incremental_import_and_safe_reexport(self):
        before = tool.inventory(self.root)
        if shutil.which('git'):
            subprocess.run(['git','init','-q'], cwd=self.root, check=True)
            subprocess.run(['git','add','.'], cwd=self.root, check=True)
        self.run_cli('--airport-file', self.csv)
        self.run_cli('--cities', self.cities, '--crs', 'wgs84')
        self.run_cli('--sync')
        self.assertIn('2/9', self.run_cli('--status'))
        self.assertEqual(tool.read_rows(self.app / tool.AIR, 'FP_AIRPORT_PLACES'), {'AAA':'Main'})
        runtime = tool.read_rows(self.app / release.RUNTIME_METADATA, 'FP_RELEASE_DATA')
        self.assertEqual(runtime['chinaBoundarySource'], 'original')
        self.assertEqual(set(runtime['installed']), {tool.CITY, tool.AIR})
        self.assertEqual(runtime['installed'][tool.CITY], release.digest(self.app / tool.CITY))
        self.assertFalse(set(runtime['installed']).intersection(runtime['omitted']))
        self.assertTrue(release.LOCAL_ONLY.issubset(runtime['omitted']))
        self.assertFalse(any((self.app / name).exists() for name in release.LOCAL_ONLY))
        html = (self.app / 'index.html').read_text(encoding='utf-8')
        self.assertFalse('id="pfChinaBoundaries"' in html or 'value="tianditu"' in html)
        self.assertTrue(all(release.digest(self.root / path) == sha for path,sha in before.items()))
        if shutil.which('git'):
            subprocess.run(['git','add','.'], cwd=self.root, check=True)
            tracked = subprocess.check_output(['git','ls-files','--','local-only'], cwd=self.root)
            self.assertEqual(tracked, b'')
        public = self.work / 'export'
        report = release.prepare(public, self.root)
        self.assertEqual(report['unlistedSourceFiles'], 0)
        self.assertFalse((public / 'local-only').exists())
        self.assertEqual(tool.read_rows(public / tool.AIR, 'FP_AIRPORT_PLACES'), {})
        self.assertEqual(tool.read_rows(public / tool.CITY, 'FP_CN_CITIES_POLY'), [])

    def test_bad_input_and_modified_runtime_do_not_destroy_a_working_install(self):
        self.run_cli('--airport-file', self.csv)
        before = tool.inventory(self.app)
        self.csv.write_text('broken\n', encoding='utf-8')
        self.assertIn('缺少', self.run_cli('--cities', self.cities, '--crs', 'wgs84', '--airport-file', self.csv, ok=False))
        self.assertEqual(before, tool.inventory(self.app))
        extra = self.app / 'keep-me.txt'
        extra.write_text('user file', encoding='utf-8')
        self.assertIn('备份', self.run_cli('--sync', ok=False))
        self.assertEqual(extra.read_text(encoding='utf-8'), 'user file')

    def test_download_rejects_broken_response_and_reuses_complete_cache(self):
        csv = 'iata_code,type,name\n' + ''.join(f'{x}{y}{z},medium_airport,Airport\n'
            for x in 'ABCDEFGHIJKLM' for y in 'ABCDEFGHIJKLMNOPQRST' for z in 'ABCDEFGHIJKLMNOPQRST')
        def response(data):
            stream = io.BytesIO(data)
            stream.headers = {'Content-Length': str(len(data))}
            return stream
        with patch.object(tool.urllib.request, 'urlopen', side_effect=[response(b'<html>'),response(csv.encode())]) as fetch:
            with redirect_stdout(io.StringIO()):
                with self.assertRaises(ValueError):
                    tool.download_airports(self.work)
                self.assertFalse((self.work / 'airports.csv').exists())
                self.assertEqual(len(tool.download_airports(self.work)), 5200)
                self.assertEqual(len(tool.download_airports(self.work)), 5200)
            self.assertEqual(fetch.call_count, 2)

    def test_station_list_is_text_and_replacing_cities_drops_stale_extents(self):
        file = self.work / 'station_name.js'
        file.write_text('throw Error("not executable");var stations="' + '@x|测试|ABC|test|||0|测试|'*2000 + '";', encoding='utf-8')
        self.run_cli('--stations', file, '--cities', self.cities, '--crs', 'wgs84')
        rail = self.app / tool.RAIL
        self.assertEqual(tool.read_rows(rail, 'FP_RAIL_PLACES')[0][3], '江苏省')
        self.cities.write_text(self.cities.read_text().replace('320100', '330100'), encoding='utf-8')
        self.run_cli('--cities', self.cities, '--crs', 'wgs84')
        self.assertEqual(tool.read_rows(rail, 'FP_RAIL_PLACES')[0], ['test','测试','ABC'])


if __name__ == '__main__':
    unittest.main()
