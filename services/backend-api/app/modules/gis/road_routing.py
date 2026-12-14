"""Road-snapping and optimal road-segment routing helpers for road restrictions."""

from __future__ import annotations

import json
import math
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any

from app.config import get_settings
from app.modules.gis.geocoding_service import VietnamAddressParser
from app.provinces_data import (
    infer_province_from_coordinates,
    is_supported_canonical_province,
    normalize_province_name,
)

OSRM_PUBLIC_BASE_URL = "https://router.project-osrm.org"
RESTRICTED_CORRIDOR_RADIUS_METERS = 50.0


def haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    radius = 6371000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)
    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return radius * c


def compute_polyline_distance_meters(coords: list[tuple[float, float]]) -> float:
    if len(coords) < 2:
        return 0.0
    total = 0.0
    for idx in range(len(coords) - 1):
        lng1, lat1 = coords[idx]
        lng2, lat2 = coords[idx + 1]
        total += haversine_meters(lat1, lng1, lat2, lng2)
    return round(total, 1)


def _fetch_json(url: str, timeout: float = 5.0) -> dict[str, Any] | None:
    settings = get_settings()
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": settings.nominatim_user_agent or "RoadDamageGIS/1.0",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return None


def _reverse_geocode_admin_context(latitude: float, longitude: float) -> dict[str, str | None]:
    settings = get_settings()
    inferred_province = infer_province_from_coordinates(latitude, longitude)

    query = urllib.parse.urlencode(
        {
            "format": "jsonv2",
            "lat": f"{latitude:.6f}",
            "lon": f"{longitude:.6f}",
            "addressdetails": 1,
            "zoom": 17,
            "accept-language": "vi",
        }
    )

    data = None
    for base_url in (
        settings.normalized_nominatim_server_url,
        settings.normalized_nominatim_fallback_url,
    ):
        if not base_url:
            continue
        data = _fetch_json(f"{base_url}/reverse?{query}", timeout=2.5)
        if data and isinstance(data, dict) and data.get("address"):
            break

    if not isinstance(data, dict):
        return {
            "road_name": None,
            "ward": None,
            "district": None,
            "province": inferred_province,
        }

    parsed = VietnamAddressParser.parse(data, latitude, longitude)
    parsed_prov = normalize_province_name(parsed.province)
    effective_province = (
        inferred_province
        or (parsed_prov if is_supported_canonical_province(parsed_prov) else None)
        or parsed_prov
    )

    return {
        "road_name": parsed.road_name,
        "ward": parsed.ward,
        "district": parsed.district,
        "province": effective_province,
    }


def snap_point_to_road(latitude: float, longitude: float) -> dict[str, Any]:
    url = (
        f"{OSRM_PUBLIC_BASE_URL}/nearest/v1/driving/"
        f"{longitude:.6f},{latitude:.6f}?number=1"
    )
    data = _fetch_json(url, timeout=4.0)

    snapped_lat = float(latitude)
    snapped_lng = float(longitude)
    road_name: str | None = None
    distance_to_road: float | None = None
    snapped = False

    if isinstance(data, dict) and data.get("code") == "Ok":
        waypoints = data.get("waypoints") or []
        if waypoints and isinstance(waypoints[0], dict):
            loc = waypoints[0].get("location") or []
            if len(loc) >= 2:
                snapped_lng = round(float(loc[0]), 6)
                snapped_lat = round(float(loc[1]), 6)
                snapped = True
            wp_name = (waypoints[0].get("name") or "").strip()
            if wp_name:
                road_name = wp_name
            if waypoints[0].get("distance") is not None:
                distance_to_road = round(float(waypoints[0]["distance"]), 1)

    admin_ctx = _reverse_geocode_admin_context(snapped_lat, snapped_lng)
    if not road_name and admin_ctx.get("road_name"):
        road_name = admin_ctx["road_name"]

    return {
        "snapped_latitude": snapped_lat,
        "snapped_longitude": snapped_lng,
        "road_name": road_name,
        "province": admin_ctx.get("province"),
        "district": admin_ctx.get("district"),
        "ward": admin_ctx.get("ward"),
        "snapped": snapped,
        "distance_to_road_meters": distance_to_road,
    }


def _query_osrm_route(
    profile: str,
    start_lat: float,
    start_lng: float,
    end_lat: float,
    end_lng: float,
) -> dict[str, Any] | None:
    url = (
        f"{OSRM_PUBLIC_BASE_URL}/route/v1/{profile}/"
        f"{start_lng:.6f},{start_lat:.6f};{end_lng:.6f},{end_lat:.6f}"
        f"?overview=full&geometries=geojson&alternatives=true&steps=true"
    )
    data = _fetch_json(url, timeout=3.5)
    if not isinstance(data, dict) or data.get("code") != "Ok":
        return None
    routes = data.get("routes") or []
    if not routes:
        return None
    best = min(routes, key=lambda r: float(r.get("distance") or 1e12))
    coords = best.get("geometry", {}).get("coordinates") or []
    if len(coords) < 2:
        return None

    names: list[str] = []
    for leg in best.get("legs") or []:
        for step in leg.get("steps") or []:
            step_name = (step.get("name") or "").strip()
            if step_name and step_name not in names:
                names.append(step_name)
    for wp in data.get("waypoints") or []:
        wp_name = (wp.get("name") or "").strip()
        if wp_name and wp_name not in names:
            names.append(wp_name)

    return {
        "coordinates": [(round(float(c[0]), 6), round(float(c[1]), 6)) for c in coords],
        "distance_meters": round(float(best.get("distance") or 0.0), 1),
        "road_names": names,
        "profile": profile,
    }


def preview_best_road_route(
    start_lat: float,
    start_lng: float,
    end_lat: float,
    end_lng: float,
) -> dict[str, Any]:
    direct_m = haversine_meters(start_lat, start_lng, end_lat, end_lng)

    # 1. Snap both endpoints in parallel so start/end pins hug the exact road centerline faster
    with ThreadPoolExecutor(max_workers=2) as executor:
        future_a = executor.submit(snap_point_to_road, start_lat, start_lng)
        future_b = executor.submit(snap_point_to_road, end_lat, end_lng)
        snap_a = future_a.result()
        snap_b = future_b.result()

    s_lat = snap_a["snapped_latitude"]
    s_lng = snap_a["snapped_longitude"]
    e_lat = snap_b["snapped_latitude"]
    e_lng = snap_b["snapped_longitude"]

    driving_route = _query_osrm_route("driving", s_lat, s_lng, e_lat, e_lng)
    chosen_route = driving_route

    # If driving route takes an abnormal U-turn detour on a divided boulevard, check shortest road path via foot profile
    if driving_route:
        detour_threshold = max(direct_m * 2.8, direct_m + 350.0)
        if driving_route["distance_meters"] > detour_threshold:
            foot_route = _query_osrm_route("foot", s_lat, s_lng, e_lat, e_lng)
            if foot_route and foot_route["distance_meters"] < driving_route["distance_meters"] * 0.72:
                chosen_route = foot_route
    else:
        chosen_route = _query_osrm_route("foot", s_lat, s_lng, e_lat, e_lng)

    if chosen_route and len(chosen_route["coordinates"]) >= 2:
        coords = chosen_route["coordinates"]
        final_start_lng, final_start_lat = coords[0]
        final_end_lng, final_end_lat = coords[-1]
        distance_m = chosen_route["distance_meters"] or compute_polyline_distance_meters(coords)
        road_name = " - ".join(chosen_route["road_names"][:2]) if chosen_route["road_names"] else (
            snap_a.get("road_name") or snap_b.get("road_name")
        )
        snapped = True
        snap_source = f"osrm_{chosen_route['profile']}"
    else:
        final_start_lat, final_start_lng = s_lat, s_lng
        final_end_lat, final_end_lng = e_lat, e_lng
        coords = [(final_start_lng, final_start_lat), (final_end_lng, final_end_lat)]
        distance_m = round(compute_polyline_distance_meters(coords), 1)
        road_name = snap_a.get("road_name") or snap_b.get("road_name")
        snapped = bool(snap_a["snapped"] or snap_b["snapped"])
        snap_source = "straight_fallback"

    province = (
        snap_a.get("province")
        or snap_b.get("province")
        or infer_province_from_coordinates(final_start_lat, final_start_lng)
    )
    district = snap_a.get("district") or snap_b.get("district")
    ward = snap_a.get("ward") or snap_b.get("ward")

    return {
        "start_latitude": final_start_lat,
        "start_longitude": final_start_lng,
        "end_latitude": final_end_lat,
        "end_longitude": final_end_lng,
        "coordinates": coords,
        "distance_meters": distance_m,
        "road_name": road_name,
        "province": province,
        "district": district,
        "ward": ward,
        "snapped": snapped,
        "snap_source": snap_source,
    }


def point_to_segment_distance_meters(
    lat: float,
    lng: float,
    start_lng_lat: tuple[float, float],
    end_lng_lat: tuple[float, float],
) -> float:
    """Return shortest distance in meters from (lat, lng) to segment [start_lng_lat, end_lng_lat]."""
    lng1, lat1 = float(start_lng_lat[0]), float(start_lng_lat[1])
    lng2, lat2 = float(end_lng_lat[0]), float(end_lng_lat[1])

    cos_lat = max(0.01, math.cos(math.radians(lat)))
    meters_per_lat = 111320.0
    meters_per_lng = 111320.0 * cos_lat

    ax = (lng1 - lng) * meters_per_lng
    ay = (lat1 - lat) * meters_per_lat
    bx = (lng2 - lng) * meters_per_lng
    by = (lat2 - lat) * meters_per_lat

    dx = bx - ax
    dy = by - ay
    seg_len_sq = dx * dx + dy * dy
    if seg_len_sq <= 1e-9:
        return haversine_meters(lat, lng, lat1, lng1)

    t = max(0.0, min(1.0, -(ax * dx + ay * dy) / seg_len_sq))
    proj_lng = lng1 + t * (lng2 - lng1)
    proj_lat = lat1 + t * (lat2 - lat1)
    return haversine_meters(lat, lng, proj_lat, proj_lng)


def point_to_polyline_distance_meters(
    lat: float,
    lng: float,
    coords: list[tuple[float, float]] | list[list[float]],
) -> float:
    """Return minimum geodesic distance in meters from (lat, lng) to a polyline in (lng, lat) order."""
    if not coords:
        return float("inf")
    if len(coords) == 1:
        return haversine_meters(lat, lng, float(coords[0][1]), float(coords[0][0]))

    min_distance = float("inf")
    for idx in range(len(coords) - 1):
        start_pt = (float(coords[idx][0]), float(coords[idx][1]))
        end_pt = (float(coords[idx + 1][0]), float(coords[idx + 1][1]))
        dist = point_to_segment_distance_meters(lat, lng, start_pt, end_pt)
        if dist < min_distance:
            min_distance = dist
    return min_distance


def _parse_iso_datetime(raw: Any, *, end_of_day_if_date: bool = False) -> datetime | None:
    if not raw:
        return None
    if isinstance(raw, datetime):
        return raw if raw.tzinfo is not None else raw.replace(tzinfo=timezone.utc)
    text = str(raw).strip()
    if not text:
        return None
    normalized = f"{text[:-1]}+00:00" if text.endswith("Z") else text
    try:
        parsed = datetime.fromisoformat(normalized)
    except ValueError:
        return None
    if end_of_day_if_date and len(text) == 10 and "T" not in text and " " not in text:
        parsed = parsed.replace(hour=23, minute=59, second=59)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _has_explicit_timezone(raw: Any) -> bool:
    if isinstance(raw, datetime):
        return raw.tzinfo is not None
    if not raw:
        return False
    text = str(raw).strip()
    if not text:
        return False
    if text.endswith("Z"):
        return True
    normalized = text
    try:
        parsed = datetime.fromisoformat(normalized)
        return parsed.tzinfo is not None
    except ValueError:
        return False


def is_restriction_expired(
    end_date: Any,
    *,
    now: datetime | None = None,
) -> bool:
    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    end_dt = _parse_iso_datetime(end_date, end_of_day_if_date=True)
    return end_dt is not None and end_dt < current


def is_restriction_currently_active(
    is_active: bool | int | None,
    start_date: Any,
    end_date: Any,
    *,
    now: datetime | None = None,
) -> bool:
    """Return True if restriction is enabled and within its scheduled [start_date, end_date] window."""
    if not bool(is_active):
        return False

    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)

    end_dt = _parse_iso_datetime(end_date, end_of_day_if_date=True)
    if end_dt is not None and end_dt < current:
        return False

    start_dt = _parse_iso_datetime(start_date, end_of_day_if_date=False)
    if start_dt is not None:
        leeway = timedelta(seconds=60) if _has_explicit_timezone(start_date) else timedelta(hours=12)
        if start_dt > current + leeway:
            return False

    return True


def get_restriction_schedule_status(
    is_active: bool | int | None,
    start_date: Any,
    end_date: Any,
    *,
    now: datetime | None = None,
) -> Literal["active", "scheduled", "expired", "inactive"]:
    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)

    if is_restriction_expired(end_date, now=current):
        return "expired"
    if not bool(is_active):
        return "inactive"
    if not is_restriction_currently_active(is_active, start_date, end_date, now=current):
        return "scheduled"
    return "active"
