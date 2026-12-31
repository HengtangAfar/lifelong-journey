#!/usr/bin/env python3
"""Create a separate distribution using reviewed source and data allowlists.

Usage: python3 scripts/prepare_release.py /path/to/new/release-folder
The original workspace and private records are never modified.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil

ROOT = Path(__file__).resolve().parents[1]
VERSION = '1.0.0'
SOURCE_DIRS = {'css', 'js', 'tools', 'docs', 'profile', 'vendor', 'scripts', 'tests'}
ROOT_FILES = {'index.html', 'README.md', 'LICENSE', 'LICENSE.txt', 'NOTICE', 'NOTICE.md', '.gitignore', '.gitattributes'}
PROFILE_FILES = {'profile/README.md', 'profile/user-profile.js'}
TEXT_TYPES = {'.html', '.js', '.css', '.svg', '.md', '.txt', '.py', '.cjs', '.json'}
SKIP_NAMES = {'.DS_Store', '__pycache__', '.git', 'node_modules', '.pytest_cache', 'local-only', '.venv'}
SOURCE_MANIFEST = 'scripts/release_files.json'
RUNTIME_METADATA = 'js/release-data.js'
# Never publish local Tianditu data, even as empty files or via a policy edit.
LOCAL_ONLY = frozenset({
    'data/cn-tianditu.js', 'data/cn-tianditu-counties.js',
    'data/中国_省.geojson', 'data/中国_市.geojson', 'data/中国_县.geojson',
})
LOCAL_SCRIPT = re.compile(r'(?m)^[ \t]*<script(?: defer)? src="(?:\.\./)?data/cn-tianditu\.js"></script>[ \t]*\n?')
LOCAL_SELECTOR = re.compile(r'(?ms)^[ \t]*<!-- local-only:china-boundaries -->.*?<!-- /local-only:china-boundaries -->[ \t]*\n?')
EMPTY_GLOBALS = {
    'data/cn-cities-poly.js': ('FP_CN_CITIES_POLY', []),
    'data/cn-counties.js': ('FP_CN_COUNTIES', []),
    'data/cn-provinces.js': ('FP_CN_PROVINCES', []),
    'data/rail-places.js': ('FP_RAIL_PLACES', []),
    'data/airport-places.js': ('FP_AIRPORT_PLACES', {}),
    'data/world-cities.js': ('FP_WORLD_CITIES', {}),
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def reviewed_path(root, name):
    """Validate manifest paths before reading or copying any selected file."""
    if not isinstance(name, str) or not name or '\\' in name or ':' in name or '\x00' in name:
        raise ValueError(f'Invalid release path: {name!r}')
    relative = PurePosixPath(name)
    if relative.is_absolute() or '..' in relative.parts or relative.as_posix() != name:
        raise ValueError(f'Invalid release path: {name!r}')
    for index, part in enumerate(relative.parts):
        if part.lower() == '.env' or part.lower().startswith('.env.'):
            raise ValueError(f'Credentials are forbidden in release manifests: {name}')
        if part.startswith('.') and name not in {'.gitignore', '.gitattributes'}:
            raise ValueError(f'Hidden paths are forbidden in release manifests: {name}')
        if part in SKIP_NAMES:
            raise ValueError(f'Local metadata is forbidden in release manifests: {name}')
        selected = root.joinpath(*relative.parts[:index + 1])
        if selected.is_symlink():
            raise ValueError(f'Symlinks require manual review: {name}')
    path = root.joinpath(*relative.parts)
    if not path.is_file():
        raise ValueError(f'Listed release file is missing or not a regular file: {name}')
    return path


def source_candidate(relative):
    """The source allowlist cannot expand into private import directories."""
    name = relative.as_posix()
    if len(relative.parts) == 1:
        return relative.name in ROOT_FILES
    if relative.parts[0] == 'profile':
        return name in PROFILE_FILES
    return relative.parts[0] in SOURCE_DIRS and (
        relative.suffix in TEXT_TYPES or 'LICENSE' in relative.name.upper()
        or relative.parts[0] == 'vendor' and relative.suffix in {'.png', '.woff', '.woff2'})


def source_policy(root):
    manifest = reviewed_path(root, SOURCE_MANIFEST)
    policy = json.loads(manifest.read_text(encoding='utf-8'))
    names = policy.get('files') if isinstance(policy, dict) else None
    if not isinstance(names, list) or any(not isinstance(name, str) for name in names):
        raise ValueError('Source allowlist must contain a files array of explicit relative paths.')
    if len(names) != len(set(names)):
        raise ValueError('Source allowlist contains duplicate paths.')
    if SOURCE_MANIFEST not in names:
        raise ValueError(f'Source allowlist must include itself: {SOURCE_MANIFEST}')
    files = []
    for name in names:
        path = reviewed_path(root, name)
        if not source_candidate(path.relative_to(root)):
            raise ValueError(f'Path is outside the supported source locations: {name}')
        files.append(path)
    return files


def data_policy(root):
    path = root / 'data' / 'distribution.json'
    policy = json.loads(path.read_text(encoding='utf-8'))
    entries = policy['files']
    actual = {p.relative_to(root).as_posix() for p in (root / 'data').rglob('*')
              if p.is_file() and p.name not in SKIP_NAMES and p != path}
    # A previously exported tree retains the exclusion decision, but neither
    # the inputs nor their hashes. Adding them back must stop a re-export.
    omitted = set()
    for name, row in entries.items():
        if name in LOCAL_ONLY and row['status'] != 'withhold':
            raise ValueError(f'Tianditu data is local only: {name}')
        if row.get('delivery') == 'omit':
            if name not in LOCAL_ONLY or not row.get('reason') or 'sha256' in row:
                raise ValueError(f'Invalid local-only omission: {name}')
            omitted.add(name)
    expected = set(entries) - omitted
    if actual != expected:
        unknown = sorted(actual - expected)
        missing = sorted(expected - actual)
        raise ValueError(f'Data policy needs review; unlisted={unknown}, missing={missing}')
    for name, row in entries.items():
        if name in omitted:
            continue
        reviewed_path(root, name)
        if not name.startswith('data/') or name == 'data/distribution.json':
            raise ValueError(f'Invalid data policy path: {name}')
        if row['status'] not in {'include', 'withhold'}:
            raise ValueError(f'Unreviewed status: {name}')
        if not row.get('reason'):
            raise ValueError(f'Missing distribution reason: {name}')
        if row.get('sha256') != digest(root / name):
            raise ValueError(f'Dataset changed since its distribution review: {name}')
    return entries


def prepare(target, root=ROOT):
    root = root.resolve()
    target = target.resolve()
    if target == root or root in target.parents:
        raise ValueError('Choose a new output directory outside the application source folder.')
    if target.exists():
        raise ValueError('Output already exists; choose a new directory. No files were overwritten.')
    # Preserve the symlink review gate, including links omitted by the allowlist.
    candidates = set()
    def walk_error(error):
        raise error
    for folder, dirs, names in os.walk(root, onerror=walk_error):
        # Prune before descent: the local runtime and its downloads can be large.
        dirs[:] = [name for name in dirs if name not in SKIP_NAMES]
        for name in dirs + names:
            if name in SKIP_NAMES:
                continue
            path = Path(folder) / name
            relative = path.relative_to(root)
            if path.is_symlink():
                raise ValueError(f'Symlinks require manual review: {relative.as_posix()}')
            if source_candidate(relative) and path.is_file():
                candidates.add(relative.as_posix())
    entries = data_policy(root)
    files = source_policy(root)
    source_names = {path.relative_to(root).as_posix() for path in files}
    if RUNTIME_METADATA not in source_names:
        raise ValueError(f'Source allowlist must include runtime release metadata: {RUNTIME_METADATA}')
    # Report a count, never private filenames, in the public release metadata.
    unlisted_source_files = len(candidates - source_names)
    files += [root / 'data/distribution.json']
    files += [root / name for name, row in entries.items() if row['status'] == 'include']
    files.sort()
    target.mkdir(parents=True)
    try:
        copied = []
        for path in files:
            relative = path.relative_to(root)
            reviewed_path(root, relative.as_posix())
            output = target / relative
            output.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, output)
            if relative.suffix == '.html':
                html = output.read_text(encoding='utf-8')
                public = LOCAL_SELECTOR.sub('', LOCAL_SCRIPT.sub('', html))
                if (any(name in public for name in LOCAL_ONLY) or 'local-only:china-boundaries' in public
                        or 'id="pfChinaBoundaries"' in public or 'value="tianditu"' in public):
                    raise ValueError(f'Unexpected local-only data reference in {relative}')
                if public != html:
                    output.write_text(public, encoding='utf-8')
            copied.append({'path': relative.as_posix(), 'sha256': digest(output)})
        legacy_profile = target / 'profile/user-profile.js'
        if legacy_profile.exists():
            legacy_profile.write_text(
                '/* Compatibility placeholder. Personal settings belong in browser storage or JSON backups. */\n'
                'window.FP_USER_PROFILE = {};\n', encoding='utf-8')
        withheld = []
        for name, row in entries.items():
            if row['status'] != 'withhold':
                continue
            local_only = name in LOCAL_ONLY
            withheld.append({'path': name, 'reason': row['reason'],
                             'delivery': 'omit' if local_only else 'placeholder'})
            if local_only:
                continue
            # Required classic-script globals stay defined without copying any
            # original records. Optional environment packs remain unavailable.
            output = target / name
            if output.suffix != '.js':
                raise ValueError(f'No release placeholder defined for: {name}')
            placeholder = '/* Dataset omitted from this distribution. See docs/DATA_SOURCES.md. */\n'
            if name in EMPTY_GLOBALS:
                key, value = EMPTY_GLOBALS[name]
                placeholder += f'window.{key} = {json.dumps(value)};\n'
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_text(placeholder, encoding='utf-8')
        # UI distinguishes deliberately omitted packs from broken or missing
        # files. The working source keeps its default empty metadata unchanged.
        runtime = {'format': 'lifelong-journey-runtime-data-v1',
                   'chinaBoundarySource': 'original',
                   'omitted': sorted(row['path'] for row in withheld),
                   'review': 'docs/DATA_SOURCES.md'}
        (target / RUNTIME_METADATA).write_text(
            '/* Generated distribution availability; contains no source data. */\n'
            'window.FP_RELEASE_DATA = ' + json.dumps(runtime, ensure_ascii=False) + ';\n',
            encoding='utf-8')
        # In the working source, ignored paths protect the original datasets.
        # The generated distribution contains only empty placeholders at these paths,
        # so keep those placeholders available to a future Git checkout.
        ignore = target / '.gitignore'
        marker = '# Generated release placeholders (no source dataset contents)'
        ignore_text = ignore.read_text(encoding='utf-8') if ignore.exists() else ''
        ignore_text = ignore_text.split(marker, 1)[0].rstrip()
        exceptions = ['!/' + row['path'] for row in withheld if row['delivery'] == 'placeholder']
        ignore.write_text(ignore_text + '\n\n' + marker + '\n' + '\n'.join(exceptions) + '\n', encoding='utf-8')
        # Pin the generated placeholders too, making subsequent exports from
        # this source distribution safe and reproducible without private packs.
        policy_path = target / 'data/distribution.json'
        policy = json.loads(policy_path.read_text(encoding='utf-8'))
        for row in withheld:
            name = row['path']
            item = policy['files'][name]
            if row['delivery'] == 'omit':
                item.pop('sha256', None)
                item['delivery'] = 'omit'
            else:
                item['sha256'] = digest(target / name)
        policy_path.write_text(json.dumps(policy, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        for row in copied:
            row['sha256'] = digest(target / row['path'])
        report = {'format': 'lifelong-journey-release-v1', 'version': VERSION,
                  'copied': copied, 'withheld': withheld,
                  'unlistedSourceFiles': unlisted_source_files}
        (target / 'RELEASE_MANIFEST.json').write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        (target / 'RELEASE_NOTES.md').write_text(
            f'# 浮生图志 v{VERSION}\n\n'
            '在浏览器中导入自己的轨迹、停留日志与交通记录，查看足迹地图、年度回忆和地理图鉴。\n\n'
            '## 开始使用\n\n'
            '- 基础版：解压后直接打开根目录的 `index.html`，无需 Python。\n'
            '- 补齐数据：在解压目录运行 `python3 scripts/local_data.py`，按提示选择数据。'
            '完成后双击 **`local-only/app/index.html`**。以后直接打开这个文件即可。'
            '详见 [本地安装指南](docs/LOCAL_DATA.md)。\n\n'
            '## 数据与许可\n\n'
            '随包提供世界城市和世界轮廓。国内行政区统计、站点名称补全和部分环境图层依赖另行取得的数据。'
            '“发布版未附数据”不表示未到访。GitHub 版固定使用原数据模式，不含天地图文件和数据源选项。\n\n'
            '原创源码采用 [MIT](LICENSE)。第三方依赖和数据保留各自许可，见 [NOTICE.md](NOTICE.md) '
            '和 [数据来源与许可](docs/DATA_SOURCES.md)。请勿上传 `local-only/`、个人记录或配置备份。\n\n'
            '## 重新打包\n\n'
            '新增源码文件不会自动进入发布包；请人工审核并更新 `scripts/release_files.json`。'
            '实际文件及排除项见 `RELEASE_MANIFEST.json`，其中 `unlistedSourceFiles` 为未列入清单的候选源码文件数。\n',
            encoding='utf-8')
        return report
    except Exception:
        shutil.rmtree(target)
        raise


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='New directory outside the application source folder')
    options = parser.parse_args()
    try:
        result = prepare(options.output)
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, str(error) + '\n')
    print(f"Prepared {len(result['copied'])} files; withheld {len(result['withheld'])} datasets; "
          f"skipped {result['unlistedSourceFiles']} unlisted source files. "
          f"Review {SOURCE_MANIFEST} before adding new source files.")
