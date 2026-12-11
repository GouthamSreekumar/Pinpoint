"""Seed coordinates and Mapillary API v4 location discovery."""

from __future__ import annotations

import asyncio
import logging
import math
import random
import time
from dataclasses import dataclass
from typing import Any, Iterable

import httpx

logger = logging.getLogger(__name__)

MAPILLARY_IMAGES_URL = "https://graph.mapillary.com/images"
MAPILLARY_GRAPH_URL = "https://graph.mapillary.com"
MAPILLARY_PANO_FIELDS = (
    "id,computed_geometry,computed_compass_angle,sequence,thumb_2048_url,is_pano"
)
BBOX_DELTA = 0.005  # 0.01 deg x 0.01 deg bounding box around seed point
MAX_SEED_ATTEMPTS = 24
NODE_CACHE_TTL_SECONDS = 1200.0
MAX_CACHE_SIZE = 2000
MIN_NEIGHBOR_DISTANCE_M = 5.0
SEQ_MIN_STEP_M = 6.0
SEQ_MAX_STEP_M = 15.0
SEQ_FALLBACK_MAX_M = 30.0
SIDE_STREET_RADIUS_M = 20.0
SIDE_STREET_MIN_DIFF_DEG = 40.0
MERGE_BEARING_DEG = 30.0
START_NEIGHBOR_RADIUS_M = 30.0
MAX_LINKS_PER_NODE = 4


@dataclass(frozen=True)
class RoundLocation:
    image_id: str
    lat: float
    lng: float
    is_pano: bool


@dataclass(frozen=True)
class PanoRecord:
    id: str
    lat: float
    lng: float
    compass_angle: float
    sequence: str | None
    thumb_2048_url: str


_PANO_CACHE: dict[str, tuple[float, PanoRecord]] = {}
_SEQ_CACHE: dict[str, tuple[float, list[str]]] = {}
_NODE_CACHE: dict[tuple[str, bool], tuple[float, dict[str, Any]]] = {}
_PREWARM_IN_FLIGHT: set[str] = set()


# ~160 curated seed points across regions with strong Mapillary coverage,
# mixing major cities, smaller towns, and rural / scenic highways.
SEED_POINTS: list[tuple[float, float]] = [
    # --- Europe ---
    (51.5074, -0.1278),   # London, UK
    (53.4808, -2.2426),   # Manchester, UK
    (55.9533, -3.1883),   # Edinburgh, UK
    (53.9591, -1.0815),   # York, UK
    (54.6013, -3.1347),   # Keswick / Lake District, UK
    (56.8198, -5.1052),   # Fort William, Scotland
    (53.3498, -6.2603),   # Dublin, Ireland
    (53.2707, -9.0568),   # Galway, Ireland
    (48.8566, 2.3522),    # Paris, France
    (45.7640, 4.8357),    # Lyon, France
    (43.7102, 7.2620),    # Nice, France
    (45.8992, 6.1294),    # Annecy, France
    (47.5861, 1.3359),    # Blois / Loire Valley, France
    (45.9237, 6.8694),    # Chamonix, France
    (52.5200, 13.4050),   # Berlin, Germany
    (48.1351, 11.5820),   # Munich, Germany
    (53.5511, 9.9937),    # Hamburg, Germany
    (49.3988, 8.6724),    # Heidelberg, Germany
    (49.3774, 10.1793),   # Rothenburg ob der Tauber, Germany
    (47.9022, 8.1558),    # Titisee / Black Forest, Germany
    (52.3676, 4.9041),    # Amsterdam, Netherlands
    (52.0907, 5.1214),    # Utrecht, Netherlands
    (52.7858, 6.1204),    # Steenwijk / Giethoorn, Netherlands
    (50.8503, 4.3517),    # Brussels, Belgium
    (51.2093, 3.2247),    # Bruges, Belgium
    (40.4168, -3.7038),   # Madrid, Spain
    (41.3851, 2.1734),    # Barcelona, Spain
    (37.3891, -5.9845),   # Seville, Spain
    (39.8628, -4.0273),   # Toledo, Spain
    (36.7462, -5.1612),   # Ronda, Spain
    (38.7223, -9.1393),   # Lisbon, Portugal
    (41.1579, -8.6291),   # Porto, Portugal
    (41.9028, 12.4964),   # Rome, Italy
    (45.4642, 9.1900),    # Milan, Italy
    (43.7696, 11.2558),   # Florence, Italy
    (43.3188, 11.3308),   # Siena, Italy
    (40.6664, 16.6043),   # Matera, Italy
    (47.3769, 8.5417),    # Zurich, Switzerland
    (46.6863, 7.8632),    # Interlaken, Switzerland
    (48.2082, 16.3738),   # Vienna, Austria
    (47.8095, 13.0550),   # Salzburg, Austria
    (50.0755, 14.4378),   # Prague, Czechia
    (48.8127, 14.3175),   # Cesky Krumlov, Czechia
    (52.2297, 21.0122),   # Warsaw, Poland
    (50.0647, 19.9450),   # Krakow, Poland
    (59.3293, 18.0686),   # Stockholm, Sweden
    (57.7089, 11.9746),   # Gothenburg, Sweden
    (59.9139, 10.7522),   # Oslo, Norway
    (60.3913, 5.3221),    # Bergen, Norway
    (68.2342, 14.5683),   # Svolvaer / Lofoten, Norway
    (55.6761, 12.5683),   # Copenhagen, Denmark
    (60.1699, 24.9384),   # Helsinki, Finland
    (66.5039, 25.7294),   # Rovaniemi, Finland
    (64.1466, -21.9426),  # Reykjavik, Iceland
    (63.4186, -19.0060),  # Vik, Iceland
    (37.9838, 23.7275),   # Athens, Greece
    (47.4979, 19.0402),   # Budapest, Hungary
    (44.4268, 26.1025),   # Bucharest, Romania
    (45.8150, 15.9819),   # Zagreb, Croatia
    (46.0569, 14.5058),   # Ljubljana, Slovenia
    (59.4370, 24.7536),   # Tallinn, Estonia
    (56.9496, 24.1052),   # Riga, Latvia
    # --- North America ---
    (40.7580, -73.9855),  # New York City, USA
    (41.8781, -87.6298),  # Chicago, USA
    (37.7749, -122.4194), # San Francisco, USA
    (34.0522, -118.2437), # Los Angeles, USA
    (47.6062, -122.3321), # Seattle, USA
    (30.2672, -97.7431),  # Austin, USA
    (39.7392, -104.9903), # Denver, USA
    (25.7617, -80.1918),  # Miami, USA
    (42.3601, -71.0589),  # Boston, USA
    (29.9511, -90.0715),  # New Orleans, USA
    (36.1627, -86.7816),  # Nashville, USA
    (33.4484, -112.0740), # Phoenix, USA
    (40.7608, -111.8910), # Salt Lake City, USA
    (44.4759, -73.2121),  # Burlington, VT, USA
    (34.8697, -111.7610), # Sedona, AZ, USA
    (38.5733, -109.5498), # Moab, UT, USA
    (45.6770, -111.0429), # Bozeman, MT, USA
    (35.5951, -82.5515),  # Asheville, NC, USA
    (35.6870, -105.9378), # Santa Fe, NM, USA
    (35.1983, -111.6513), # Flagstaff, AZ, USA
    (44.3876, -68.2039),  # Bar Harbor, ME, USA
    (44.0582, -121.3153), # Bend, OR, USA
    (32.0809, -81.0912),  # Savannah, GA, USA
    (61.2181, -149.9003), # Anchorage, AK, USA
    (21.3069, -157.8583), # Honolulu, HI, USA
    (43.6532, -79.3832),  # Toronto, Canada
    (49.2827, -123.1207), # Vancouver, Canada
    (45.5017, -73.5673),  # Montreal, Canada
    (51.1784, -115.5708), # Banff, Canada
    (44.6488, -63.5752),  # Halifax, Canada
    (19.4326, -99.1332),  # Mexico City, Mexico
    (20.6597, -103.3496), # Guadalajara, Mexico
    (17.0732, -96.7266),  # Oaxaca, Mexico
    (20.9674, -89.5926),  # Merida, Mexico
    # --- South America ---
    (-23.5505, -46.6333), # Sao Paulo, Brazil
    (-22.9068, -43.1729), # Rio de Janeiro, Brazil
    (-19.9167, -43.9345), # Belo Horizonte, Brazil
    (-25.4284, -49.2733), # Curitiba, Brazil
    (-27.5954, -48.5480), # Florianopolis, Brazil
    (-20.3855, -43.5036), # Ouro Preto, Brazil
    (-12.9714, -38.5014), # Salvador, Brazil
    (-29.3746, -50.8764), # Gramado, Brazil
    (-21.1261, -56.4836), # Bonito, Brazil
    (-34.6037, -58.3816), # Buenos Aires, Argentina
    (-31.4201, -64.1888), # Cordoba, Argentina
    (-32.8895, -68.8458), # Mendoza, Argentina
    (-41.1335, -71.3103), # Bariloche, Argentina
    (-33.4489, -70.6693), # Santiago, Chile
    (-33.0472, -71.6127), # Valparaiso, Chile
    (4.7110, -74.0721),   # Bogota, Colombia
    (6.2442, -75.5812),   # Medellin, Colombia
    (-12.0464, -77.0428), # Lima, Peru
    (-13.5319, -71.9675), # Cusco, Peru
    (-34.9011, -56.1645), # Montevideo, Uruguay
    # --- Asia ---
    (35.6762, 139.6503),  # Tokyo, Japan
    (34.6937, 135.5023),  # Osaka, Japan
    (35.0116, 135.7681),  # Kyoto, Japan
    (43.0618, 141.3545),  # Sapporo, Japan
    (33.5902, 130.4017),  # Fukuoka, Japan
    (36.1461, 137.2522),  # Takayama, Japan
    (36.5613, 136.6562),  # Kanazawa, Japan
    (36.7199, 139.6982),  # Nikko, Japan
    (35.2324, 139.1069),  # Hakone, Japan
    (28.6139, 77.2090),   # New Delhi, India
    (19.0760, 72.8777),   # Mumbai, India
    (12.9716, 77.5946),   # Bengaluru, India
    (13.0827, 80.2707),   # Chennai, India
    (26.9124, 75.7873),   # Jaipur, India
    (9.9312, 76.2673),    # Kochi, India
    (18.5204, 73.8567),   # Pune, India
    (24.5854, 73.7125),   # Udaipur, India
    (10.0889, 77.0595),   # Munnar, India
    (30.0869, 78.2676),   # Rishikesh, India
    (37.5665, 126.9780),  # Seoul, South Korea
    (35.1796, 129.0756),  # Busan, South Korea
    (25.0330, 121.5654),  # Taipei, Taiwan
    (24.1477, 120.6736),  # Taichung, Taiwan
    (13.7563, 100.5018),  # Bangkok, Thailand
    (18.7883, 98.9853),   # Chiang Mai, Thailand
    (19.3582, 98.4405),   # Pai, Thailand
    (3.1390, 101.6869),   # Kuala Lumpur, Malaysia
    (5.4141, 100.3288),   # Penang, Malaysia
    (1.3521, 103.8198),   # Singapore
    (-6.2088, 106.8456),  # Jakarta, Indonesia
    (-8.5069, 115.2625),  # Ubud, Bali, Indonesia
    (-7.7956, 110.3695),  # Yogyakarta, Indonesia
    (10.8231, 106.6297),  # Ho Chi Minh City, Vietnam
    (21.0285, 105.8542),  # Hanoi, Vietnam
    (11.9404, 108.4583),  # Da Lat, Vietnam
    (14.5995, 120.9842),  # Manila, Philippines
    (10.3157, 123.8854),  # Cebu City, Philippines
    (41.0082, 28.9784),   # Istanbul, Turkey
    (39.9334, 32.8597),   # Ankara, Turkey
    (32.0853, 34.7818),   # Tel Aviv, Israel
    (25.2048, 55.2708),   # Dubai, UAE
    # --- Oceania ---
    (-33.8688, 151.2093), # Sydney, Australia
    (-37.8136, 144.9631), # Melbourne, Australia
    (-27.4698, 153.0251), # Brisbane, Australia
    (-31.9505, 115.8605), # Perth, Australia
    (-34.9285, 138.6007), # Adelaide, Australia
    (-42.8821, 147.3272), # Hobart, Australia
    (-28.6474, 153.6020), # Byron Bay, Australia
    (-23.6980, 133.8807), # Alice Springs, Australia
    (-33.9536, 115.0739), # Margaret River, Australia
    (-36.8485, 174.7633), # Auckland, New Zealand
    (-41.2865, 174.7762), # Wellington, New Zealand
    (-45.0312, 168.6626), # Queenstown, New Zealand
    (-43.5321, 172.6362), # Christchurch, New Zealand
    (-38.1368, 176.2497), # Rotorua, New Zealand
    # --- Africa ---
    (-33.9249, 18.4241),  # Cape Town, South Africa
    (-26.2041, 28.0473),  # Johannesburg, South Africa
    (-29.8587, 31.0218),  # Durban, South Africa
    (-33.9321, 18.8602),  # Stellenbosch, South Africa
    (-34.0351, 23.0465),  # Knysna, South Africa
    (-33.9648, 22.4617),  # George, South Africa
    (-1.2921, 36.8219),   # Nairobi, Kenya
    (-4.0435, 39.6682),   # Mombasa, Kenya
    (5.6037, -0.1870),    # Accra, Ghana
    (14.7167, -17.4677),  # Dakar, Senegal
    (31.6295, -7.9811),   # Marrakech, Morocco
    (33.5731, -7.5898),   # Casablanca, Morocco
    (36.8065, 10.1815),   # Tunis, Tunisia
    (-22.5609, 17.0658),  # Windhoek, Namibia
]


def _build_bbox(lat: float, lng: float, delta: float = BBOX_DELTA) -> str:
    min_lon = max(-180.0, lng - delta)
    min_lat = max(-85.0, lat - delta)
    max_lon = min(180.0, lng + delta)
    max_lat = min(85.0, lat + delta)
    return f"{min_lon:.6f},{min_lat:.6f},{max_lon:.6f},{max_lat:.6f}"


def _build_bbox_meters(lat: float, lng: float, radius_m: float) -> str:
    dlat = radius_m / 111320.0
    cos_lat = max(0.2, math.cos(math.radians(lat)))
    dlng = radius_m / (111320.0 * cos_lat)
    min_lon = max(-180.0, lng - dlng)
    min_lat = max(-85.0, lat - dlat)
    max_lon = min(180.0, lng + dlng)
    max_lat = min(85.0, lat + dlat)
    return f"{min_lon:.7f},{min_lat:.7f},{max_lon:.7f},{max_lat:.7f}"


def _haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def _bearing_deg(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lng2 - lng1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def _cache_set(cache: dict, key: Any, value: Any) -> None:
    if len(cache) >= MAX_CACHE_SIZE:
        # Evict oldest quarter
        for old_key in list(cache.keys())[: MAX_CACHE_SIZE // 4]:
            cache.pop(old_key, None)
    cache[key] = (time.monotonic() + NODE_CACHE_TTL_SECONDS, value)


def _cache_get(cache: dict, key: Any) -> Any | None:
    entry = cache.get(key)
    if not entry:
        return None
    expires_at, value = entry
    if time.monotonic() > expires_at:
        cache.pop(key, None)
        return None
    return value


def _parse_pano_record(item: dict[str, Any]) -> PanoRecord | None:
    if item.get("is_pano") is not True:
        return None
    image_id = item.get("id")
    thumb_url = item.get("thumb_2048_url")
    geom = item.get("computed_geometry") or {}
    coords = geom.get("coordinates")
    if (
        not image_id
        or not isinstance(thumb_url, str)
        or not thumb_url
        or not isinstance(coords, list)
        or len(coords) != 2
    ):
        return None
    try:
        lng = float(coords[0])
        lat = float(coords[1])
    except (TypeError, ValueError):
        return None
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0):
        return None

    raw_angle = item.get("computed_compass_angle")
    try:
        compass_angle = float(raw_angle) % 360.0 if raw_angle is not None else 0.0
    except (TypeError, ValueError):
        compass_angle = 0.0

    seq_val = item.get("sequence")
    if isinstance(seq_val, dict):
        seq_val = seq_val.get("id")
    sequence = str(seq_val) if seq_val else None

    rec = PanoRecord(
        id=str(image_id),
        lat=lat,
        lng=lng,
        compass_angle=compass_angle,
        sequence=sequence,
        thumb_2048_url=thumb_url,
    )
    _cache_set(_PANO_CACHE, rec.id, rec)
    return rec


async def _fetch_pano_record(
    client: httpx.AsyncClient, token: str, image_id: str
) -> PanoRecord | None:
    cached = _cache_get(_PANO_CACHE, image_id)
    if cached is not None:
        return cached
    try:
        resp = await client.get(
            f"{MAPILLARY_GRAPH_URL}/{image_id}",
            params={"access_token": token, "fields": MAPILLARY_PANO_FIELDS},
        )
        resp.raise_for_status()
        item = resp.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Mapillary node lookup failed for %s: %s", image_id, exc)
        return None
    return _parse_pano_record(item)


async def _fetch_panos_in_bbox(
    client: httpx.AsyncClient, token: str, bbox: str, limit: int = 50
) -> list[PanoRecord]:
    try:
        resp = await client.get(
            MAPILLARY_IMAGES_URL,
            params={
                "access_token": token,
                "fields": MAPILLARY_PANO_FIELDS,
                "bbox": bbox,
                "is_pano": "true",
                "limit": limit,
            },
        )
        resp.raise_for_status()
        payload = resp.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Mapillary bbox query failed (%s): %s", bbox, exc)
        return []

    records: list[PanoRecord] = []
    for item in payload.get("data") or []:
        rec = _parse_pano_record(item)
        if rec is not None:
            records.append(rec)
    return records


async def _fetch_sequence_ids(
    client: httpx.AsyncClient, token: str, sequence_id: str
) -> list[str]:
    cached = _cache_get(_SEQ_CACHE, sequence_id)
    if cached is not None:
        return cached
    try:
        resp = await client.get(
            f"{MAPILLARY_GRAPH_URL}/image_ids",
            params={"access_token": token, "sequence_id": sequence_id},
        )
        resp.raise_for_status()
        items = resp.json().get("data") or []
        ids = [str(it["id"]) for it in items if it.get("id")]
        _cache_set(_SEQ_CACHE, sequence_id, ids)
        return ids
    except (httpx.HTTPError, ValueError) as exc:
        logger.debug("Mapillary sequence lookup failed for %s: %s", sequence_id, exc)
        return []


def _count_neighbors_within(
    cand: PanoRecord, pool: Iterable[PanoRecord], max_radius_m: float
) -> int:
    count = 0
    for other in pool:
        if other.id == cand.id:
            continue
        dist_m = _haversine_meters(cand.lat, cand.lng, other.lat, other.lng)
        if MIN_NEIGHBOR_DISTANCE_M <= dist_m <= max_radius_m:
            count += 1
            if count >= 2:
                return count
    return count


async def fetch_image_near_seed(
    client: httpx.AsyncClient,
    token: str,
    lat: float,
    lng: float,
    excluded_ids: Iterable[str] = (),
) -> RoundLocation | None:
    """Query Mapillary v4 /images for a 360 pano with at least 2 movable neighbors within ~30 m."""
    excluded = set(excluded_ids)
    panos = await _fetch_panos_in_bbox(client, token, _build_bbox(lat, lng), limit=50)
    if not panos:
        return None

    candidates = [p for p in panos if p.id not in excluded]
    if not candidates:
        return None

    random.shuffle(candidates)

    # First check candidates that already have >=2 neighbors inside the initial 50-image pool
    for cand in candidates:
        if _count_neighbors_within(cand, panos, START_NEIGHBOR_RADIUS_M) >= 2:
            return RoundLocation(
                image_id=cand.id, lat=cand.lat, lng=cand.lng, is_pano=True
            )

    # Fallback: query a tight ~32m box around up to 3 candidates in case 50-item cap hid neighbors
    for cand in candidates[:3]:
        tight_bbox = _build_bbox_meters(cand.lat, cand.lng, START_NEIGHBOR_RADIUS_M)
        local_panos = await _fetch_panos_in_bbox(client, token, tight_bbox, limit=25)
        if _count_neighbors_within(cand, local_panos, START_NEIGHBOR_RADIUS_M) >= 2:
            return RoundLocation(
                image_id=cand.id, lat=cand.lat, lng=cand.lng, is_pano=True
            )

    return None


async def fetch_single_round_location(
    client: httpx.AsyncClient,
    token: str,
    candidate_seeds: list[tuple[float, float]],
    used_image_ids: set[str],
    used_seeds: set[tuple[float, float]],
    lock: asyncio.Lock,
) -> RoundLocation:
    """Try up to MAX_SEED_ATTEMPTS seeds until a movable 360 pano is found."""
    attempts = 0
    while attempts < MAX_SEED_ATTEMPTS:
        async with lock:
            available = [s for s in candidate_seeds if s not in used_seeds]
            if not available:
                available = list(candidate_seeds)
            seed = random.choice(available)
            used_seeds.add(seed)
            excluded_snapshot = set(used_image_ids)

        attempts += 1
        loc = await fetch_image_near_seed(
            client, token, seed[0], seed[1], excluded_ids=excluded_snapshot
        )
        if loc is None:
            continue

        async with lock:
            if loc.image_id in used_image_ids:
                continue
            used_image_ids.add(loc.image_id)
            return loc

    raise RuntimeError(
        "Could not find enough 360° Mapillary panoramas right now. Please try starting again."
    )


def _angular_diff_deg(a: float, b: float) -> float:
    diff = abs(a - b) % 360.0
    return 360.0 - diff if diff > 180.0 else diff


def _merge_close_links(links: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Merge arrows whose bearings are within MERGE_BEARING_DEG, keeping the one closer to ~10m."""
    merged: list[dict[str, Any]] = []
    for cand in links:
        brg = float(cand["bearing"])
        dist = float(cand["distance"])
        conflict_idx: int | None = None
        for idx, existing in enumerate(merged):
            if _angular_diff_deg(brg, float(existing["bearing"])) <= MERGE_BEARING_DEG:
                conflict_idx = idx
                break
        if conflict_idx is None:
            merged.append(cand)
        else:
            prev = merged[conflict_idx]
            if abs(dist - 10.0) < abs(float(prev["distance"]) - 10.0):
                merged[conflict_idx] = cand
    return merged


async def _find_links_for_node(
    client: httpx.AsyncClient, token: str, node: PanoRecord
) -> list[dict[str, Any]]:
    """
    Select clean directional links for `node`:
    1. Sequence forward/backward neighbours (first 360 pano 6-15m away; skip <5m).
    2. Other sequences within 20m differing >40 deg from chosen arrows.
    3. Merge bearings within 30 deg (preferring ~10m distance); max 4 links.
    """
    bbox = _build_bbox_meters(node.lat, node.lng, SIDE_STREET_RADIUS_M)

    if node.sequence:
        nearby_panos, seq_ids = await asyncio.gather(
            _fetch_panos_in_bbox(client, token, bbox, limit=50),
            _fetch_sequence_ids(client, token, node.sequence),
        )
    else:
        nearby_panos = await _fetch_panos_in_bbox(client, token, bbox, limit=50)
        seq_ids = []

    nearby_by_id: dict[str, PanoRecord] = {
        p.id: p for p in nearby_panos if p.id != node.id
    }

    def _to_link(other: PanoRecord, dist_m: float) -> dict[str, Any]:
        brg = _bearing_deg(node.lat, node.lng, other.lat, other.lng)
        return {
            "id": other.id,
            "lat": other.lat,
            "lng": other.lng,
            "bearing": round(brg, 1),
            "distance": round(dist_m, 1),
        }

    chosen: list[dict[str, Any]] = []
    chosen_ids: set[str] = {node.id}

    # 1. Sequence neighbours forward (+1) and backward (-1)
    if seq_ids and node.id in seq_ids:
        idx = seq_ids.index(node.id)
        for step_dir in (1, -1):
            fallback: tuple[PanoRecord, float] | None = None
            for step in range(1, 15):
                n_idx = idx + step_dir * step
                if not (0 <= n_idx < len(seq_ids)):
                    break
                target_id = seq_ids[n_idx]
                if target_id in chosen_ids:
                    continue
                rec = nearby_by_id.get(target_id) or await _fetch_pano_record(
                    client, token, target_id
                )
                if rec is None:
                    continue
                dist_m = _haversine_meters(node.lat, node.lng, rec.lat, rec.lng)
                if dist_m < MIN_NEIGHBOR_DISTANCE_M:
                    continue
                if dist_m > SEQ_FALLBACK_MAX_M:
                    break
                if SEQ_MIN_STEP_M <= dist_m <= SEQ_MAX_STEP_M:
                    chosen.append(_to_link(rec, dist_m))
                    chosen_ids.add(rec.id)
                    fallback = None
                    break
                if fallback is None:
                    fallback = (rec, dist_m)
            if fallback is not None:
                rec, dist_m = fallback
                chosen.append(_to_link(rec, dist_m))
                chosen_ids.add(rec.id)

    # 2. Other sequences (side streets / intersections) within 20m, >40 deg from chosen
    side_candidates: list[tuple[float, dict[str, Any]]] = []
    for other in nearby_by_id.values():
        if other.id in chosen_ids:
            continue
        if node.sequence and other.sequence == node.sequence:
            continue
        dist_m = _haversine_meters(node.lat, node.lng, other.lat, other.lng)
        if dist_m < MIN_NEIGHBOR_DISTANCE_M or dist_m > SIDE_STREET_RADIUS_M:
            continue
        cand = _to_link(other, dist_m)
        side_candidates.append((abs(dist_m - 10.0), cand))

    side_candidates.sort(key=lambda item: item[0])
    for _, cand in side_candidates:
        brg = float(cand["bearing"])
        if all(
            _angular_diff_deg(brg, float(ex["bearing"])) > SIDE_STREET_MIN_DIFF_DEG
            for ex in chosen
        ):
            chosen.append(cand)
            chosen_ids.add(str(cand["id"]))

    # Fallback if sequence had no links (e.g. unsequenced cluster): allow same-bbox panos
    if len(chosen) < 2:
        extra_candidates: list[tuple[float, dict[str, Any]]] = []
        for other in nearby_by_id.values():
            if other.id in chosen_ids:
                continue
            dist_m = _haversine_meters(node.lat, node.lng, other.lat, other.lng)
            if dist_m < MIN_NEIGHBOR_DISTANCE_M or dist_m > SIDE_STREET_RADIUS_M:
                continue
            cand = _to_link(other, dist_m)
            extra_candidates.append((abs(dist_m - 10.0), cand))
        extra_candidates.sort(key=lambda item: item[0])
        for _, cand in extra_candidates:
            brg = float(cand["bearing"])
            if all(
                _angular_diff_deg(brg, float(ex["bearing"])) > SIDE_STREET_MIN_DIFF_DEG
                for ex in chosen
            ):
                chosen.append(cand)
                chosen_ids.add(str(cand["id"]))
                if len(chosen) >= 2:
                    break

    # 3. Merge bearings within 30 deg (keeping closer to ~10m) and cap at 4 arrows
    merged = _merge_close_links(chosen)
    return merged[:MAX_LINKS_PER_NODE]


async def _prewarm_neighbor_nodes(token: str, node_ids: list[str]) -> None:
    """Warm VirtualTour link nodes 1-hop ahead so clicks hit cache immediately."""
    for nid in node_ids:
        if not nid or nid in _PREWARM_IN_FLIGHT:
            continue
        if _cache_get(_NODE_CACHE, (nid, True)) is not None:
            continue
        _PREWARM_IN_FLIGHT.add(nid)
        try:
            await get_tour_node(token, nid, include_links=True, prewarm=False)
        except Exception:
            pass
        finally:
            _PREWARM_IN_FLIGHT.discard(nid)


async def get_tour_node(
    token: str, image_id: str, include_links: bool = True, prewarm: bool = True
) -> dict[str, Any]:
    """Return node image, world coordinates, compass angle, and directional links."""
    if not token:
        raise RuntimeError("MAPILLARY_TOKEN is not configured on the server.")

    cache_key = (image_id, include_links)
    cached = _cache_get(_NODE_CACHE, cache_key)
    if cached is not None:
        if prewarm and include_links and cached.get("links"):
            link_ids = [str(lk["id"]) for lk in cached["links"] if lk.get("id")]
            if link_ids:
                asyncio.create_task(_prewarm_neighbor_nodes(token, link_ids))
        return cached

    if not include_links:
        full_cached = _cache_get(_NODE_CACHE, (image_id, True))
        if full_cached is not None:
            return {**full_cached, "links": []}

    async with httpx.AsyncClient(timeout=12.0) as client:
        node = await _fetch_pano_record(client, token, image_id)
        if node is None:
            raise LookupError(f"360 panorama {image_id} was not found.")
        links = await _find_links_for_node(client, token, node) if include_links else []

    payload = {
        "id": node.id,
        "panorama": node.thumb_2048_url,
        "lat": node.lat,
        "lng": node.lng,
        "compass": round(node.compass_angle, 2),
        "links": links,
    }
    _cache_set(_NODE_CACHE, cache_key, payload)

    if prewarm and include_links and links:
        link_ids = [str(lk["id"]) for lk in links if lk.get("id")]
        if link_ids:
            asyncio.create_task(_prewarm_neighbor_nodes(token, link_ids))

    return payload


async def prefetch_round_locations(
    token: str,
    num_rounds: int,
    timeout_seconds: float = 20.0,
) -> list[RoundLocation]:
    """Pre-fetch `num_rounds` distinct 360 locations and warm node cache for instant round start."""
    if not token:
        raise RuntimeError("MAPILLARY_TOKEN is not configured on the server.")

    candidate_seeds = list(SEED_POINTS)
    random.shuffle(candidate_seeds)
    used_image_ids: set[str] = set()
    used_seeds: set[tuple[float, float]] = set()
    lock = asyncio.Lock()
    semaphore = asyncio.Semaphore(5)

    async with httpx.AsyncClient(timeout=timeout_seconds) as client:
        async def _bounded_fetch() -> RoundLocation:
            async with semaphore:
                return await fetch_single_round_location(
                    client, token, candidate_seeds, used_image_ids, used_seeds, lock
                )

        locations = await asyncio.gather(*[_bounded_fetch() for _ in range(num_rounds)])

    # Pre-warm node cache for starting panos so Round 1+ load immediately
    try:
        await asyncio.gather(
            *(get_tour_node(token, loc.image_id, include_links=True) for loc in locations),
            return_exceptions=True,
        )
    except Exception:
        pass

    return list(locations)
