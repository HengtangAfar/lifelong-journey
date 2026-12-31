#!/usr/bin/env python3
"""
Build offline WGS-84 administrative boundary & city bundles for Lifelong Journey:
  1. data/cn-cities-poly.js  (Alibaba DataV GeoAtlas, converted GCJ-02 -> WGS-84)
  2. data/world-admin-poly.js (Natural Earth 50m Admin-0 + 10m Admin-1, WGS-84)
  3. data/world-cities.js     (GeoNames cities15000 + curated scenic places)
"""

import ctypes
import io
import json
import math
import os
import re
import tempfile
import time
import urllib.error
import urllib.request
import zipfile

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT_DIR, "data")
# Override with FP_GEO_CACHE_DIR to reuse an existing public-data cache.
CACHE_DIR = os.path.abspath(os.path.expanduser(os.environ.get(
    "FP_GEO_CACHE_DIR", os.path.join(ROOT_DIR, ".cache", "geo")
)))

DATAV_BASE = "https://geo.datav.aliyun.com/areas_v3/bound"
NE_ADMIN0_URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson"
NE_ADMIN1_URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson"
GEONAMES_CITIES_URL = "https://download.geonames.org/export/dump/cities15000.zip"

# ---------------------------------------------------------------------------
# macOS CoreFoundation Traditional -> Simplified Chinese normalization
# ---------------------------------------------------------------------------
_TRAD_CACHE = {}
_CF = None
_CF_TR = None
try:
    _CF = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    _CF.CFStringCreateWithCString.restype = ctypes.c_void_p
    _CF.CFStringCreateWithCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32]
    _CF.CFStringCreateMutableCopy.restype = ctypes.c_void_p
    _CF.CFStringCreateMutableCopy.argtypes = [ctypes.c_void_p, ctypes.c_long, ctypes.c_void_p]
    _CF.CFStringTransform.restype = ctypes.c_bool
    _CF.CFStringTransform.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_bool]
    _CF.CFStringGetCString.restype = ctypes.c_bool
    _CF.CFStringGetCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_long, ctypes.c_uint32]
    _CF.CFRelease.argtypes = [ctypes.c_void_p]
    _CF_TR = _CF.CFStringCreateWithCString(None, b"Traditional-Simplified", 0x08000100)
except Exception:
    _CF = None
    _CF_TR = None


def trad_to_simp(text):
    if not text or not _CF or not _CF_TR:
        return text
    hit = _TRAD_CACHE.get(text)
    if hit is not None:
        return hit
    try:
        raw = text.encode("utf-8")
        cf_str = _CF.CFStringCreateWithCString(None, raw, 0x08000100)
        if not cf_str:
            return text
        mut = _CF.CFStringCreateMutableCopy(None, 0, cf_str)
        _CF.CFRelease(cf_str)
        if not mut:
            return text
        _CF.CFStringTransform(mut, None, _CF_TR, False)
        buf = ctypes.create_string_buffer(max(256, len(raw) * 3))
        ok = _CF.CFStringGetCString(mut, buf, len(buf), 0x08000100)
        _CF.CFRelease(mut)
        out = buf.value.decode("utf-8") if ok else text
        _TRAD_CACHE[text] = out
        return out
    except Exception:
        return text

MUNICIPALITIES = {"110000", "120000", "310000", "500000"}
SPECIAL_REGIONS = {
    "710000": ("台湾省", "台湾省", "中国台湾"),
    "810000": ("香港", "香港特别行政区", "中国香港"),
    "820000": ("澳门", "澳门特别行政区", "中国澳门"),
}

COUNTRY_ZH_OVERRIDES = {
    "RU": "俄罗斯",
    "RUS": "俄罗斯",
    "UZ": "乌兹别克斯坦",
    "UZB": "乌兹别克斯坦",
    "IT": "意大利",
    "ITA": "意大利",
    "JP": "日本",
    "JPN": "日本",
    "KR": "韩国",
    "KOR": "韩国",
    "US": "美国",
    "USA": "美国",
    "GB": "英国",
    "GBR": "英国",
    "FR": "法国",
    "FRA": "法国",
    "DE": "德国",
    "DEU": "德国",
    "AU": "澳大利亚",
    "AUS": "澳大利亚",
    "CA": "加拿大",
    "CAN": "加拿大",
    "TH": "泰国",
    "THA": "泰国",
    "SG": "新加坡",
    "SGP": "新加坡",
    "MY": "马来西亚",
    "MYS": "马来西亚",
    "VN": "越南",
    "VNM": "越南",
    "ID": "印度尼西亚",
    "IDN": "印度尼西亚",
    "AE": "阿联酋",
    "ARE": "阿联酋",
    "CH": "瑞士",
    "CHE": "瑞士",
    "ES": "西班牙",
    "ESP": "西班牙",
    "PT": "葡萄牙",
    "PRT": "葡萄牙",
    "TR": "土耳其",
    "TUR": "土耳其",
    "EG": "埃及",
    "EGY": "埃及",
    "NZ": "新西兰",
    "NZL": "新西兰",
    "KZ": "哈萨克斯坦",
    "KAZ": "哈萨克斯坦",
    "MN": "蒙古",
    "MNG": "蒙古",
}


# ---------------------------------------------------------------------------
# GCJ-02 -> WGS-84 exact iterative inverse
# ---------------------------------------------------------------------------
PI = math.pi
AXIS = 6378245.0
EE = 0.00669342162296594323


def _out_of_china(lng, lat):
    return lng < 72.004 or lng > 137.8347 or lat < 0.8293 or lat > 55.8271


def _transform_lat(x, y):
    ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * PI) + 20.0 * math.sin(2.0 * x * PI)) * 2.0 / 3.0
    ret += (20.0 * math.sin(y * PI) + 40.0 * math.sin(y / 3.0 * PI)) * 2.0 / 3.0
    ret += (160.0 * math.sin(y / 12.0 * PI) + 320.0 * math.sin(y * PI / 30.0)) * 2.0 / 3.0
    return ret


def _transform_lng(x, y):
    ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * PI) + 20.0 * math.sin(2.0 * x * PI)) * 2.0 / 3.0
    ret += (20.0 * math.sin(x * PI) + 40.0 * math.sin(x / 3.0 * PI)) * 2.0 / 3.0
    ret += (150.0 * math.sin(x / 12.0 * PI) + 300.0 * math.sin(x / 30.0 * PI)) * 2.0 / 3.0
    return ret


def wgs84_to_gcj02(lng, lat):
    if _out_of_china(lng, lat):
        return lng, lat
    dlat = _transform_lat(lng - 105.0, lat - 35.0)
    dlng = _transform_lng(lng - 105.0, lat - 35.0)
    radlat = lat / 180.0 * PI
    magic = math.sin(radlat)
    magic = 1.0 - EE * magic * magic
    sqrtmagic = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((AXIS * (1.0 - EE)) / (magic * sqrtmagic) * PI)
    dlng = (dlng * 180.0) / (AXIS / sqrtmagic * math.cos(radlat) * PI)
    return lng + dlng, lat + dlat


def gcj02_to_wgs84(lng, lat):
    if _out_of_china(lng, lat):
        return lng, lat
    w_lng, w_lat = lng, lat
    for _ in range(3):
        g_lng, g_lat = wgs84_to_gcj02(w_lng, w_lat)
        w_lng += lng - g_lng
        w_lat += lat - g_lat
    return w_lng, w_lat


# ---------------------------------------------------------------------------
# Networking + Caching
# ---------------------------------------------------------------------------
def fetch_json(url, cache_name, throttle=0.15, *, cache_dir=None, validate=None):
    cache_dir = CACHE_DIR if cache_dir is None else cache_dir
    os.makedirs(cache_dir, exist_ok=True)
    cache_path = os.path.join(cache_dir, cache_name)
    if os.path.exists(cache_path):
        try:
            with open(cache_path, "r", encoding="utf-8-sig") as f:
                data = json.load(f)
            if validate:
                validate(data)
            return data
        except ValueError:
            # Refetch a damaged entry without discarding the rest of the cache.
            pass

    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) LifelongJourney/1.0",
        "Accept": "application/json",
    }
    last_err = None
    for attempt in range(3):
        if throttle > 0:
            time.sleep(throttle)
        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                raw = resp.read().decode("utf-8-sig")
                data = json.loads(raw)
                if validate:
                    validate(data)
                with tempfile.TemporaryDirectory(dir=cache_dir) as tmp:
                    tmp_path = os.path.join(tmp, "download.json")
                    with open(tmp_path, "w", encoding="utf-8") as f:
                        f.write(raw)
                    os.replace(tmp_path, cache_path)
                return data
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError) as err:
            last_err = err
            if isinstance(err, urllib.error.HTTPError) and err.code == 404:
                raise
            time.sleep(0.6 * (attempt + 1))
    raise RuntimeError(f"Failed to fetch {url}: {last_err}")


# ---------------------------------------------------------------------------
# Geometry Simplification & Cleaning
# ---------------------------------------------------------------------------
def _point_seg_dist_sq(p, a, b):
    x, y = p
    x1, y1 = a
    x2, y2 = b
    dx = x2 - x1
    dy = y2 - y1
    if dx == 0.0 and dy == 0.0:
        return (x - x1) ** 2 + (y - y1) ** 2
    t = ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)
    if t < 0.0:
        t = 0.0
    elif t > 1.0:
        t = 1.0
    px = x1 + t * dx
    py = y1 + t * dy
    return (x - px) ** 2 + (y - py) ** 2


def dp_open(pts, tol_sq):
    n = len(pts)
    if n <= 2:
        return pts
    keep = [False] * n
    keep[0] = True
    keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        max_d = -1.0
        idx = -1
        a = pts[i]
        b = pts[j]
        for k in range(i + 1, j):
            d = _point_seg_dist_sq(pts[k], a, b)
            if d > max_d:
                max_d = d
                idx = k
        if max_d > tol_sq and idx != -1:
            keep[idx] = True
            stack.append((i, idx))
            stack.append((idx, j))
    return [pts[i] for i in range(n) if keep[i]]


def ring_area(ring):
    if len(ring) < 3:
        return 0.0
    s = 0.0
    n = len(ring)
    for i in range(n - 1):
        s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
    if ring[0] != ring[-1]:
        s += ring[-1][0] * ring[0][1] - ring[0][0] * ring[-1][1]
    return abs(s) * 0.5


def simplify_ring(coords, tol, decimals, convert_gcj=False):
    pts = []
    for pt in coords:
        lng, lat = float(pt[0]), float(pt[1])
        if convert_gcj:
            lng, lat = gcj02_to_wgs84(lng, lat)
        pts.append((lng, lat))

    if len(pts) < 3:
        return None
    if pts[0] != pts[-1]:
        pts.append(pts[0])

    if tol > 0 and len(pts) > 8:
        tol_sq = tol * tol
        mid = len(pts) // 2
        part1 = dp_open(pts[: mid + 1], tol_sq)
        part2 = dp_open(pts[mid:], tol_sq)
        pts = part1[:-1] + part2

    rounded = []
    for lng, lat in pts:
        r = [round(lng, decimals), round(lat, decimals)]
        if not rounded or rounded[-1] != r:
            rounded.append(r)

    if len(rounded) >= 2 and rounded[0] != rounded[-1]:
        rounded.append(list(rounded[0]))

    if len(rounded) < 4:
        return None
    return rounded


def normalize_geometry(geom, tol, decimals, min_area, convert_gcj=False):
    if not geom or not geom.get("coordinates"):
        return []
    gtype = geom["type"]
    raw_polys = geom["coordinates"] if gtype == "MultiPolygon" else [geom["coordinates"]]

    polys_with_area = []
    for poly in raw_polys:
        if not poly:
            continue
        outer = simplify_ring(poly[0], tol, decimals, convert_gcj)
        if not outer:
            continue
        area = ring_area(outer)
        rings = [outer]
        for hole in poly[1:]:
            h = simplify_ring(hole, tol, decimals, convert_gcj)
            if h and ring_area(h) >= min_area:
                rings.append(h)
        polys_with_area.append((area, rings))

    if not polys_with_area:
        return []

    # Sort largest first; always retain at least the largest polygon
    polys_with_area.sort(key=lambda x: x[0], reverse=True)
    kept = [polys_with_area[0][1]]
    for area, rings in polys_with_area[1:]:
        if area >= min_area:
            kept.append(rings)
    return kept


def compute_bbox_and_center(polys, prop_center=None, convert_gcj=False):
    min_lng = 180.0
    min_lat = 90.0
    max_lng = -180.0
    max_lat = -90.0
    for poly in polys:
        for lng, lat in poly[0]:
            if lng < min_lng:
                min_lng = lng
            if lng > max_lng:
                max_lng = lng
            if lat < min_lat:
                min_lat = lat
            if lat > max_lat:
                max_lat = lat
    if prop_center and len(prop_center) >= 2:
        clng, clat = float(prop_center[0]), float(prop_center[1])
        if convert_gcj:
            clng, clat = gcj02_to_wgs84(clng, clat)
        return [min_lng, min_lat, max_lng, max_lat], [round(clat, 4), round(clng, 4)]
    return (
        [min_lng, min_lat, max_lng, max_lat],
        [round((min_lat + max_lat) * 0.5, 4), round((min_lng + max_lng) * 0.5, 4)],
    )


# ---------------------------------------------------------------------------
# China Build (DataV GeoAtlas)
# ---------------------------------------------------------------------------
def build_china_cities(*, fetch=fetch_json, national=None):
    if national is None:
        print("Fetching China top-level provinces from DataV GeoAtlas...")
        national = fetch(f"{DATAV_BASE}/100000_full.json", "datav_100000_full.json", throttle=0.1)
    out = []

    for feat in national.get("features", []):
        props = feat.get("properties") or {}
        adcode = str(props.get("adcode") or "").strip()
        prov_name = (props.get("name") or "").strip()
        if not adcode or not prov_name:
            continue

        # Municipalities & SARs/Taiwan -> fetch exact province/region boundary
        if adcode in MUNICIPALITIES:
            sub_fc = fetch(f"{DATAV_BASE}/{adcode}.json", f"datav_{adcode}.json", throttle=0.15)
            f0 = sub_fc["features"][0]
            p0 = f0.get("properties") or {}
            polys = normalize_geometry(f0.get("geometry"), tol=0.007, decimals=3, min_area=0.001, convert_gcj=True)
            if polys:
                bbox, ct = compute_bbox_and_center(polys, p0.get("centroid") or p0.get("center"), convert_gcj=True)
                out.append({
                    "a": adcode,
                    "n": prov_name,
                    "p": prov_name,
                    "c": "中国",
                    "ct": ct,
                    "b": bbox,
                    "g": polys,
                })
            continue

        if adcode in SPECIAL_REGIONS:
            n_lbl, p_lbl, c_lbl = SPECIAL_REGIONS[adcode]
            sub_fc = fetch(f"{DATAV_BASE}/{adcode}.json", f"datav_{adcode}.json", throttle=0.15)
            f0 = sub_fc["features"][0]
            p0 = f0.get("properties") or {}
            # DataV GeoAtlas Taiwan geometry aligns cleanly when converted just like DataV HK/Macau
            polys = normalize_geometry(f0.get("geometry"), tol=0.005, decimals=3, min_area=0.0005, convert_gcj=True)
            if polys:
                bbox, ct = compute_bbox_and_center(polys, p0.get("centroid") or p0.get("center"), convert_gcj=True)
                out.append({
                    "a": adcode,
                    "n": n_lbl,
                    "p": p_lbl,
                    "c": c_lbl,
                    "ct": ct,
                    "b": bbox,
                    "g": polys,
                })
            continue

        # Standard provinces / autonomous regions -> fetch *_full.json cities
        try:
            prov_fc = fetch(f"{DATAV_BASE}/{adcode}_full.json", f"datav_{adcode}_full.json", throttle=0.15)
        except urllib.error.HTTPError:
            prov_fc = fetch(f"{DATAV_BASE}/{adcode}.json", f"datav_{adcode}.json", throttle=0.15)

        for sf in prov_fc.get("features", []):
            sp = sf.get("properties") or {}
            sub_code = str(sp.get("adcode") or "").strip()
            sub_name = (sp.get("name") or "").strip()
            if not sub_code or not sub_name:
                continue
            polys = normalize_geometry(sf.get("geometry"), tol=0.007, decimals=3, min_area=0.001, convert_gcj=True)
            if not polys:
                continue
            bbox, ct = compute_bbox_and_center(polys, sp.get("centroid") or sp.get("center"), convert_gcj=True)
            out.append({
                "a": sub_code,
                "n": sub_name,
                "p": prov_name,
                "c": "中国",
                "ct": ct,
                "b": bbox,
                "g": polys,
            })

    return out


# ---------------------------------------------------------------------------
# World Build (Natural Earth Admin-0 + Admin-1)
# ---------------------------------------------------------------------------
SKIP_ISO_A2 = {"CN", "HK", "MO", "TW"}
SKIP_ADM0_A3 = {"CHN", "HKG", "MAC", "TWN"}
ADM0_TO_ISO2 = {
    "FRA": "FR",
    "NOR": "NO",
    "SOM": "SO",
    "XKX": "XK",
    "CYP": "CY",
    "SSD": "SS",
    "SDS": "SS",
    "NCL": "NC",
    "ESH": "EH",
    "SML": "SO",
}


def _resolve_iso2(props, idx=None):
    iso2 = (props.get("ISO_A2") or props.get("iso_a2") or "").strip()
    if iso2 and iso2 != "-99":
        return iso2.upper()
    adm3 = (props.get("ADM0_A3") or props.get("adm0_a3") or props.get("SOV_A3") or "").strip().upper()
    if adm3 in ADM0_TO_ISO2:
        return ADM0_TO_ISO2[adm3]
    eh = (props.get("ISO_A2_EH") or "").strip()
    if eh and eh != "-99":
        return eh.upper()
    return ""


def _pick_country_zh(props, resolved_iso=""):
    iso2 = resolved_iso or (props.get("ISO_A2") or props.get("iso_a2") or "").strip()
    adm3 = (props.get("ADM0_A3") or props.get("adm0_a3") or "").strip()
    if iso2 in COUNTRY_ZH_OVERRIDES:
        return COUNTRY_ZH_OVERRIDES[iso2]
    if adm3 in COUNTRY_ZH_OVERRIDES:
        return COUNTRY_ZH_OVERRIDES[adm3]
    zh = trad_to_simp((props.get("NAME_ZH") or props.get("name_zh") or "").strip())
    en = (props.get("NAME") or props.get("ADMIN") or props.get("name") or "").strip()
    return zh or en or "未知国家"


def build_world_admin():
    print("Fetching Natural Earth 50m Admin-0 Countries...")
    admin0_fc = fetch_json(NE_ADMIN0_URL, "ne_50m_admin_0_countries.geojson", throttle=0.0)
    print("Fetching Natural Earth 10m Admin-1 States/Provinces...")
    admin1_fc = fetch_json(NE_ADMIN1_URL, "ne_10m_admin_1_states_provinces.geojson", throttle=0.0)

    country_name_by_code = {}
    countries = []
    for idx, feat in enumerate(admin0_fc.get("features", [])):
        props = feat.get("properties") or {}
        iso2 = _resolve_iso2(props, idx)
        adm3 = (props.get("ADM0_A3") or "").strip()
        if iso2 in SKIP_ISO_A2 or adm3 in SKIP_ADM0_A3:
            continue
        cname = _pick_country_zh(props, iso2)
        code = adm3 or iso2 or f"W0_{idx}"
        if adm3:
            country_name_by_code[adm3] = cname
        if iso2:
            country_name_by_code[iso2] = cname

        polys = normalize_geometry(feat.get("geometry"), tol=0.04, decimals=2, min_area=0.008, convert_gcj=False)
        if not polys:
            continue
        bbox, ct = compute_bbox_and_center(polys)
        countries.append({
            "a": code,
            "iso": iso2,
            "n": cname,
            "c": cname,
            "ct": ct,
            "b": bbox,
            "g": polys,
        })

    admin1 = []
    for idx, feat in enumerate(admin1_fc.get("features", [])):
        props = feat.get("properties") or {}
        iso2 = _resolve_iso2(props, idx)
        adm3 = (props.get("adm0_a3") or props.get("ADM0_A3") or "").strip()
        if iso2 in SKIP_ISO_A2 or adm3 in SKIP_ADM0_A3:
            continue
        cname = trad_to_simp(
            country_name_by_code.get(adm3)
            or country_name_by_code.get(iso2)
            or COUNTRY_ZH_OVERRIDES.get(iso2)
            or COUNTRY_ZH_OVERRIDES.get(adm3)
            or (props.get("admin") or "").strip()
            or "海外"
        )
        raw_rname = (props.get("name_zh") or "").strip() or (props.get("name") or props.get("name_en") or "").strip()
        rname = trad_to_simp(raw_rname)
        if not rname:
            continue
        code = (props.get("iso_3166_2") or props.get("adm1_code") or f"W1_{idx}").strip()
        polys = normalize_geometry(feat.get("geometry"), tol=0.055, decimals=2, min_area=0.01, convert_gcj=False)
        if not polys:
            continue
        bbox, ct = compute_bbox_and_center(polys)
        admin1.append({
            "a": code,
            "iso": iso2,
            "n": rname,
            "p": rname,
            "c": cname,
            "ct": ct,
            "b": bbox,
            "g": polys,
        })

    return {"countries": countries, "admin1": admin1}


# ---------------------------------------------------------------------------
# World Cities Build (GeoNames cities15000 + Curated Destinations)
# ---------------------------------------------------------------------------
CURATED_WORLD_CITIES = [
    # 俄罗斯 & 西伯利亚 & 蒙古
    ("RU", "伊尔库茨克", 52.2869, 104.3050, 620),
    ("RU", "贝加尔湖/奥利洪岛", 53.1950, 107.3450, 80),
    ("RU", "利斯特维扬卡", 51.8530, 104.8650, 80),
    ("RU", "斯柳江卡", 51.6620, 103.7060, 80),
    ("RU", "乌兰乌德", 51.8348, 107.5845, 440),
    ("RU", "赤塔", 52.0336, 113.5010, 350),
    ("RU", "符拉迪沃斯托克", 43.1155, 131.8855, 600),
    ("RU", "哈巴罗夫斯克", 48.4814, 135.0721, 610),
    ("RU", "莫斯科", 55.7558, 37.6173, 12600),
    ("RU", "圣彼得堡", 59.9343, 30.3351, 5400),
    ("RU", "新西伯利亚", 55.0084, 82.9357, 1600),
    ("RU", "叶卡捷琳堡", 56.8389, 60.6057, 1500),
    ("RU", "喀山", 55.7961, 49.1064, 1250),
    ("RU", "索契", 43.6028, 39.7342, 450),
    ("RU", "摩尔曼斯克", 68.9585, 33.0827, 290),
    ("MN", "乌兰巴托", 47.8864, 106.9057, 1400),

    # 中亚 & 高加索
    ("UZ", "塔什干", 41.2995, 69.2401, 2500),
    ("UZ", "撒马尔罕", 39.6542, 66.9597, 550),
    ("UZ", "布哈拉", 39.7681, 64.4556, 280),
    ("UZ", "希瓦", 41.3775, 60.3619, 120),
    ("KZ", "阿拉木图", 43.2220, 76.8512, 1900),
    ("KZ", "阿斯塔纳", 51.1694, 71.4491, 1100),
    ("KZ", "奇姆肯特", 42.3417, 69.5901, 1000),
    ("KG", "比什凯克", 42.8746, 74.5698, 1050),
    ("TJ", "杜尚别", 38.5598, 68.7870, 860),
    ("AZ", "巴库", 40.4093, 49.8671, 2300),
    ("GE", "第比利斯", 41.7151, 44.8271, 1150),
    ("AM", "埃里温", 40.1792, 44.4991, 1080),

    # 东亚 & 东南亚 & 南亚
    ("JP", "东京", 35.6762, 139.6503, 9700),
    ("JP", "横滨", 35.4437, 139.6380, 3700),
    ("JP", "大阪", 34.6937, 135.5023, 2750),
    ("JP", "京都", 35.0116, 135.7681, 1460),
    ("JP", "奈良", 34.6851, 135.8048, 360),
    ("JP", "名古屋", 35.1815, 136.9066, 2320),
    ("JP", "札幌", 43.0618, 141.3545, 1970),
    ("JP", "福冈", 33.5902, 130.4017, 1600),
    ("JP", "那霸/冲绳", 26.2124, 127.6809, 320),
    ("KR", "首尔", 37.5665, 126.9780, 9700),
    ("KR", "仁川", 37.4563, 126.7052, 2950),
    ("KR", "釜山", 35.1796, 129.0756, 3400),
    ("KR", "济州", 33.4996, 126.5312, 490),
    ("TH", "曼谷", 13.7563, 100.5018, 8300),
    ("TH", "清迈", 18.7883, 98.9853, 200),
    ("TH", "普吉岛", 7.8804, 98.3923, 120),
    ("SG", "新加坡", 1.3521, 103.8198, 5700),
    ("MY", "吉隆坡", 3.1390, 101.6869, 1800),
    ("MY", "槟城", 5.4141, 100.3288, 720),
    ("MY", "亚庇", 5.9804, 116.0735, 500),
    ("VN", "河内", 21.0285, 105.8542, 4200),
    ("VN", "胡志明市", 10.8231, 106.6297, 8900),
    ("VN", "岘港", 16.0544, 108.2022, 1100),
    ("VN", "芽庄", 12.2388, 109.1967, 420),
    ("KH", "金边", 11.5564, 104.9282, 2100),
    ("KH", "暹粒", 13.3633, 103.8564, 240),
    ("LA", "万象", 17.9757, 102.6331, 820),
    ("LA", "琅勃拉邦", 19.8833, 102.1386, 100),
    ("ID", "雅加达", -6.2088, 106.8456, 10500),
    ("ID", "巴厘岛", -8.4095, 115.1889, 500),
    ("PH", "马尼拉", 14.5995, 120.9842, 1800),
    ("IN", "新德里", 28.6139, 77.2090, 11000),
    ("IN", "孟买", 19.0760, 72.8777, 12500),
    ("NP", "加德满都", 27.7172, 85.3240, 1400),
    ("LK", "科伦坡", 6.9271, 79.8612, 750),

    # 中东
    ("AE", "迪拜", 25.2048, 55.2708, 3400),
    ("AE", "阿布扎比", 24.4539, 54.3773, 1500),
    ("QA", "多哈", 25.2854, 51.5310, 1180),
    ("SA", "利雅得", 24.7136, 46.6753, 7000),
    ("TR", "伊斯坦布尔", 41.0082, 28.9784, 15400),
    ("TR", "安卡拉", 39.9334, 32.8597, 5100),
    ("TR", "卡帕多奇亚", 38.6431, 34.8289, 120),
    ("IR", "德黑兰", 35.6892, 51.3890, 8700),

    # 欧洲
    ("GB", "伦敦", 51.5072, -0.1276, 8980),
    ("GB", "爱丁堡", 55.9533, -3.1883, 520),
    ("GB", "曼彻斯特", 53.4808, -2.2426, 550),
    ("GB", "牛津", 51.7520, -1.2577, 160),
    ("GB", "剑桥", 52.2053, 0.1218, 145),
    ("IE", "都柏林", 53.3498, -6.2603, 1170),
    ("FR", "巴黎", 48.8566, 2.3522, 2160),
    ("FR", "里昂", 45.7640, 4.8357, 520),
    ("FR", "马赛", 43.2965, 5.3698, 870),
    ("FR", "尼斯", 43.7102, 7.2620, 340),
    ("FR", "斯特拉斯堡", 48.5734, 7.7521, 290),
    ("IT", "米兰", 45.4642, 9.1900, 1400),
    ("IT", "科莫", 45.8081, 9.0852, 85),
    ("IT", "都灵", 45.0703, 7.6869, 870),
    ("IT", "威尼斯", 45.4408, 12.3155, 260),
    ("IT", "维罗纳", 45.4384, 10.9916, 260),
    ("IT", "博洛尼亚", 44.4949, 11.3426, 390),
    ("IT", "佛罗伦萨", 43.7696, 11.2558, 380),
    ("IT", "比萨", 43.7228, 10.4017, 90),
    ("IT", "罗马", 41.9028, 12.4964, 2870),
    ("IT", "那不勒斯", 40.8518, 14.2681, 960),
    ("CH", "苏黎世", 47.3769, 8.5417, 420),
    ("CH", "日内瓦", 46.2044, 6.1432, 200),
    ("CH", "卢塞恩", 47.0502, 8.3093, 82),
    ("CH", "因特拉肯", 46.6863, 7.8632, 80),
    ("CH", "伯尔尼", 46.9480, 7.4474, 135),
    ("CH", "巴塞尔", 47.5596, 7.5886, 175),
    ("DE", "柏林", 52.5200, 13.4050, 3670),
    ("DE", "慕尼黑", 48.1351, 11.5820, 1490),
    ("DE", "法兰克福", 50.1109, 8.6821, 760),
    ("DE", "汉堡", 53.5511, 9.9937, 1850),
    ("DE", "科隆", 50.9375, 6.9603, 1080),
    ("DE", "斯图加特", 48.7758, 9.1829, 635),
    ("AT", "维也纳", 48.2082, 16.3738, 1920),
    ("AT", "萨尔茨堡", 47.8095, 13.0550, 155),
    ("AT", "因斯布鲁克", 47.2692, 11.4041, 132),
    ("NL", "阿姆斯特丹", 52.3676, 4.9041, 870),
    ("NL", "鹿特丹", 51.9244, 4.4777, 650),
    ("BE", "布鲁塞尔", 50.8503, 4.3517, 1210),
    ("BE", "布鲁日", 51.2093, 3.2247, 118),
    ("ES", "马德里", 40.4168, -3.7038, 3260),
    ("ES", "巴塞罗那", 41.3874, 2.1686, 1620),
    ("ES", "塞维利亚", 37.3891, -5.9845, 690),
    ("ES", "格拉纳达", 37.1773, -3.5986, 232),
    ("PT", "里斯本", 38.7223, -9.1393, 545),
    ("PT", "波尔图", 41.1579, -8.6291, 238),
    ("CZ", "布拉格", 50.0755, 14.4378, 1330),
    ("HU", "布达佩斯", 47.4979, 19.0402, 1750),
    ("PL", "华沙", 52.2297, 21.0122, 1790),
    ("PL", "克拉科夫", 50.0647, 19.9450, 780),
    ("GR", "雅典", 37.9838, 23.7275, 665),
    ("GR", "圣托里尼", 36.3932, 25.4615, 80),
    ("DK", "哥本哈根", 55.6761, 12.5683, 638),
    ("SE", "斯德哥尔摩", 59.3293, 18.0686, 975),
    ("NO", "奥斯陆", 59.9139, 10.7522, 695),
    ("NO", "卑尔根", 60.3913, 5.3221, 285),
    ("FI", "赫尔辛基", 60.1699, 24.9384, 656),
    ("FI", "罗瓦涅米", 66.5039, 25.7294, 80),
    ("IS", "雷克雅未克", 64.1466, -21.9426, 135),
    ("RS", "贝尔格莱德", 44.7866, 20.4489, 1380),
    ("HR", "杜布罗夫尼克", 42.6507, 18.0944, 43),
    ("SI", "卢布尔雅那", 46.0569, 14.5058, 295),

    # 美洲 / 大洋洲 / 非洲
    ("US", "纽约", 40.7128, -74.0060, 8800),
    ("US", "波士顿", 42.3601, -71.0589, 690),
    ("US", "华盛顿", 38.9072, -77.0369, 710),
    ("US", "芝加哥", 41.8781, -87.6298, 2740),
    ("US", "旧金山", 37.7749, -122.4194, 875),
    ("US", "洛杉矶", 34.0522, -118.2437, 3900),
    ("US", "西雅图", 47.6062, -122.3321, 740),
    ("US", "拉斯维加斯", 36.1699, -115.1398, 650),
    ("US", "迈阿密", 25.7617, -80.1918, 460),
    ("US", "火奴鲁鲁", 21.3069, -157.8583, 350),
    ("CA", "多伦多", 43.6532, -79.3832, 2790),
    ("CA", "温哥华", 49.2827, -123.1207, 675),
    ("CA", "蒙特利尔", 45.5017, -73.5673, 1780),
    ("CA", "班夫", 51.1784, -115.5708, 80),
    ("MX", "墨西哥城", 19.4326, -99.1332, 9200),
    ("AU", "悉尼", -33.8688, 151.2093, 5300),
    ("AU", "墨尔本", -37.8136, 144.9631, 5000),
    ("AU", "布里斯班", -27.4698, 153.0251, 2500),
    ("AU", "珀斯", -31.9505, 115.8605, 2100),
    ("NZ", "奥克兰", -36.8485, 174.7633, 1650),
    ("NZ", "皇后镇", -45.0312, 168.6626, 80),
    ("EG", "开罗", 30.0444, 31.2357, 9900),
    ("MA", "卡萨布兰卡", 33.5731, -7.5898, 3360),
    ("KE", "内罗毕", -1.2921, 36.8219, 4400),
    ("ZA", "开普敦", -33.9249, 18.4241, 4600),
    ("BR", "里约热内卢", -22.9068, -43.1729, 6750),
    ("AR", "布宜诺斯艾利斯", -34.6037, -58.3816, 3075),
]

_CJK_RE = re.compile(r"^[\u4e00-\u9fff·\-]+$")


def _approx_km(lat1, lng1, lat2, lng2):
    cos_lat = math.cos(math.radians((lat1 + lat2) * 0.5))
    return math.hypot((lat2 - lat1) * 111.32, (lng2 - lng1) * 111.32 * cos_lat)


def _pick_city_zh(raw_alts, fallback_name):
    if not raw_alts:
        return fallback_name
    cands = []
    seen = set()
    for alt in raw_alts.split(","):
        s = alt.strip()
        if not s or len(s) < 2 or not _CJK_RE.match(s):
            continue
        simp = trad_to_simp(s)
        if simp not in seen:
            seen.add(simp)
            cands.append(simp)
    if not cands:
        return fallback_name
    no_suffix = [c for c in cands if not c.endswith(("市", "县")) and len(c) >= 2]
    pool = no_suffix if no_suffix else cands
    pool.sort(key=len)
    return pool[0]


def fetch_bytes(url, cache_name):
    os.makedirs(CACHE_DIR, exist_ok=True)
    cache_path = os.path.join(CACHE_DIR, cache_name)
    if os.path.exists(cache_path):
        with open(cache_path, "rb") as f:
            return f.read()
    headers = {"User-Agent": "Mozilla/5.0 LifelongJourney/1.0"}
    last_err = None
    for attempt in range(3):
        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = resp.read()
                with open(cache_path, "wb") as f:
                    f.write(data)
                return data
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError) as err:
            last_err = err
            time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"Failed to fetch {url}: {last_err}")


def build_world_cities():
    print("Fetching GeoNames cities15000.zip...")
    zbytes = fetch_bytes(GEONAMES_CITIES_URL, "geonames_cities15000.zip")
    zf = zipfile.ZipFile(io.BytesIO(zbytes))
    lines = zf.read("cities15000.txt").decode("utf-8").splitlines()

    curated_by_iso = {}
    for iso, cname, clat, clng, cpopk in CURATED_WORLD_CITIES:
        curated_by_iso.setdefault(iso, []).append([cname, clat, clng, cpopk, False])

    by_iso = {}
    for ln in lines:
        cols = ln.split("\t")
        if len(cols) < 15:
            continue
        cc = cols[8].strip().upper()
        if not cc or cc in SKIP_ISO_A2:
            continue
        fcode = cols[7].strip().upper()
        if fcode == "PPLX":
            continue
        try:
            lat = float(cols[4])
            lng = float(cols[5])
            pop = int(cols[14] or 0)
        except ValueError:
            continue

        pop_k = int(round(pop / 1000.0))
        name = _pick_city_zh(cols[3], cols[1].strip())

        for cur in curated_by_iso.get(cc, ()):
            if _approx_km(lat, lng, cur[1], cur[2]) <= 12.0:
                name = cur[0]
                pop_k = max(pop_k, cur[3])
                cur[4] = True
                break

        item = [name, round(lat, 3), round(lng, 3)]
        if pop_k >= 50:
            item.append(pop_k)
        by_iso.setdefault(cc, []).append(item)

    # Append curated scenic / small-population cities absent from cities15000
    for cc, cur_list in curated_by_iso.items():
        for cname, clat, clng, cpopk, matched in cur_list:
            if not matched:
                item = [cname, round(clat, 3), round(clng, 3), max(50, cpopk)]
                by_iso.setdefault(cc, []).append(item)

    return by_iso


# ---------------------------------------------------------------------------
# Point-in-Polygon Sanity Verification
# ---------------------------------------------------------------------------
def _point_in_ring(lng, lat, ring):
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if ((yi > lat) != (yj > lat)) and (lng < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def _point_in_polys(lng, lat, polys):
    for poly in polys:
        if not _point_in_ring(lng, lat, poly[0]):
            continue
        in_hole = False
        for hole in poly[1:]:
            if _point_in_ring(lng, lat, hole):
                in_hole = True
                break
        if not in_hole:
            return True
    return False


def _match_test_city(lat, lng, item, world_cities):
    iso = (item.get("iso") or "").upper()
    cands = world_cities.get(iso, [])
    best_in = None
    best_in_w = float("inf")
    best_near = None
    best_near_w = float("inf")
    for c in cands:
        cname, clat, clng = c[0], c[1], c[2]
        popk = c[3] if len(c) > 3 else 15
        d = _approx_km(lat, lng, clat, clng)
        if d > 45.0:
            continue
        scale = min(1.45, 1.0 + 0.14 * math.log10(max(1.0, popk / 15.0)))
        w = d / scale
        if _point_in_polys(clng, clat, item["g"]):
            if w < best_in_w:
                best_in_w = w
                best_in = cname
        elif d <= 25.0 and w < best_near_w:
            best_near_w = w
            best_near = cname
    return best_in or best_near or (item["n"] + "（其他）")


def _match_test_point(lat, lng, cn_list, world_data, world_cities):
    for item in cn_list:
        min_x, min_y, max_x, max_y = item["b"]
        if min_x <= lng <= max_x and min_y <= lat <= max_y:
            if _point_in_polys(lng, lat, item["g"]):
                return f"CN: {item['c']} / {item['p']} / {item['n']} ({item['a']})"
    for item in world_data["admin1"]:
        min_x, min_y, max_x, max_y = item["b"]
        if min_x <= lng <= max_x and min_y <= lat <= max_y:
            if _point_in_polys(lng, lat, item["g"]):
                city = _match_test_city(lat, lng, item, world_cities)
                return f"W1[{item.get('iso')}]: {item['c']} / {item['p']} -> {city} ({item['a']})"
    for item in world_data["countries"]:
        min_x, min_y, max_x, max_y = item["b"]
        if min_x <= lng <= max_x and min_y <= lat <= max_y:
            if _point_in_polys(lng, lat, item["g"]):
                city = _match_test_city(lat, lng, item, world_cities)
                return f"W0[{item.get('iso')}]: {item['c']} -> {city} ({item['a']})"
    return "NONE"


def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    cn_cities = build_china_cities()
    cn_path = os.path.join(DATA_DIR, "cn-cities-poly.js")
    with open(cn_path, "w", encoding="utf-8") as f:
        f.write("// Generated by scripts/build_boundaries.py — Alibaba DataV GeoAtlas (WGS-84)\n")
        f.write("window.FP_CN_CITIES_POLY = ")
        json.dump(cn_cities, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")

    world_data = build_world_admin()
    world_path = os.path.join(DATA_DIR, "world-admin-poly.js")
    with open(world_path, "w", encoding="utf-8") as f:
        f.write("// Generated by scripts/build_boundaries.py — Natural Earth Admin-0 & Admin-1 (WGS-84)\n")
        f.write("window.FP_WORLD_ADMIN_POLY = ")
        json.dump(world_data, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")

    world_cities = build_world_cities()
    cities_path = os.path.join(DATA_DIR, "world-cities.js")
    with open(cities_path, "w", encoding="utf-8") as f:
        f.write("// Generated by scripts/build_boundaries.py — GeoNames cities15000 + curated destinations\n")
        f.write("window.FP_WORLD_CITIES = ")
        json.dump(world_cities, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")

    cn_kb = os.path.getsize(cn_path) / 1024.0
    world_kb = os.path.getsize(world_path) / 1024.0
    cities_kb = os.path.getsize(cities_path) / 1024.0
    city_total = sum(len(v) for v in world_cities.values())
    total_mb = (cn_kb + world_kb + cities_kb) / 1024.0
    print(f"\nBuilt cn-cities-poly.js: {len(cn_cities)} features, {cn_kb:.1f} KB")
    print(f"Built world-admin-poly.js: {len(world_data['countries'])} countries, {len(world_data['admin1'])} admin1, {world_kb:.1f} KB")
    print(f"Built world-cities.js: {city_total} cities across {len(world_cities)} countries/territories, {cities_kb:.1f} KB")
    print(f"Combined bundle size: {total_mb:.2f} MB")

    tests = [
        ("济源(河南直辖)", 35.0870, 112.5730),
        ("仙桃(湖北直辖)", 30.3620, 113.4540),
        ("琼海(海南直辖)", 19.2460, 110.4660),
        ("石河子(新疆兵团)", 44.3060, 86.0800),
        ("伊尔库茨克", 52.2869, 104.3050),
        ("奥利洪岛(贝加尔湖)", 53.1950, 107.3450),
        ("利斯特维扬卡", 51.8530, 104.8650),
        ("塔什干", 41.2995, 69.2401),
        ("撒马尔罕", 39.6542, 66.9597),
        ("布哈拉", 39.7681, 64.4556),
        ("希瓦", 41.3775, 60.3619),
        ("米兰", 45.4642, 9.1900),
        ("罗马", 41.9028, 12.4964),
        ("那不勒斯", 40.8518, 14.2681),
        ("巴黎", 48.8566, 2.3522),
    ]
    print("\nPoint-in-Polygon + Dual City Sanity Check (WGS-84):")
    for label, lat, lng in tests:
        res = _match_test_point(lat, lng, cn_cities, world_data, world_cities)
        print(f"  {label:18s} ({lat:.4f}, {lng:.4f}) -> {res}")


if __name__ == "__main__":
    main()
