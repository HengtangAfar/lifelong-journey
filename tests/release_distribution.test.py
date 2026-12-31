import importlib.util
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


spec = importlib.util.spec_from_file_location(
    'prepare_release', Path(__file__).resolve().parents[1] / 'scripts' / 'prepare_release.py')
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class ReleaseDistributionTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / 'source'
        self.target = Path(self.temp.name) / 'release'
        self.put('index.html', '<title>fixture</title>')
        self.put('LICENSE', 'MIT License fixture')
        self.put(release.RUNTIME_METADATA, 'window.FP_RELEASE_DATA = {omitted: []};')
        self.put('vendor/dependency/LICENSE', 'Upstream license fixture')
        self.put('vendor/lunar-javascript.LICENSE', 'Additional upstream license fixture')
        self.put('vendor/dependency/images/icon.png', 'Vendor image fixture')
        self.put('profile/user-profile.js', 'window.FP_USER_PROFILE = {};')
        self.put('.gitignore', '.env\n.env.*\n')
        self.source_paths = {
            '.gitignore', 'index.html', 'LICENSE', 'profile/user-profile.js', release.RUNTIME_METADATA,
            'vendor/dependency/LICENSE', 'vendor/lunar-javascript.LICENSE',
            'vendor/dependency/images/icon.png', release.SOURCE_MANIFEST,
        }
        self.source_allowlist(self.source_paths)
        self.put('data/allowed.js', 'window.PUBLIC_DATA = [1];')
        self.put('data/cn-cities-poly.js', 'window.FP_CN_CITIES_POLY = ["withheld-payload"];')
        policy = {
            'data/allowed.js': {'status': 'include', 'reason': 'Public-domain fixture'},
            'data/cn-cities-poly.js': {'status': 'withhold', 'reason': 'No redistribution permission'},
        }
        for name, row in policy.items():
            row['sha256'] = hashlib.sha256((self.root / name).read_bytes()).hexdigest()
        self.put('data/distribution.json', json.dumps({'files': policy}))

    def put(self, name, contents):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(contents, encoding='utf-8')

    def source_allowlist(self, names):
        self.put(release.SOURCE_MANIFEST, json.dumps({
            'format': 'lifelong-journey-source-distribution-v1',
            'files': sorted(names),
        }))

    def test_private_files_and_blocked_payload_never_enter_distribution(self):
        self.put('backup/records.csv', 'private fixture')
        self.put('profile/export.json.bak', 'private profile fixture')
        self.put('profile/export.json', 'private profile fixture')
        self.put('profile/user-profile.js', 'window.FP_USER_PROFILE = {name:"private-legacy-profile"};')
        self.put('profile/records.csv', 'private fixture')
        self.put('temp/screenshot.png', 'private fixture')
        self.put('data/.DS_Store', 'Finder metadata fixture')
        before = (self.root / 'data/cn-cities-poly.js').read_bytes()
        result = release.prepare(self.target, self.root)
        self.assertEqual(len(result['withheld']), 1)
        self.assertIn('window.FP_CN_CITIES_POLY = [];',
                      (self.target / 'data/cn-cities-poly.js').read_text())
        self.assertEqual((self.target / 'vendor/dependency/LICENSE').read_text(), 'Upstream license fixture')
        self.assertEqual((self.target / 'vendor/lunar-javascript.LICENSE').read_text(), 'Additional upstream license fixture')
        self.assertTrue((self.target / 'vendor/dependency/images/icon.png').is_file())
        self.assertEqual((self.target / 'data/allowed.js').read_bytes(),
                         (self.root / 'data/allowed.js').read_bytes())
        self.assertEqual((self.root / 'data/cn-cities-poly.js').read_bytes(), before)
        all_files = [p for p in self.target.rglob('*') if p.is_file()]
        self.assertFalse(any(p.name == '.DS_Store' or p.suffix == '.csv' for p in all_files))
        self.assertFalse((self.target / 'backup').exists())
        self.assertFalse((self.target / 'temp').exists())
        self.assertFalse((self.target / 'profile/export.json').exists())
        self.assertIn('window.FP_USER_PROFILE = {};', (self.target / 'profile/user-profile.js').read_text())
        self.assertFalse(any(b'withheld-payload' in p.read_bytes() for p in all_files))
        self.assertFalse(any(b'private-legacy-profile' in p.read_bytes() for p in all_files))
        self.assertIn('!/data/cn-cities-poly.js', (self.target / '.gitignore').read_text())
        release.prepare(Path(self.temp.name) / 'second-release', self.target)

    def test_new_unreviewed_dataset_stops_before_creating_output(self):
        self.put('data/new-layer.js', 'unreviewed fixture')
        with self.assertRaisesRegex(ValueError, 'unlisted'):
            release.prepare(self.target, self.root)
        self.assertFalse(self.target.exists())

    def test_omitted_dataset_metadata_is_generated_without_changing_source(self):
        original = (self.root / release.RUNTIME_METADATA).read_bytes()
        result = release.prepare(self.target, self.root)
        text = (self.target / release.RUNTIME_METADATA).read_text()
        runtime = json.loads(text.split('window.FP_RELEASE_DATA = ', 1)[1].removesuffix(';\n'))
        self.assertEqual(runtime['format'], 'lifelong-journey-runtime-data-v1')
        self.assertEqual(runtime['omitted'], ['data/cn-cities-poly.js'])
        self.assertEqual(runtime['review'], 'docs/DATA_SOURCES.md')
        self.assertEqual(runtime['chinaBoundarySource'], 'original')
        self.assertEqual((self.root / release.RUNTIME_METADATA).read_bytes(), original)
        self.assertNotIn('withheld-payload', text)
        recorded = next(row for row in result['copied'] if row['path'] == release.RUNTIME_METADATA)
        self.assertEqual(recorded['sha256'], release.digest(self.target / release.RUNTIME_METADATA))
        second = Path(self.temp.name) / 'second-release'
        release.prepare(second, self.target)
        self.assertEqual((second / release.RUNTIME_METADATA).read_text(), text)

    def test_local_tianditu_files_are_absent_even_on_reexport(self):
        path = self.root / 'data/distribution.json'
        policy = json.loads(path.read_text())
        local = {
            'data/cn-tianditu.js': 'window.FP_TDT_CHINA = {privateLocal:true};',
            'data/cn-tianditu-counties.js': 'window.FP_TDT_CHINA_COUNTIES = ["privateLocal"];',
            'data/中国_省.geojson': '{"privateLocal":true}',
            'data/中国_市.geojson': '{"privateLocal":true}',
            'data/中国_县.geojson': '{"privateLocal":true}',
        }
        for name, payload in local.items():
            self.put(name, payload)
            policy['files'][name] = {'status': 'withhold', 'reason': 'Local visualization only',
                                     'sha256': hashlib.sha256(payload.encode()).hexdigest()}
        self.put('data/distribution.json', json.dumps(policy))
        self.put('index.html', '<script defer src="data/cn-tianditu.js"></script>\n<p>viewer</p>')
        release.prepare(self.target, self.root)
        for name in local:
            self.assertIn('privateLocal', (self.root / name).read_text())
        second = Path(self.temp.name) / 'second-release'
        release.prepare(second, self.target)
        for folder in (self.target, second):
            self.assertEqual((folder / 'index.html').read_text(), '<p>viewer</p>')
            public = json.loads((folder / 'data/distribution.json').read_text())['files']
            for name in local:
                self.assertFalse((folder / name).exists())
                self.assertEqual(public[name]['delivery'], 'omit')
                self.assertNotIn('sha256', public[name])
                self.assertNotIn('!/' + name, (folder / '.gitignore').read_text())
        (self.target / 'data/cn-tianditu.js').write_text('accidentally restored')
        with self.assertRaisesRegex(ValueError, 'unlisted'):
            release.prepare(Path(self.temp.name) / 'third-release', self.target)
        policy['files']['data/cn-tianditu.js']['status'] = 'include'
        self.put('data/distribution.json', json.dumps(policy))
        with self.assertRaisesRegex(ValueError, 'local only'):
            release.prepare(Path(self.temp.name) / 'reclassified', self.root)

    def test_missing_runtime_metadata_in_allowlist_stops_before_creating_output(self):
        self.source_allowlist(self.source_paths - {release.RUNTIME_METADATA})
        with self.assertRaisesRegex(ValueError, 'runtime release metadata'):
            release.prepare(self.target, self.root)
        self.assertFalse(self.target.exists())

    def test_existing_output_and_original_source_cannot_be_overwritten(self):
        self.target.mkdir()
        (self.target / 'keep.txt').write_text('keep')
        with self.assertRaisesRegex(ValueError, 'already exists'):
            release.prepare(self.target, self.root)
        self.assertEqual((self.target / 'keep.txt').read_text(), 'keep')
        with self.assertRaisesRegex(ValueError, 'outside'):
            release.prepare(self.root / 'nested', self.root)
        self.assertFalse((self.root / 'nested').exists())

    def test_changed_dataset_requires_a_new_review(self):
        self.put('data/allowed.js', 'window.PUBLIC_DATA = [2];')
        with self.assertRaisesRegex(ValueError, 'changed since'):
            release.prepare(self.target, self.root)
        self.assertFalse(self.target.exists())

    def test_symlinks_require_review_instead_of_copying_their_target(self):
        external = Path(self.temp.name) / 'external.txt'
        external.write_text('outside fixture')
        (self.root / 'docs').mkdir()
        (self.root / 'docs/linked.txt').symlink_to(external)
        with self.assertRaisesRegex(ValueError, 'Symlinks'):
            release.prepare(self.target, self.root)
        self.assertFalse(self.target.exists())

    def test_unlisted_private_json_and_env_files_in_source_directories_are_not_copied(self):
        private_files = ['docs/private-records.json', 'tests/fixtures/private-track.json',
                         'scripts/.env.json', 'js/.hidden-settings.json']
        self.put('.gitignore', '.env\n.env.*\n!.env.example\n'
                 '/docs/private-records.json\n/tests/fixtures/private-track.json\n'
                 '/scripts/.env.json\n')
        for name in private_files:
            self.put(name, 'DO-NOT-DISTRIBUTE-private-fixture')
        result = release.prepare(self.target, self.root)
        self.assertEqual(result['unlistedSourceFiles'], len(private_files))
        for name in private_files:
            self.assertFalse((self.target / name).exists())
        public_files = [p for p in self.target.rglob('*') if p.is_file()]
        self.assertFalse(any(b'DO-NOT-DISTRIBUTE' in p.read_bytes() for p in public_files))
        public_manifest = (self.target / 'RELEASE_MANIFEST.json').read_text()
        for name in private_files:
            self.assertNotIn(name, public_manifest)

    def test_new_source_is_omitted_until_explicitly_reviewed(self):
        name = 'js/new-feature.js'
        self.put(name, 'window.NEW_FEATURE = true;')
        result = release.prepare(self.target, self.root)
        self.assertFalse((self.target / name).exists())
        self.assertEqual(result['unlistedSourceFiles'], 1)
        self.assertIn('新增源码文件不会自动进入发布包', (self.target / 'RELEASE_NOTES.md').read_text())
        self.source_allowlist(self.source_paths | {name})
        reviewed = Path(self.temp.name) / 'reviewed-release'
        result = release.prepare(reviewed, self.root)
        self.assertTrue((reviewed / name).is_file())
        self.assertEqual(result['unlistedSourceFiles'], 0)

    def test_hidden_and_env_paths_are_forbidden_even_if_the_allowlist_includes_them(self):
        for name in ['.env', '.env.example', 'scripts/.env.json', 'docs/.ENV.production', 'docs/.hidden.json',
                     'tests/.private/fixture.json', '.cache/test.json']:
            with self.subTest(name=name):
                self.put(name, 'private fixture')
                self.source_allowlist(self.source_paths | {name})
                with self.assertRaisesRegex(ValueError, 'forbidden'):
                    release.prepare(self.target, self.root)
                self.assertFalse(self.target.exists())

    def test_source_allowlist_rejects_unsafe_duplicate_missing_and_data_paths(self):
        for name in ['../outside.txt', '/tmp/outside.txt', 'js/../index.html',
                     './index.html', 'js//new.js', 'js\\new.js', 'C:/private.json',
                     '', '.', 'js/trailing/', 'docs/missing.md', 'data/allowed.js']:
            with self.subTest(name=name):
                self.source_allowlist(self.source_paths | {name})
                with self.assertRaises(ValueError):
                    release.prepare(self.target, self.root)
                self.assertFalse(self.target.exists())
        self.source_allowlist(list(self.source_paths) + ['index.html'])
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            release.prepare(self.target, self.root)
        self.source_allowlist(self.source_paths - {release.SOURCE_MANIFEST})
        with self.assertRaisesRegex(ValueError, 'include itself'):
            release.prepare(self.target, self.root)

    def test_missing_and_malformed_source_allowlists_fail_before_creating_output(self):
        (self.root / release.SOURCE_MANIFEST).unlink()
        with self.assertRaisesRegex(ValueError, 'missing'):
            release.prepare(self.target, self.root)
        self.assertFalse(self.target.exists())
        for policy in [[], {'files': 'index.html'}, {'files': ['index.html', 42]}]:
            with self.subTest(policy=policy):
                self.put(release.SOURCE_MANIFEST, json.dumps(policy))
                with self.assertRaisesRegex(ValueError, 'files array'):
                    release.prepare(self.target, self.root)
                self.assertFalse(self.target.exists())

    def test_allowlist_and_selected_data_reject_symlinked_parent_directories(self):
        external = Path(self.temp.name) / 'external'
        external.mkdir()
        (external / 'linked.js').write_text('outside fixture')
        (self.root / 'tools').symlink_to(external, target_is_directory=True)
        self.source_allowlist(self.source_paths | {'tools/linked.js'})
        with self.assertRaisesRegex(ValueError, 'Symlinks'):
            release.prepare(self.target, self.root)
        self.assertFalse(self.target.exists())

    @unittest.skipUnless(shutil.which('git'), 'Git is required to check staging')
    def test_git_add_includes_the_entire_generated_project(self):
        release.prepare(self.target)
        expected = {p.relative_to(self.target).as_posix() for p in self.target.rglob('*') if p.is_file()}
        def git(*args):
            return subprocess.check_output(['git', '-c', f'core.excludesFile={os.devnull}', *args],
                                           cwd=self.target)
        git('init', '-q')
        git('add', '.')
        self.assertEqual(set(git('ls-files', '-z').decode('utf-8').split('\0')[:-1]), expected)

    def test_reviewed_project_source_files_and_upstream_licenses_are_exported(self):
        root = Path(__file__).resolve().parents[1]
        approved = {p.relative_to(root).as_posix() for p in release.source_policy(root)}
        result = release.prepare(self.target, root)
        exported = {row['path'] for row in result['copied']}
        self.assertEqual(result['unlistedSourceFiles'], 0,
                         'Review intended project files and update scripts/release_files.json.')
        self.assertTrue(approved <= exported)
        self.assertIn('vendor/lunar-javascript.LICENSE', exported)
        self.assertIn('LICENSE', exported)
        self.assertIn(release.RUNTIME_METADATA, exported)
        self.assertIn(release.SOURCE_MANIFEST, exported)
        for name in approved - {'.gitignore', 'profile/user-profile.js', release.RUNTIME_METADATA}:
            original = (root / name).read_bytes()
            if name in {'index.html', 'tools/viewer.html', 'tools/dual-sync.html'}:
                original = b''.join(line for line in original.splitlines(keepends=True) if b'cn-tianditu.js' not in line)
            if name == 'index.html':
                original = release.LOCAL_SELECTOR.sub('', original.decode('utf-8')).encode('utf-8')
                home = (self.target / name).read_text(encoding='utf-8')
                self.assertNotIn('id="pfChinaBoundaries"', home)
                self.assertNotIn('天地图', home)
                self.assertNotIn('tianditu', home)
            self.assertEqual(original, (self.target / name).read_bytes(), name)
        runtime_text = (self.target / release.RUNTIME_METADATA).read_text()
        runtime = json.loads(runtime_text.split('window.FP_RELEASE_DATA = ', 1)[1].removesuffix(';\n'))
        self.assertEqual(set(runtime['omitted']), {row['path'] for row in result['withheld']})
        self.assertEqual({row['path'] for row in result['withheld'] if row['delivery']=='omit'}, release.LOCAL_ONLY)
        for row in result['withheld']:
            if row['delivery'] == 'omit':
                self.assertFalse((self.target / row['path']).exists())
            else:
                self.assertLess((self.target / row['path']).stat().st_size, 300)
        if 'data/中国_省.geojson' in runtime['omitted']:
            conversion = subprocess.run([sys.executable, 'scripts/build_tianditu.py'], cwd=self.target,
                                        capture_output=True, text=True)
            self.assertNotEqual(conversion.returncode, 0)
            self.assertIn('发布版未附天地图原始数据', conversion.stderr)
            self.assertNotIn('Traceback', conversion.stderr)


if __name__ == '__main__':
    unittest.main()
