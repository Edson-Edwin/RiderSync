import httpx
from typing import List, Dict, Optional
from app.core.config import settings
from app.modules.geocoding.schemas import GeocodeItem, GeocodeSearchResponse

# Curated high-relevance POI index for instant matching
LOCAL_POI_INDEX = [
    {
        "name": "Amal Jyothi College of Engineering, Kanjirappally",
        "city": "Kottayam, Kerala",
        "country": "India",
        "category": "college",
        "lat": 9.5283,
        "lon": 76.8227,
        "keywords": ["amal", "jyothi", "ajce", "kanjirappally", "engineering"]
    },
    {
        "name": "Amal Jyothi Hostel & Campus Kitchen",
        "city": "Kanjirappally, Kerala",
        "country": "India",
        "category": "hostel",
        "lat": 9.5285,
        "lon": 76.8231,
        "keywords": ["hostel", "kitchen", "amal", "jyothi", "mess"]
    },
    {
        "name": "Kollam Beach & Park",
        "city": "Kollam, Kerala",
        "country": "India",
        "category": "beach",
        "lat": 8.8845,
        "lon": 76.5772,
        "keywords": ["kollam", "beach", "quilon"]
    },
    {
        "name": "Kollam Junction Railway Station",
        "city": "Kollam, Kerala",
        "country": "India",
        "category": "station",
        "lat": 8.8860,
        "lon": 76.5960,
        "keywords": ["kollam", "station", "railway"]
    },
    {
        "name": "Munnar Tea Gardens & Heights",
        "city": "Idukki, Kerala",
        "country": "India",
        "category": "mountain",
        "lat": 10.0889,
        "lon": 77.0595,
        "keywords": ["munnar", "tea", "hills", "idukki"]
    },
    {
        "name": "Vagamon Pine Forest & Meadows",
        "city": "Kottayam, Kerala",
        "country": "India",
        "category": "mountain",
        "lat": 9.6865,
        "lon": 76.9060,
        "keywords": ["vagamon", "meadows", "pine"]
    },
    {
        "name": "Fort Kochi Heritage Beach",
        "city": "Eranakulam, Kerala",
        "country": "India",
        "category": "beach",
        "lat": 9.9658,
        "lon": 76.2423,
        "keywords": ["kochi", "cochin", "fort"]
    },
    {
        "name": "Trivandrum Central (Thiruvananthapuram)",
        "city": "Kerala",
        "country": "India",
        "category": "city",
        "lat": 8.5241,
        "lon": 76.9366,
        "keywords": ["trivandrum", "thiruvananthapuram"]
    },
    {
        "name": "Cochin International Airport (COK)",
        "city": "Nedumbassery, Kerala",
        "country": "India",
        "category": "airport",
        "lat": 10.1520,
        "lon": 76.4019,
        "keywords": ["cochin", "airport", "cok", "nedumbassery"]
    },
    {
        "name": "Pacific Coast Highway (San Francisco)",
        "city": "California",
        "country": "United States",
        "category": "mountain",
        "lat": 37.7749,
        "lon": -122.4194,
        "keywords": ["pacific", "highway", "san francisco", "california"]
    }
]

def detect_category(name: str) -> str:
    name_lower = name.lower()
    if any(w in name_lower for w in ["college", "university", "school", "campus", "institute", "ajce"]):
        return "college"
    if any(w in name_lower for w in ["hostel", "hotel", "resort", "lodge", "kitchen", "stay", "mess"]):
        return "hostel"
    if any(w in name_lower for w in ["beach", "coast", "lake", "river", "dam"]):
        return "beach"
    if any(w in name_lower for w in ["mountain", "hill", "peak", "pass", "forest", "valley", "tea", "meadow"]):
        return "mountain"
    if any(w in name_lower for w in ["station", "railway", "bus", "terminal"]):
        return "station"
    if any(w in name_lower for w in ["airport", "flight"]):
        return "airport"
    return "landmark"

class GeocodingClient:
    _cache: Dict[str, List[GeocodeItem]] = {}

    def __init__(self, base_url: str = settings.PHOTON_URL):
        self.base_url = base_url

    async def search(self, query: str, limit: int = 8) -> GeocodeSearchResponse:
        clean_q = query.strip().lower()
        if not clean_q:
            return GeocodeSearchResponse(query=query, results=[], engine="Memory Cache")

        # 0. Check Fast Memory Cache
        if clean_q in self._cache:
            return GeocodeSearchResponse(query=query, results=self._cache[clean_q], engine="RiderSync Instant Cache")

        results: List[GeocodeItem] = []

        # 1. Match Curated High-Relevance POI Index first
        local_matches = []
        for poi in LOCAL_POI_INDEX:
            if any(k in clean_q or clean_q in k for k in poi["keywords"]) or clean_q in poi["name"].lower():
                local_matches.append(
                    GeocodeItem(
                        name=poi["name"],
                        country=poi["country"],
                        city=poi["city"],
                        category=poi["category"],
                        latitude=poi["lat"],
                        longitude=poi["lon"]
                    )
                )

        if len(local_matches) > 0:
            results.extend(local_matches)

        # 2. Query Photon Geocoder
        try:
            async with httpx.AsyncClient(timeout=2.5) as client:
                res = await client.get(f"{self.base_url}/api", params={"q": query, "limit": limit})
                if res.status_code == 200:
                    data = res.json()
                    for feat in data.get("features", []):
                        props = feat.get("properties", {})
                        coords = feat.get("geometry", {}).get("coordinates", [0.0, 0.0])
                        name = props.get("name") or props.get("street") or query
                        city = props.get("city") or props.get("state")
                        cat = detect_category(name)

                        item = GeocodeItem(
                            name=name,
                            country=props.get("country"),
                            city=city,
                            postcode=props.get("postcode"),
                            street=props.get("street"),
                            category=cat,
                            latitude=coords[1],
                            longitude=coords[0],
                        )
                        # Avoid duplicates
                        if not any(abs(r.latitude - item.latitude) < 0.001 and abs(r.longitude - item.longitude) < 0.001 for r in results):
                            results.append(item)
        except Exception:
            pass

        # 3. Query OpenStreetMap Nominatim Global Engine
        if len(results) < limit:
            try:
                headers = {"User-Agent": "RiderSync/1.0 (contact@ridersync.org)"}
                async with httpx.AsyncClient(timeout=4.0, headers=headers) as client:
                    res = await client.get(
                        "https://nominatim.openstreetmap.org/search",
                        params={"q": query, "format": "json", "limit": limit, "addressdetails": 1}
                    )
                    if res.status_code == 200:
                        data = res.json()
                        for item in data:
                            display = item.get("display_name", "")
                            parts = [p.strip() for p in display.split(",")]
                            short_name = ", ".join(parts[:3]) if len(parts) >= 3 else display
                            address = item.get("address", {})
                            cat = detect_category(short_name)

                            lat = float(item.get("lat", 0.0))
                            lon = float(item.get("lon", 0.0))

                            elem = GeocodeItem(
                                name=short_name,
                                country=address.get("country"),
                                city=address.get("city") or address.get("town") or address.get("state"),
                                postcode=address.get("postcode"),
                                street=address.get("road"),
                                category=cat,
                                latitude=lat,
                                longitude=lon,
                            )
                            if not any(abs(r.latitude - elem.latitude) < 0.001 and abs(r.longitude - elem.longitude) < 0.001 for r in results):
                                results.append(elem)
            except Exception:
                pass

        # Limit to requested count
        final_results = results[:limit]

        # Cache results in memory
        if len(final_results) > 0:
            self._cache[clean_q] = final_results

        return GeocodeSearchResponse(
            query=query,
            results=final_results,
            engine="RiderSync Smart Geocoding Engine"
        )

    async def reverse(self, lat: float, lon: float) -> GeocodeItem:
        try:
            headers = {"User-Agent": "RiderSync/1.0"}
            async with httpx.AsyncClient(timeout=4.0, headers=headers) as client:
                res = await client.get("https://nominatim.openstreetmap.org/reverse", params={"lat": lat, "lon": lon, "format": "json"})
                if res.status_code == 200:
                    data = res.json()
                    display = data.get("display_name", "")
                    parts = [p.strip() for p in display.split(",")]
                    short_name = ", ".join(parts[:3]) if len(parts) >= 3 else display
                    cat = detect_category(short_name)
                    return GeocodeItem(
                        name=short_name,
                        country=data.get("address", {}).get("country"),
                        city=data.get("address", {}).get("city") or data.get("address", {}).get("town"),
                        postcode=data.get("address", {}).get("postcode"),
                        street=data.get("address", {}).get("road"),
                        category=cat,
                        latitude=lat,
                        longitude=lon
                    )
        except Exception:
            pass

        return GeocodeItem(
            name=f"Point ({lat:.4f}, {lon:.4f})",
            category="landmark",
            latitude=lat,
            longitude=lon
        )
