"""Build bundled lossless post-2025 Vietnam administrative boundaries (NQ 202/2025/QH15 & NQ 1685/NQ-UBTVQH15)."""

from __future__ import annotations

import concurrent.futures
import gzip
import json
import urllib.request
from pathlib import Path
from typing import Any

REPO_RAW = "https://raw.githubusercontent.com/thanglequoc/vietnamese-provinces-database/master"
REPO_API = "https://api.github.com/repos/thanglequoc/vietnamese-provinces-database/contents/json/geojson"

OUT_DIR = Path(__file__).resolve().parents[1] / "app" / "data" / "boundaries"

# Canonical post-2025 metadata strictly aligned with Nghị quyết 202/2025/QH15 (effective 01/07/2025)
# Corrects upstream typo where Quảng Ninh (22), Bắc Ninh (24), Đồng Nai (75) were labeled "Thành phố".
PROVINCE_OFFICIAL_META: dict[str, dict[str, Any]] = {
    "01": {"canonical": "Hà Nội", "display": "Thành phố Hà Nội", "level": "Thành phố trực thuộc trung ương", "merged_from": ["Thành phố Hà Nội"]},
    "04": {"canonical": "Cao Bằng", "display": "Tỉnh Cao Bằng", "level": "Tỉnh", "merged_from": ["Tỉnh Cao Bằng"]},
    "08": {"canonical": "Tuyên Quang", "display": "Tỉnh Tuyên Quang", "level": "Tỉnh", "merged_from": ["Tỉnh Tuyên Quang", "Tỉnh Hà Giang"]},
    "11": {"canonical": "Điện Biên", "display": "Tỉnh Điện Biên", "level": "Tỉnh", "merged_from": ["Tỉnh Điện Biên"]},
    "12": {"canonical": "Lai Châu", "display": "Tỉnh Lai Châu", "level": "Tỉnh", "merged_from": ["Tỉnh Lai Châu"]},
    "14": {"canonical": "Sơn La", "display": "Tỉnh Sơn La", "level": "Tỉnh", "merged_from": ["Tỉnh Sơn La"]},
    "15": {"canonical": "Lào Cai", "display": "Tỉnh Lào Cai", "level": "Tỉnh", "merged_from": ["Tỉnh Lào Cai", "Tỉnh Yên Bái"]},
    "19": {"canonical": "Thái Nguyên", "display": "Tỉnh Thái Nguyên", "level": "Tỉnh", "merged_from": ["Tỉnh Thái Nguyên", "Tỉnh Bắc Kạn"]},
    "20": {"canonical": "Lạng Sơn", "display": "Tỉnh Lạng Sơn", "level": "Tỉnh", "merged_from": ["Tỉnh Lạng Sơn"]},
    "22": {"canonical": "Quảng Ninh", "display": "Tỉnh Quảng Ninh", "level": "Tỉnh", "merged_from": ["Tỉnh Quảng Ninh"]},
    "24": {"canonical": "Bắc Ninh", "display": "Tỉnh Bắc Ninh", "level": "Tỉnh", "merged_from": ["Tỉnh Bắc Ninh", "Tỉnh Bắc Giang"]},
    "25": {"canonical": "Phú Thọ", "display": "Tỉnh Phú Thọ", "level": "Tỉnh", "merged_from": ["Tỉnh Phú Thọ", "Tỉnh Vĩnh Phúc", "Tỉnh Hòa Bình"]},
    "31": {"canonical": "Hải Phòng", "display": "Thành phố Hải Phòng", "level": "Thành phố trực thuộc trung ương", "merged_from": ["Thành phố Hải Phòng", "Tỉnh Hải Dương"]},
    "33": {"canonical": "Hưng Yên", "display": "Tỉnh Hưng Yên", "level": "Tỉnh", "merged_from": ["Tỉnh Hưng Yên", "Tỉnh Thái Bình"]},
    "37": {"canonical": "Ninh Bình", "display": "Tỉnh Ninh Bình", "level": "Tỉnh", "merged_from": ["Tỉnh Ninh Bình", "Tỉnh Hà Nam", "Tỉnh Nam Định"]},
    "38": {"canonical": "Thanh Hóa", "display": "Tỉnh Thanh Hóa", "level": "Tỉnh", "merged_from": ["Tỉnh Thanh Hóa"]},
    "40": {"canonical": "Nghệ An", "display": "Tỉnh Nghệ An", "level": "Tỉnh", "merged_from": ["Tỉnh Nghệ An"]},
    "42": {"canonical": "Hà Tĩnh", "display": "Tỉnh Hà Tĩnh", "level": "Tỉnh", "merged_from": ["Tỉnh Hà Tĩnh"]},
    "44": {"canonical": "Quảng Trị", "display": "Tỉnh Quảng Trị", "level": "Tỉnh", "merged_from": ["Tỉnh Quảng Trị", "Tỉnh Quảng Bình"]},
    "46": {"canonical": "Huế", "display": "Thành phố Huế", "level": "Thành phố trực thuộc trung ương", "merged_from": ["Thành phố Huế"]},
    "48": {"canonical": "Đà Nẵng", "display": "Thành phố Đà Nẵng", "level": "Thành phố trực thuộc trung ương", "merged_from": ["Thành phố Đà Nẵng", "Tỉnh Quảng Nam"]},
    "51": {"canonical": "Quảng Ngãi", "display": "Tỉnh Quảng Ngãi", "level": "Tỉnh", "merged_from": ["Tỉnh Quảng Ngãi", "Tỉnh Kon Tum"]},
    "52": {"canonical": "Gia Lai", "display": "Tỉnh Gia Lai", "level": "Tỉnh", "merged_from": ["Tỉnh Gia Lai", "Tỉnh Bình Định"]},
    "56": {"canonical": "Khánh Hòa", "display": "Tỉnh Khánh Hòa", "level": "Tỉnh", "merged_from": ["Tỉnh Khánh Hòa", "Tỉnh Ninh Thuận"]},
    "66": {"canonical": "Đắk Lắk", "display": "Tỉnh Đắk Lắk", "level": "Tỉnh", "merged_from": ["Tỉnh Đắk Lắk", "Tỉnh Phú Yên"]},
    "68": {"canonical": "Lâm Đồng", "display": "Tỉnh Lâm Đồng", "level": "Tỉnh", "merged_from": ["Tỉnh Lâm Đồng", "Tỉnh Đắk Nông", "Tỉnh Bình Thuận"]},
    "75": {"canonical": "Đồng Nai", "display": "Tỉnh Đồng Nai", "level": "Tỉnh", "merged_from": ["Tỉnh Đồng Nai", "Tỉnh Bình Phước"]},
    "79": {"canonical": "TP. Hồ Chí Minh", "display": "Thành phố Hồ Chí Minh", "level": "Thành phố trực thuộc trung ương", "merged_from": ["Thành phố Hồ Chí Minh", "Tỉnh Bình Dương", "Tỉnh Bà Rịa - Vũng Tàu"]},
    "80": {"canonical": "Tây Ninh", "display": "Tỉnh Tây Ninh", "level": "Tỉnh", "merged_from": ["Tỉnh Tây Ninh", "Tỉnh Long An"]},
    "82": {"canonical": "Đồng Tháp", "display": "Tỉnh Đồng Tháp", "level": "Tỉnh", "merged_from": ["Tỉnh Đồng Tháp", "Tỉnh Tiền Giang"]},
    "86": {"canonical": "Vĩnh Long", "display": "Tỉnh Vĩnh Long", "level": "Tỉnh", "merged_from": ["Tỉnh Vĩnh Long", "Tỉnh Bến Tre", "Tỉnh Trà Vinh"]},
    "91": {"canonical": "An Giang", "display": "Tỉnh An Giang", "level": "Tỉnh", "merged_from": ["Tỉnh An Giang", "Tỉnh Kiên Giang"]},
    "92": {"canonical": "Cần Thơ", "display": "Thành phố Cần Thơ", "level": "Thành phố trực thuộc trung ương", "merged_from": ["Thành phố Cần Thơ", "Tỉnh Sóc Trăng", "Tỉnh Hậu Giang"]},
    "96": {"canonical": "Cà Mau", "display": "Tỉnh Cà Mau", "level": "Tỉnh", "merged_from": ["Tỉnh Cà Mau", "Tỉnh Bạc Liêu"]},
}


def _ring_bbox(ring: list[list[float]]) -> list[float]:
    lngs = [p[0] for p in ring]
    lats = [p[1] for p in ring]
    return [min(lngs), min(lats), max(lngs), max(lats)]


def _polygon_area_approx(ring: list[list[float]]) -> float:
    # Shoelace area in deg^2 just for picking primary mainland polygon
    area = 0.0
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i][0], ring[i][1]
        x2, y2 = ring[(i + 1) % n][0], ring[(i + 1) % n][1]
        area += x1 * y2 - x2 * y1
    return abs(area) * 0.5


def _compute_bboxes(geometry: dict[str, Any]) -> tuple[list[float], list[float]]:
    gtype = geometry.get("type")
    coords = geometry.get("coordinates") or []
    if gtype == "Polygon":
        polys = [coords]
    elif gtype == "MultiPolygon":
        polys = coords
    else:
        return [0.0, 0.0, 0.0, 0.0], [0.0, 0.0, 0.0, 0.0]

    part_infos = []
    for poly in polys:
        if not poly or not poly[0]:
            continue
        outer = poly[0]
        part_infos.append((_polygon_area_approx(outer), _ring_bbox(outer)))

    if not part_infos:
        return [0.0, 0.0, 0.0, 0.0], [0.0, 0.0, 0.0, 0.0]

    full_bbox = [
        round(min(b[0] for _, b in part_infos), 6),
        round(min(b[1] for _, b in part_infos), 6),
        round(max(b[2] for _, b in part_infos), 6),
        round(max(b[3] for _, b in part_infos), 6),
    ]

    # Pick primary polygon (largest area) and include nearby coastal parts within 0.45 deg
    _, main_bbox = max(part_infos, key=lambda item: item[0])
    near_bboxes = [
        b
        for _, b in part_infos
        if not (
            b[2] < main_bbox[0] - 0.45
            or b[0] > main_bbox[2] + 0.45
            or b[3] < main_bbox[1] - 0.45
            or b[1] > main_bbox[3] + 0.45
        )
    ]
    focus_src = near_bboxes or [main_bbox]
    focus_bbox = [
        round(min(b[0] for b in focus_src), 6),
        round(min(b[1] for b in focus_src), 6),
        round(max(b[2] for b in focus_src), 6),
        round(max(b[3] for b in focus_src), 6),
    ]
    return full_bbox, focus_bbox


def _fetch_json(url: str) -> Any:
    req = urllib.request.Request(url, headers={"User-Agent": "road-damage-gis-boundary-builder"})
    with urllib.request.urlopen(req, timeout=45) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    dirs = [d["name"] for d in _fetch_json(REPO_API) if d.get("type") == "dir"]
    print(f"Found {len(dirs)} province boundary folders.")

    def _load_province(folder: str) -> tuple[str, dict[str, Any]]:
        url = f"{REPO_RAW}/json/geojson/{folder}/{folder}.geojson"
        gj = _fetch_json(url)
        feat = gj["features"][0] if "features" in gj else gj
        props = feat.get("properties") or {}
        code = str(props.get("code") or folder.split("_")[0]).zfill(2)
        meta = PROVINCE_OFFICIAL_META[code]
        geometry = feat["geometry"]
        full_bbox, focus_bbox = _compute_bboxes(geometry)
        center = [
            round((focus_bbox[1] + focus_bbox[3]) / 2, 6),
            round((focus_bbox[0] + focus_bbox[2]) / 2, 6),
        ]
        authority = (
            f"Sở Xây dựng / Sở GTVT {meta['display']}"
            if meta["level"].startswith("Thành phố")
            else f"Sở Xây dựng / Sở GTVT {meta['display']}"
        )
        entry = {
            "code": code,
            "folder": folder,
            "province": meta["canonical"],
            "display_name": meta["display"],
            "administrative_level": meta["level"],
            "merged_from": meta["merged_from"],
            "area_km2": props.get("areaKm2"),
            "road_management_authority": authority,
            "bbox": focus_bbox,
            "full_bbox": full_bbox,
            "center": center,
            "geometry": geometry,
        }
        return meta["canonical"], entry

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        prov_results = list(ex.map(_load_province, dirs))

    provinces_map = dict(sorted(prov_results, key=lambda item: item[1]["code"]))

    prov_gz_path = OUT_DIR / "provinces_boundaries.json.gz"
    prov_bytes = json.dumps(provinces_map, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with gzip.open(prov_gz_path, "wb", compresslevel=9) as f:
        f.write(prov_bytes)
    print(f"Wrote {prov_gz_path} ({prov_gz_path.stat().st_size:,} bytes gzipped)")

    catalog = {
        k: {key: val for key, val in v.items() if key != "geometry"}
        for k, v in provinces_map.items()
    }
    catalog_path = OUT_DIR / "provinces_catalog.json"
    catalog_path.write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {catalog_path} ({catalog_path.stat().st_size:,} bytes)")

    # Fetch 168 wards of TP. Hồ Chí Minh (code 79)
    ward_items = _fetch_json(f"{REPO_API}/79_ho_chi_minh/wards")
    print(f"Fetching {len(ward_items)} ward GeoJSONs for TP. Hồ Chí Minh (79)...")

    def _load_ward(item: dict[str, Any]) -> dict[str, Any]:
        data = _fetch_json(item["download_url"])
        feat = data["features"][0] if "features" in data else data
        props = feat.get("properties") or {}
        geometry = feat["geometry"]
        full_bbox, focus_bbox = _compute_bboxes(geometry)
        return {
            "type": "Feature",
            "properties": {
                "code": str(props.get("code") or ""),
                "name": props.get("fullName") or props.get("name") or "",
                "short_name": props.get("name") or "",
                "province": "TP. Hồ Chí Minh",
                "area_km2": props.get("areaKm2"),
                "bbox": focus_bbox,
                "center": [
                    round((focus_bbox[1] + focus_bbox[3]) / 2, 6),
                    round((focus_bbox[0] + focus_bbox[2]) / 2, 6),
                ],
            },
            "geometry": geometry,
        }

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        ward_features = list(ex.map(_load_ward, ward_items))

    ward_features.sort(key=lambda f: f["properties"]["name"])
    hcm_wards_fc = {
        "type": "FeatureCollection",
        "province": "TP. Hồ Chí Minh",
        "display_name": "Thành phố Hồ Chí Minh",
        "total": len(ward_features),
        "features": ward_features,
    }
    wards_gz_path = OUT_DIR / "wards_79_ho_chi_minh.json.gz"
    with gzip.open(wards_gz_path, "wb", compresslevel=9) as f:
        f.write(json.dumps(hcm_wards_fc, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    print(f"Wrote {wards_gz_path} ({wards_gz_path.stat().st_size:,} bytes gzipped)")


if __name__ == "__main__":
    main()
