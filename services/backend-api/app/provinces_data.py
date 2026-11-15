"""Dữ liệu và tiện ích chuẩn hóa Tỉnh/Thành phố & Ranh giới GIS Việt Nam sau sáp nhập 2025 (NQ 202/2025/QH15 & NQ 1685/NQ-UBTVQH15)."""

from __future__ import annotations

import gzip
import json
from functools import lru_cache
from pathlib import Path
from typing import Any

BOUNDARIES_DIR = Path(__file__).resolve().parent / "data" / "boundaries"
PROVINCES_BOUNDARIES_GZ = BOUNDARIES_DIR / "provinces_boundaries.json.gz"
PROVINCES_CATALOG_JSON = BOUNDARIES_DIR / "provinces_catalog.json"
HCM_WARDS_BOUNDARIES_GZ = BOUNDARIES_DIR / "wards_79_ho_chi_minh.json.gz"

# Bảng ánh xạ chuẩn 63 tỉnh/thành cũ & biến thể tên -> 34 đơn vị hành chính cấp tỉnh mới (NQ 202/2025/QH15)
PROVINCE_ALIASES: dict[str, str] = {
    # 6 Thành phố trực thuộc Trung ương
    "hà nội": "Hà Nội",
    "ha noi": "Hà Nội",
    "tp hà nội": "Hà Nội",
    "tp. hà nội": "Hà Nội",
    "thành phố hà nội": "Hà Nội",
    "thanh pho ha noi": "Hà Nội",

    "hải phòng": "Hải Phòng",
    "hai phong": "Hải Phòng",
    "tp hải phòng": "Hải Phòng",
    "tp. hải phòng": "Hải Phòng",
    "thành phố hải phòng": "Hải Phòng",
    "hải dương": "Hải Phòng",
    "hai duong": "Hải Phòng",
    "tỉnh hải dương": "Hải Phòng",

    "huế": "Huế",
    "hue": "Huế",
    "tp huế": "Huế",
    "tp. huế": "Huế",
    "thành phố huế": "Huế",
    "thừa thiên huế": "Huế",
    "thua thien hue": "Huế",
    "tỉnh thừa thiên huế": "Huế",

    "đà nẵng": "Đà Nẵng",
    "da nang": "Đà Nẵng",
    "tp đà nẵng": "Đà Nẵng",
    "tp. đà nẵng": "Đà Nẵng",
    "thành phố đà nẵng": "Đà Nẵng",
    "quảng nam": "Đà Nẵng",
    "quang nam": "Đà Nẵng",
    "tỉnh quảng nam": "Đà Nẵng",

    "tp. hồ chí minh": "TP. Hồ Chí Minh",
    "tp.hcm": "TP. Hồ Chí Minh",
    "tp hcm": "TP. Hồ Chí Minh",
    "tphcm": "TP. Hồ Chí Minh",
    "hồ chí minh": "TP. Hồ Chí Minh",
    "ho chi minh": "TP. Hồ Chí Minh",
    "ho chi minh city": "TP. Hồ Chí Minh",
    "thành phố hồ chí minh": "TP. Hồ Chí Minh",
    "thanh pho ho chi minh": "TP. Hồ Chí Minh",
    "sài gòn": "TP. Hồ Chí Minh",
    "sai gon": "TP. Hồ Chí Minh",
    "bình dương": "TP. Hồ Chí Minh",
    "binh duong": "TP. Hồ Chí Minh",
    "tỉnh bình dương": "TP. Hồ Chí Minh",
    "tinh binh duong": "TP. Hồ Chí Minh",
    "bà rịa - vũng tàu": "TP. Hồ Chí Minh",
    "bà rịa vũng tàu": "TP. Hồ Chí Minh",
    "ba ria - vung tau": "TP. Hồ Chí Minh",
    "ba ria vung tau": "TP. Hồ Chí Minh",
    "tỉnh bà rịa - vũng tàu": "TP. Hồ Chí Minh",
    "tỉnh bà rịa vũng tàu": "TP. Hồ Chí Minh",
    "br-vt": "TP. Hồ Chí Minh",

    "cần thơ": "Cần Thơ",
    "can tho": "Cần Thơ",
    "tp cần thơ": "Cần Thơ",
    "tp. cần thơ": "Cần Thơ",
    "thành phố cần thơ": "Cần Thơ",
    "sóc trăng": "Cần Thơ",
    "soc trang": "Cần Thơ",
    "tỉnh sóc trăng": "Cần Thơ",
    "hậu giang": "Cần Thơ",
    "hau giang": "Cần Thơ",
    "tỉnh hậu giang": "Cần Thơ",

    # 28 Tỉnh trực thuộc Trung ương
    "cao bằng": "Cao Bằng",
    "cao bang": "Cao Bằng",
    "tỉnh cao bằng": "Cao Bằng",

    "tuyên quang": "Tuyên Quang",
    "tuyen quang": "Tuyên Quang",
    "tỉnh tuyên quang": "Tuyên Quang",
    "hà giang": "Tuyên Quang",
    "ha giang": "Tuyên Quang",
    "tỉnh hà giang": "Tuyên Quang",

    "điện biên": "Điện Biên",
    "dien bien": "Điện Biên",
    "tỉnh điện biên": "Điện Biên",

    "lai châu": "Lai Châu",
    "lai chau": "Lai Châu",
    "tỉnh lai châu": "Lai Châu",

    "sơn la": "Sơn La",
    "son la": "Sơn La",
    "tỉnh sơn la": "Sơn La",

    "lào cai": "Lào Cai",
    "lao cai": "Lào Cai",
    "tỉnh lào cai": "Lào Cai",
    "yên bái": "Lào Cai",
    "yen bai": "Lào Cai",
    "tỉnh yên bái": "Lào Cai",

    "thái nguyên": "Thái Nguyên",
    "thai nguyen": "Thái Nguyên",
    "tỉnh thái nguyên": "Thái Nguyên",
    "bắc kạn": "Thái Nguyên",
    "bac kan": "Thái Nguyên",
    "tỉnh bắc kạn": "Thái Nguyên",

    "lạng sơn": "Lạng Sơn",
    "lang son": "Lạng Sơn",
    "tỉnh lạng sơn": "Lạng Sơn",

    "quảng ninh": "Quảng Ninh",
    "quang ninh": "Quảng Ninh",
    "tỉnh quảng ninh": "Quảng Ninh",
    "thành phố quảng ninh": "Quảng Ninh",

    "bắc ninh": "Bắc Ninh",
    "bac ninh": "Bắc Ninh",
    "tỉnh bắc ninh": "Bắc Ninh",
    "thành phố bắc ninh": "Bắc Ninh",
    "bắc giang": "Bắc Ninh",
    "bac giang": "Bắc Ninh",
    "tỉnh bắc giang": "Bắc Ninh",

    "phú thọ": "Phú Thọ",
    "phu tho": "Phú Thọ",
    "tỉnh phú thọ": "Phú Thọ",
    "vĩnh phúc": "Phú Thọ",
    "vinh phuc": "Phú Thọ",
    "tỉnh vĩnh phúc": "Phú Thọ",
    "hòa bình": "Phú Thọ",
    "hoà bình": "Phú Thọ",
    "hoa binh": "Phú Thọ",
    "tỉnh hòa bình": "Phú Thọ",

    "hưng yên": "Hưng Yên",
    "hung yen": "Hưng Yên",
    "tỉnh hưng yên": "Hưng Yên",
    "thái bình": "Hưng Yên",
    "thai binh": "Hưng Yên",
    "tỉnh thái bình": "Hưng Yên",

    "ninh bình": "Ninh Bình",
    "ninh binh": "Ninh Bình",
    "tỉnh ninh bình": "Ninh Bình",
    "hà nam": "Ninh Bình",
    "ha nam": "Ninh Bình",
    "tỉnh hà nam": "Ninh Bình",
    "nam định": "Ninh Bình",
    "nam dinh": "Ninh Bình",
    "tỉnh nam định": "Ninh Bình",

    "thanh hóa": "Thanh Hóa",
    "thanh hoá": "Thanh Hóa",
    "thanh hoa": "Thanh Hóa",
    "tỉnh thanh hóa": "Thanh Hóa",

    "nghệ an": "Nghệ An",
    "nghe an": "Nghệ An",
    "tỉnh nghệ an": "Nghệ An",

    "hà tĩnh": "Hà Tĩnh",
    "ha tinh": "Hà Tĩnh",
    "tỉnh hà tĩnh": "Hà Tĩnh",

    "quảng trị": "Quảng Trị",
    "quang tri": "Quảng Trị",
    "tỉnh quảng trị": "Quảng Trị",
    "quảng bình": "Quảng Trị",
    "quang binh": "Quảng Trị",
    "tỉnh quảng bình": "Quảng Trị",

    "quảng ngãi": "Quảng Ngãi",
    "quang ngai": "Quảng Ngãi",
    "tỉnh quảng ngãi": "Quảng Ngãi",
    "kon tum": "Quảng Ngãi",
    "tỉnh kon tum": "Quảng Ngãi",

    "gia lai": "Gia Lai",
    "tỉnh gia lai": "Gia Lai",
    "bình định": "Gia Lai",
    "binh dinh": "Gia Lai",
    "tỉnh bình định": "Gia Lai",

    "khánh hòa": "Khánh Hòa",
    "khánh hoà": "Khánh Hòa",
    "khanh hoa": "Khánh Hòa",
    "tỉnh khánh hòa": "Khánh Hòa",
    "ninh thuận": "Khánh Hòa",
    "ninh thuan": "Khánh Hòa",
    "tỉnh ninh thuận": "Khánh Hòa",

    "đắk lắk": "Đắk Lắk",
    "dak lak": "Đắk Lắk",
    "tỉnh đắk lắk": "Đắk Lắk",
    "phú yên": "Đắk Lắk",
    "phu yen": "Đắk Lắk",
    "tỉnh phú yên": "Đắk Lắk",

    "lâm đồng": "Lâm Đồng",
    "lam dong": "Lâm Đồng",
    "tỉnh lâm đồng": "Lâm Đồng",
    "đắk nông": "Lâm Đồng",
    "dak nong": "Lâm Đồng",
    "tỉnh đắk nông": "Lâm Đồng",
    "bình thuận": "Lâm Đồng",
    "binh thuan": "Lâm Đồng",
    "tỉnh bình thuận": "Lâm Đồng",

    "đồng nai": "Đồng Nai",
    "dong nai": "Đồng Nai",
    "tỉnh đồng nai": "Đồng Nai",
    "thành phố đồng nai": "Đồng Nai",
    "bình phước": "Đồng Nai",
    "binh phuoc": "Đồng Nai",
    "tỉnh bình phước": "Đồng Nai",

    "tây ninh": "Tây Ninh",
    "tay ninh": "Tây Ninh",
    "tỉnh tây ninh": "Tây Ninh",
    "long an": "Tây Ninh",
    "tỉnh long an": "Tây Ninh",

    "đồng tháp": "Đồng Tháp",
    "dong thap": "Đồng Tháp",
    "tỉnh đồng tháp": "Đồng Tháp",
    "tiền giang": "Đồng Tháp",
    "tien giang": "Đồng Tháp",
    "tỉnh tiền giang": "Đồng Tháp",

    "vĩnh long": "Vĩnh Long",
    "vinh long": "Vĩnh Long",
    "tỉnh vĩnh long": "Vĩnh Long",
    "bến tre": "Vĩnh Long",
    "ben tre": "Vĩnh Long",
    "tỉnh bến tre": "Vĩnh Long",
    "trà vinh": "Vĩnh Long",
    "tra vinh": "Vĩnh Long",
    "tỉnh trà vinh": "Vĩnh Long",

    "an giang": "An Giang",
    "tỉnh an giang": "An Giang",
    "kiên giang": "An Giang",
    "kien giang": "An Giang",
    "tỉnh kiên giang": "An Giang",

    "cà mau": "Cà Mau",
    "ca mau": "Cà Mau",
    "tỉnh cà mau": "Cà Mau",
    "bạc liêu": "Cà Mau",
    "bac lieu": "Cà Mau",
    "tỉnh bạc liêu": "Cà Mau",
}

# Biến thể tên trong DB (bao gồm cả tên tỉnh cũ đã sáp nhập vào tỉnh mới)
PROVINCE_SQL_VARIANTS: dict[str, list[str]] = {
    "TP. Hồ Chí Minh": [
        "TP. Hồ Chí Minh",
        "Thành phố Hồ Chí Minh",
        "TP Hồ Chí Minh",
        "Hồ Chí Minh",
        "TP.HCM",
        "Bình Dương",
        "Tỉnh Bình Dương",
        "Bà Rịa - Vũng Tàu",
        "Tỉnh Bà Rịa - Vũng Tàu",
        "Bà Rịa Vũng Tàu",
    ],
    "Hà Nội": ["Hà Nội", "Thành phố Hà Nội", "TP. Hà Nội"],
    "Hải Phòng": ["Hải Phòng", "Thành phố Hải Phòng", "Hải Dương", "Tỉnh Hải Dương"],
    "Huế": ["Huế", "Thành phố Huế", "Thừa Thiên Huế", "Tỉnh Thừa Thiên Huế"],
    "Đà Nẵng": ["Đà Nẵng", "Thành phố Đà Nẵng", "Quảng Nam", "Tỉnh Quảng Nam"],
    "Cần Thơ": ["Cần Thơ", "Thành phố Cần Thơ", "Sóc Trăng", "Tỉnh Sóc Trăng", "Hậu Giang", "Tỉnh Hậu Giang"],
    "Đồng Nai": ["Đồng Nai", "Tỉnh Đồng Nai", "Bình Phước", "Tỉnh Bình Phước"],
    "Tây Ninh": ["Tây Ninh", "Tỉnh Tây Ninh", "Long An", "Tỉnh Long An"],
    "Đồng Tháp": ["Đồng Tháp", "Tỉnh Đồng Tháp", "Tiền Giang", "Tỉnh Tiền Giang"],
    "Vĩnh Long": ["Vĩnh Long", "Tỉnh Vĩnh Long", "Bến Tre", "Tỉnh Bến Tre", "Trà Vinh", "Tỉnh Trà Vinh"],
    "An Giang": ["An Giang", "Tỉnh An Giang", "Kiên Giang", "Tỉnh Kiên Giang"],
    "Cà Mau": ["Cà Mau", "Tỉnh Cà Mau", "Bạc Liêu", "Tỉnh Bạc Liêu"],
    "Tuyên Quang": ["Tuyên Quang", "Tỉnh Tuyên Quang", "Hà Giang", "Tỉnh Hà Giang"],
    "Lào Cai": ["Lào Cai", "Tỉnh Lào Cai", "Yên Bái", "Tỉnh Yên Bái"],
    "Thái Nguyên": ["Thái Nguyên", "Tỉnh Thái Nguyên", "Bắc Kạn", "Tỉnh Bắc Kạn"],
    "Bắc Ninh": ["Bắc Ninh", "Tỉnh Bắc Ninh", "Bắc Giang", "Tỉnh Bắc Giang"],
    "Phú Thọ": ["Phú Thọ", "Tỉnh Phú Thọ", "Vĩnh Phúc", "Tỉnh Vĩnh Phúc", "Hòa Bình", "Tỉnh Hòa Bình"],
    "Hưng Yên": ["Hưng Yên", "Tỉnh Hưng Yên", "Thái Bình", "Tỉnh Thái Bình"],
    "Ninh Bình": ["Ninh Bình", "Tỉnh Ninh Bình", "Hà Nam", "Tỉnh Hà Nam", "Nam Định", "Tỉnh Nam Định"],
    "Quảng Trị": ["Quảng Trị", "Tỉnh Quảng Trị", "Quảng Bình", "Tỉnh Quảng Bình"],
    "Quảng Ngãi": ["Quảng Ngãi", "Tỉnh Quảng Ngãi", "Kon Tum", "Tỉnh Kon Tum"],
    "Gia Lai": ["Gia Lai", "Tỉnh Gia Lai", "Bình Định", "Tỉnh Bình Định"],
    "Khánh Hòa": ["Khánh Hòa", "Tỉnh Khánh Hòa", "Ninh Thuận", "Tỉnh Ninh Thuận"],
    "Đắk Lắk": ["Đắk Lắk", "Tỉnh Đắk Lắk", "Phú Yên", "Tỉnh Phú Yên"],
    "Lâm Đồng": ["Lâm Đồng", "Tỉnh Lâm Đồng", "Đắk Nông", "Tỉnh Đắk Nông", "Bình Thuận", "Tỉnh Bình Thuận"],
}

# Tương thích ngược với các module RBAC / thống kê hiện hữu khi đọc dữ liệu quận/huyện cũ trong DB
PROVINCE_DISTRICT_HIERARCHY: dict[str, list[str]] = {
    "TP. Hồ Chí Minh": [
        "Thành phố Thủ Đức",
        "Quận 1",
        "Quận 3",
        "Quận 4",
        "Quận 5",
        "Quận 6",
        "Quận 7",
        "Quận 8",
        "Quận 10",
        "Quận 11",
        "Quận 12",
        "Quận Bình Thạnh",
        "Quận Gò Vấp",
        "Quận Phú Nhuận",
        "Quận Tân Bình",
        "Quận Tân Phú",
        "Quận Bình Tân",
        "Huyện Bình Chánh",
        "Huyện Cần Giờ",
        "Huyện Củ Chi",
        "Huyện Hóc Môn",
        "Huyện Nhà Bè",
        "Thành phố Thủ Dầu Một",
        "Thành phố Thuận An",
        "Thành phố Dĩ An",
        "Thành phố Bến Cát",
        "Thành phố Tân Uyên",
        "Huyện Bàu Bàng",
        "Huyện Bắc Tân Uyên",
        "Huyện Dầu Tiếng",
        "Huyện Phú Giáo",
        "Thành phố Vũng Tàu",
        "Thành phố Bà Rịa",
        "Thành phố Phú Mỹ",
        "Huyện Châu Đức",
        "Huyện Côn Đảo",
        "Huyện Đất Đỏ",
        "Huyện Long Điền",
        "Huyện Xuyên Mộc",
    ],
    "Hà Nội": [
        "Quận Hoàn Kiếm",
        "Quận Ba Đình",
        "Quận Đống Đa",
        "Quận Hai Bà Trưng",
        "Quận Cầu Giấy",
        "Quận Thanh Xuân",
        "Quận Tây Hồ",
        "Quận Hoàng Mai",
        "Quận Long Biên",
        "Quận Nam Từ Liêm",
        "Quận Bắc Từ Liêm",
        "Quận Hà Đông",
    ],
    "Đà Nẵng": [
        "Quận Hải Châu",
        "Quận Thanh Khê",
        "Quận Sơn Trà",
        "Quận Ngũ Hành Sơn",
        "Quận Liên Chiểu",
        "Quận Cẩm Lệ",
        "Huyện Hòa Vang",
    ],
    "Đồng Nai": [
        "Thành phố Biên Hòa",
        "Thành phố Long Khánh",
        "Huyện Long Thành",
        "Huyện Nhơn Trạch",
        "Huyện Trảng Bom",
        "Huyện Vĩnh Cửu",
        "Thành phố Đồng Xoài",
        "Thị xã Phước Long",
        "Thị xã Bình Long",
        "Thị xã Chơn Thành",
        "Huyện Đồng Phú",
        "Huyện Hớn Quản",
        "Huyện Lộc Ninh",
        "Huyện Bù Đăng",
        "Huyện Bù Đốp",
        "Huyện Bù Gia Mập",
        "Huyện Phú Riềng",
    ],
    "Cần Thơ": [
        "Quận Ninh Kiều",
        "Quận Bình Thủy",
        "Quận Cái Răng",
        "Quận Ô Môn",
        "Quận Thốt Nốt",
    ],
}


@lru_cache(maxsize=1)
def _load_province_catalog() -> dict[str, dict[str, Any]]:
    if not PROVINCES_CATALOG_JSON.exists():
        return {}
    return json.loads(PROVINCES_CATALOG_JSON.read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _load_province_boundaries() -> dict[str, dict[str, Any]]:
    if not PROVINCES_BOUNDARIES_GZ.exists():
        return {}
    with gzip.open(PROVINCES_BOUNDARIES_GZ, "rb") as f:
        return json.loads(f.read().decode("utf-8"))


@lru_cache(maxsize=1)
def _load_hcm_ward_boundaries() -> dict[str, Any]:
    if not HCM_WARDS_BOUNDARIES_GZ.exists():
        return {"type": "FeatureCollection", "features": []}
    with gzip.open(HCM_WARDS_BOUNDARIES_GZ, "rb") as f:
        return json.loads(f.read().decode("utf-8"))


PROVINCE_BOUNDARIES_DATA: dict[str, dict[str, Any]] = _load_province_catalog()


def normalize_province_name(raw_name: str | None) -> str | None:
    if not raw_name or not raw_name.strip():
        return None
    cleaned = " ".join(raw_name.strip().split())
    lowered = cleaned.lower()
    if lowered in PROVINCE_ALIASES:
        return PROVINCE_ALIASES[lowered]
    for prefix in ("tỉnh ", "thành phố ", "tp. ", "tp "):
        if lowered.startswith(prefix):
            stripped = cleaned[len(prefix) :].strip()
            stripped_lower = stripped.lower()
            if stripped_lower in PROVINCE_ALIASES:
                return PROVINCE_ALIASES[stripped_lower]
            return stripped
    return cleaned


def get_province_sql_variants(province: str | None) -> list[str]:
    canonical = normalize_province_name(province)
    if not canonical:
        return []
    variants = list(
        PROVINCE_SQL_VARIANTS.get(
            canonical,
            [canonical, f"Tỉnh {canonical}", f"Thành phố {canonical}"],
        )
    )
    if province and province.strip() not in variants:
        variants.append(province.strip())
    return variants


def build_province_sql_clause(
    province: str | None,
    table_alias: str = "reports",
    include_formatted_address: bool = True,
) -> tuple[str, list[object]]:
    canonical = normalize_province_name(province)
    if not canonical:
        return "", []

    prefix = f"{table_alias}." if table_alias else ""
    variants = get_province_sql_variants(canonical)
    variant_terms: list[str] = []
    for v in variants:
        v_low = v.strip().lower()
        if v_low and v_low not in variant_terms:
            variant_terms.append(v_low)

    prov_like_clauses: list[str] = []
    params: list[object] = []
    for term in variant_terms:
        clean_term = (
            term.replace("tp. ", "")
            .replace("thành phố ", "")
            .replace("tỉnh ", "")
            .strip()
        )
        if clean_term:
            candidate = f"%{clean_term}%"
            if candidate not in params:
                prov_like_clauses.append(f"LOWER(TRIM(COALESCE({prefix}province, ''))) LIKE ?")
                params.append(candidate)

    if not prov_like_clauses:
        prov_like_clauses.append(f"LOWER(TRIM(COALESCE({prefix}province, ''))) LIKE ?")
        params.append(f"%{canonical.lower()}%")

    prov_expr = f"({' OR '.join(prov_like_clauses)})"

    districts = PROVINCE_DISTRICT_HIERARCHY.get(canonical, [])
    dist_variants: list[str] = []
    for d in districts:
        d_low = d.lower()
        dist_variants.append(d_low)
        d_short = (
            d_low.replace("thành phố ", "")
            .replace("thị xã ", "")
            .replace("quận ", "")
            .replace("huyện ", "")
            .strip()
        )
        if d_short and d_short not in dist_variants:
            dist_variants.append(d_short)

    if dist_variants:
        placeholders = ", ".join(["?" for _ in dist_variants])
        if include_formatted_address:
            addr_like_clauses = [
                f"LOWER(COALESCE({prefix}formatted_address, '')) LIKE ?"
                for _ in params
            ]
            addr_params = list(params)
            addr_expr = f"({' OR '.join(addr_like_clauses)})"
            clause = (
                f"({prov_expr} "
                f"OR (TRIM(COALESCE({prefix}province, '')) = '' AND ("
                f"LOWER(TRIM(COALESCE({prefix}district, ''))) IN ({placeholders}) "
                f"OR {addr_expr})))"
            )
            params.extend(dist_variants)
            params.extend(addr_params)
            return clause, params

        clause = (
            f"({prov_expr} "
            f"OR (TRIM(COALESCE({prefix}province, '')) = '' AND "
            f"LOWER(TRIM(COALESCE({prefix}district, ''))) IN ({placeholders})))"
        )
        params.extend(dist_variants)
        return clause, params

    if not include_formatted_address:
        return prov_expr, params

    addr_like_clauses = [
        f"LOWER(COALESCE({prefix}formatted_address, '')) LIKE ?"
        for _ in params
    ]
    addr_params = list(params)
    addr_expr = f"({' OR '.join(addr_like_clauses)})"
    return (
        f"({prov_expr} OR (TRIM(COALESCE({prefix}province, '')) = '' AND {addr_expr}))",
        params + addr_params,
    )


def _point_in_ring(lng: float, lat: float, ring: list[list[float]]) -> bool:
    if len(ring) < 3:
        return False
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        intersects = ((yi > lat) != (yj > lat)) and (
            lng < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi
        )
        if intersects:
            inside = not inside
        j = i
    return inside


def _point_in_polygon_coords(lng: float, lat: float, poly_coords: list[list[list[float]]]) -> bool:
    if not poly_coords or not _point_in_ring(lng, lat, poly_coords[0]):
        return False
    for hole in poly_coords[1:]:
        if _point_in_ring(lng, lat, hole):
            return False
    return True


def _point_in_geometry(lng: float, lat: float, geometry: dict[str, Any] | None) -> bool:
    if not geometry:
        return False
    g_type = geometry.get("type")
    coords = geometry.get("coordinates") or []
    if g_type == "Polygon":
        return _point_in_polygon_coords(lng, lat, coords)
    if g_type == "MultiPolygon":
        return any(_point_in_polygon_coords(lng, lat, poly) for poly in coords)
    return False


def infer_province_from_coordinates(
    latitude: float | None,
    longitude: float | None,
) -> str | None:
    if latitude is None or longitude is None:
        return None
    try:
        lat = float(latitude)
        lng = float(longitude)
    except (TypeError, ValueError):
        return None

    boundaries = _load_province_boundaries()
    for canonical, info in boundaries.items():
        bbox = info.get("full_bbox") or info.get("bbox")
        if bbox and len(bbox) == 4:
            min_lng, min_lat, max_lng, max_lat = bbox
            if not (min_lng <= lng <= max_lng and min_lat <= lat <= max_lat):
                continue
        if _point_in_geometry(lng, lat, info.get("geometry")):
            return canonical
    return None


def infer_province_from_address(formatted_address: str | None) -> str | None:
    if not formatted_address or not formatted_address.strip():
        return None
    parts = [p.strip() for p in formatted_address.split(",") if p.strip()]
    for segment in reversed(parts):
        normalized = normalize_province_name(segment)
        if normalized and (
            normalized in PROVINCE_SQL_VARIANTS or normalized in PROVINCE_BOUNDARIES_DATA
        ):
            return normalized
    lowered = formatted_address.lower()
    for alias, canonical in PROVINCE_ALIASES.items():
        if alias in lowered:
            return canonical
    return None


def _format_center(info: dict[str, Any]) -> dict[str, Any]:
    raw_center = info.get("center") or [10.911976, 106.948729]
    if isinstance(raw_center, dict):
        return raw_center
    return {
        "latitude": float(raw_center[0]),
        "longitude": float(raw_center[1]),
        "zoom": 9,
    }


def get_province_boundary_geojson(province: str | None) -> dict[str, Any]:
    canonical = normalize_province_name(province)
    boundaries = _load_province_boundaries()

    if canonical and canonical in boundaries:
        info = boundaries[canonical]
        return {
            "type": "FeatureCollection",
            "code": info["code"],
            "province": info["province"],
            "display_name": info["display_name"],
            "full_name": info["display_name"],
            "administrative_level": info.get("administrative_level"),
            "area_km2": info.get("area_km2"),
            "merged_from": info.get("merged_from", []),
            "road_management_authority": info["road_management_authority"],
            "center": _format_center(info),
            "bbox": info["bbox"],
            "full_bbox": info.get("full_bbox", info["bbox"]),
            "wards_available": info["code"] == "79",
            "dataset_source": "Nghị quyết 202/2025/QH15 (vietnamese-provinces-database v5.2.0)",
            "districts": PROVINCE_DISTRICT_HIERARCHY.get(canonical, []),
            "features": [
                {
                    "type": "Feature",
                    "properties": {
                        "code": info["code"],
                        "province": info["province"],
                        "display_name": info["display_name"],
                        "full_name": info["display_name"],
                        "administrative_level": info.get("administrative_level"),
                        "area_km2": info.get("area_km2"),
                        "merged_from": info.get("merged_from", []),
                        "road_management_authority": info["road_management_authority"],
                    },
                    "geometry": info["geometry"],
                }
            ],
        }

    # Trả về toàn bộ 34 tỉnh/thành sau sáp nhập nếu không truyền province
    features = []
    for info in boundaries.values():
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "code": info["code"],
                    "province": info["province"],
                    "display_name": info["display_name"],
                    "full_name": info["display_name"],
                    "administrative_level": info.get("administrative_level"),
                    "area_km2": info.get("area_km2"),
                    "merged_from": info.get("merged_from", []),
                    "road_management_authority": info["road_management_authority"],
                    "center": _format_center(info),
                    "bbox": info["bbox"],
                },
                "geometry": info["geometry"],
            }
        )

    return {
        "type": "FeatureCollection",
        "province": canonical,
        "display_name": canonical or "Việt Nam (34 Tỉnh / Thành phố sau sáp nhập 2025)",
        "full_name": canonical or "Việt Nam (34 Tỉnh / Thành phố sau sáp nhập 2025)",
        "road_management_authority": "Cục Đường bộ Việt Nam - Bộ Xây dựng",
        "center": {"latitude": 15.8, "longitude": 106.5, "zoom": 6},
        "bbox": [102.14, 8.56, 109.46, 23.39],
        "wards_available": False,
        "dataset_source": "Nghị quyết 202/2025/QH15 (vietnamese-provinces-database v5.2.0)",
        "districts": [],
        "features": features,
    }


def _strip_ward_prefix(name: str) -> str:
    lowered = " ".join(name.strip().split()).lower()
    for prefix in ("phường ", "xã ", "thị trấn ", "đặc khu "):
        if lowered.startswith(prefix):
            return lowered[len(prefix) :].strip()
    return lowered


def get_ward_boundaries_geojson(province: str | None, ward: str | None = None) -> dict[str, Any]:
    canonical = normalize_province_name(province)
    if canonical != "TP. Hồ Chí Minh":
        return {
            "type": "FeatureCollection",
            "province": canonical,
            "total": 0,
            "dataset_source": "Nghị quyết 1685/NQ-UBTVQH15",
            "features": [],
        }

    data = _load_hcm_ward_boundaries()
    features = list(data.get("features") or [])

    if ward and ward.strip():
        target = " ".join(ward.strip().split()).lower()
        target_short = _strip_ward_prefix(ward)
        filtered = [
            f
            for f in features
            if (f.get("properties", {}).get("name", "").lower() == target)
            or (_strip_ward_prefix(f.get("properties", {}).get("name", "")) == target_short)
            or (f.get("properties", {}).get("short_name", "").lower() == target_short)
        ]
        features = filtered

    return {
        "type": "FeatureCollection",
        "province": "TP. Hồ Chí Minh",
        "display_name": "Thành phố Hồ Chí Minh",
        "total": len(features),
        "dataset_source": "Nghị quyết 1685/NQ-UBTVQH15 (168 ĐVHC cấp xã - TP.HCM mới)",
        "features": features,
    }


def is_supported_canonical_province(province: str | None) -> bool:
    canonical = normalize_province_name(province)
    if not canonical:
        return False
    return canonical in _load_province_catalog()


UNCLASSIFIED_DISTRICT_LABELS = frozenset(
    {
        "cấp phường / xã (trực thuộc tỉnh/tp)",
        "chưa phân loại",
    }
)


def is_unclassified_district_label(district: str | None) -> bool:
    if not district or not district.strip():
        return False
    return " ".join(district.strip().split()).lower() in UNCLASSIFIED_DISTRICT_LABELS


def build_district_sql_clause(
    district: str | None,
    table_alias: str = "reports",
) -> tuple[str, list[object]]:
    """Build SQL predicate for district filter, supporting post-merger 2-level (NULL/empty) districts."""
    if not district or not district.strip():
        return "", []

    prefix = f"{table_alias}." if table_alias else ""
    d = " ".join(district.strip().split())
    if is_unclassified_district_label(d):
        return f"TRIM(COALESCE({prefix}district, '')) = ''", []

    d_low = d.lower()
    stripped_d = d_low
    for dist_prefix in ("thành phố ", "thị xã ", "quận ", "huyện "):
        if stripped_d.startswith(dist_prefix):
            stripped_d = stripped_d[len(dist_prefix) :].strip()
            break
    stripped_d = stripped_d or d_low

    return (
        f"(TRIM(COALESCE({prefix}district, '')) = ? "
        f"OR LOWER(TRIM(COALESCE({prefix}district, ''))) = ? "
        f"OR LOWER(TRIM(COALESCE({prefix}district, ''))) LIKE ?)",
        [d, d_low, f"%{stripped_d}%"],
    )


def sync_formatted_address_with_province(
    formatted_address: str | None,
    canonical_province: str | None,
    *,
    previous_province: str | None = None,
) -> str | None:
    """Ensure formatted_address ends with the canonical post-merger province instead of legacy/city names."""
    if not formatted_address or not formatted_address.strip():
        return formatted_address
    if not canonical_province or not canonical_province.strip():
        return formatted_address

    cleaned_prov = canonical_province.strip()
    parts = [p.strip() for p in formatted_address.split(",") if p.strip()]
    if not parts:
        return formatted_address

    last = parts[-1]
    if last.lower().startswith("tọa độ"):
        return formatted_address

    last_norm = normalize_province_name(last)
    prev_clean = (previous_province or "").strip().lower()
    if last_norm and last_norm.lower() == cleaned_prov.lower():
        parts[-1] = cleaned_prov
        return ", ".join(parts)

    if last.lower() in PROVINCE_ALIASES or (prev_clean and last.lower() == prev_clean):
        parts[-1] = cleaned_prov
        return ", ".join(parts)

    if infer_province_from_address(last):
        parts[-1] = cleaned_prov
        return ", ".join(parts)

    return formatted_address


def list_supported_provinces() -> list[dict[str, Any]]:
    catalog = _load_province_catalog()
    return [
        {
            "code": info["code"],
            "province": info["province"],
            "display_name": info["display_name"],
            "administrative_level": info.get("administrative_level"),
            "area_km2": info.get("area_km2"),
            "merged_from": info.get("merged_from", []),
            "road_management_authority": info["road_management_authority"],
            "center": _format_center(info),
            "bbox": info["bbox"],
            "full_bbox": info.get("full_bbox", info["bbox"]),
            "wards_available": info["code"] == "79",
        }
        for info in catalog.values()
    ]
