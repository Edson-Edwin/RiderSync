import asyncio
import httpx
import math
import re
from typing import List, Dict, Optional
from app.core.config import settings
from app.modules.geocoding.schemas import GeocodeItem, GeocodeSearchResponse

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
        "name": "HP Fuel Station (Petrol Pump), Kanjirappally",
        "city": "Kottayam, Kerala",
        "country": "India",
        "category": "fuel",
        "lat": 9.5260,
        "lon": 76.8210,
        "keywords": ["hp", "fuel", "petrol", "pump", "gas", "kanjirappally"]
    },
    {
        "name": "Indian Oil Petrol Pump & EV Charging, Kanjirappally",
        "city": "Kottayam, Kerala",
        "country": "India",
        "category": "fuel",
        "lat": 9.5310,
        "lon": 76.8240,
        "keywords": ["indian oil", "ioc", "petrol", "fuel", "ev"]
    },
    {
        "name": "Royal Enfield Garage & Motorcycle Workshop",
        "city": "Kanjirappally, Kerala",
        "country": "India",
        "category": "mechanic",
        "lat": 9.5290,
        "lon": 76.8250,
        "keywords": ["royal enfield", "mechanic", "workshop", "bike", "service", "garage", "repair"]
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
        "name": "Khardung La Pass Viewpoint (Highest Motoring Pass)",
        "city": "Leh, Ladakh",
        "country": "India",
        "category": "mountain",
        "lat": 34.2787,
        "lon": 77.6047,
        "keywords": ["khardung", "la", "pass", "leh", "ladakh", "highest"]
    },
    {
        "name": "Pangong Tso High Altitude Lake",
        "city": "Leh, Ladakh",
        "country": "India",
        "category": "mountain",
        "lat": 33.7595,
        "lon": 78.6674,
        "keywords": ["pangong", "tso", "lake", "ladakh"]
    },
    {
        "name": "Nandi Hills Sunset & Rider Point",
        "city": "Chikkaballapur, Karnataka",
        "country": "India",
        "category": "mountain",
        "lat": 13.3702,
        "lon": 77.6835,
        "keywords": ["nandi", "hills", "bengaluru", "bangalore"]
    },
    {
        "name": "Manali Mall Road & Solang Valley Base",
        "city": "Kullu, Himachal Pradesh",
        "country": "India",
        "category": "mountain",
        "lat": 32.2432,
        "lon": 77.1892,
        "keywords": ["manali", "solang", "himachal"]
    },
    {
        "name": "Marine Drive Promenade",
        "city": "Mumbai, Maharashtra",
        "country": "India",
        "category": "city",
        "lat": 18.9440,
        "lon": 72.8230,
        "keywords": ["marine", "drive", "mumbai", "bombay"]
    },
    {
        "name": "Baga Beach North Coastal Drive",
        "city": "Bardez, Goa",
        "country": "India",
        "category": "beach",
        "lat": 15.5553,
        "lon": 73.7517,
        "keywords": ["baga", "beach", "goa", "coastal"]
    },
    {
        "name": "India Gate Radial Circle",
        "city": "New Delhi",
        "country": "India",
        "category": "landmark",
        "lat": 28.6129,
        "lon": 77.2295,
        "keywords": ["india", "gate", "delhi"]
    },
    {
        "name": "Umling La Pass (Highest Motorable Pass in the World 19,024 ft)",
        "city": "Demchok, Ladakh",
        "country": "India",
        "category": "mountain",
        "lat": 32.6934,
        "lon": 79.2818,
        "keywords": ["umling", "la", "demchok", "ladakh", "highest"]
    },
    {
        "name": "Lakkidi Viewpoint (Wayanad 9 Hairpin Ghat Road)",
        "city": "Wayanad, Kerala",
        "country": "India",
        "category": "mountain",
        "lat": 11.5167,
        "lon": 76.0167,
        "keywords": ["wayanad", "lakkidi", "ghat", "hairpin", "kerala"]
    },
    {
        "name": "Valparai 40 Hairpin Bends Scenic Highway",
        "city": "Coimbatore, Tamil Nadu",
        "country": "India",
        "category": "mountain",
        "lat": 10.3267,
        "lon": 76.9554,
        "keywords": ["valparai", "hairpin", "pollachi", "tamil nadu"]
    },
    {
        "name": "Mullayanagiri Peak (Highest Peak in Karnataka)",
        "city": "Chikmagalur, Karnataka",
        "country": "India",
        "category": "mountain",
        "lat": 13.3907,
        "lon": 75.7214,
        "keywords": ["mullayanagiri", "chikmagalur", "karnataka", "peak"]
    },
    {
        "name": "Agumbe Ghat Rainforest & Sunset Point",
        "city": "Shimoga, Karnataka",
        "country": "India",
        "category": "mountain",
        "lat": 13.5042,
        "lon": 75.0932,
        "keywords": ["agumbe", "ghat", "rainforest", "shimoga"]
    },
    {
        "name": "Tamhini Ghat Monsoon Rider Highway",
        "city": "Pune, Maharashtra",
        "country": "India",
        "category": "mountain",
        "lat": 18.4724,
        "lon": 73.4352,
        "keywords": ["tamhini", "ghat", "pune", "maharashtra"]
    },
    {
        "name": "Spiti Valley Kaza High Altitude Circuit",
        "city": "Lahaul & Spiti, Himachal Pradesh",
        "country": "India",
        "category": "mountain",
        "lat": 32.2276,
        "lon": 78.0710,
        "keywords": ["spiti", "kaza", "kunzum", "himachal"]
    },
    {
        "name": "Dhanushkodi End of India Ghost Town Road",
        "city": "Rameswaram, Tamil Nadu",
        "country": "India",
        "category": "beach",
        "lat": 9.1764,
        "lon": 79.4146,
        "keywords": ["dhanushkodi", "rameswaram", "end of india", "coastal"]
    },
    {
        "name": "Dawki Umngot River & Living Root Bridges",
        "city": "West Jaintia Hills, Meghalaya",
        "country": "India",
        "category": "landmark",
        "lat": 25.1843,
        "lon": 92.0182,
        "keywords": ["dawki", "shillong", "cherrapunji", "meghalaya"]
    }
]

def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    R = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat / 2)**2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon / 2)**2
    c = 2 * math.asin(math.sqrt(a))
    return R * c

def detect_category(name: str, tags: dict = None) -> str:
    tags = tags or {}
    amenity = tags.get("amenity", "").lower()
    shop = tags.get("shop", "").lower()
    craft = tags.get("craft", "").lower()
    name_lower = name.lower()

    if amenity in ["fuel", "charging_station"] or any(w in name_lower for w in ["petrol", "fuel", "gas station", "ev charging", "indian oil", "hp petrol", "shell"]):
        return "fuel"
    if shop in ["motorcycle", "car", "car_repair", "bicycle"] or craft in ["motorcycle", "car_repair", "mechanic"] or any(w in name_lower for w in ["mechanic", "workshop", "garage", "repair", "service center", "royal enfield", "honda service", "yamaha"]):
        return "mechanic"
    if amenity in ["restaurant", "fast_food", "cafe", "food_court", "pub", "bar"] or shop in ["bakery", "supermarket", "convenience", "grocery"] or any(w in name_lower for w in ["food", "kitchen", "cafe", "coffee", "restaurant", "bakery", "burger", "pizza", "diner", "supermarket", "grocery", "mall"]):
        return "food"
    if amenity in ["hospital", "clinic", "pharmacy", "doctors"] or any(w in name_lower for w in ["hospital", "clinic", "pharmacy", "medical", "doctor", "health"]):
        return "hospital"
    if amenity in ["atm", "bank"] or any(w in name_lower for w in ["atm", "bank", "financial"]):
        return "atm"
    if any(w in name_lower for w in ["college", "university", "school", "campus", "institute", "ajce"]):
        return "college"
    if any(w in name_lower for w in ["hostel", "hotel", "resort", "lodge", "stay"]):
        return "hostel"
    if any(w in name_lower for w in ["beach", "coast", "lake", "river", "dam"]):
        return "beach"
    if any(w in name_lower for w in ["mountain", "hill", "peak", "pass", "forest", "valley"]):
        return "mountain"
    if any(w in name_lower for w in ["station", "railway", "bus"]):
        return "station"
    if any(w in name_lower for w in ["airport"]):
        return "airport"
    if shop:
        return "shop"
    return "landmark"


class GeocodingClient:
    _cache: Dict[str, List[GeocodeItem]] = {}
    _reverse_cache: Dict[str, GeocodeItem] = {}

    def __init__(self, base_url: str = settings.PHOTON_URL):
        self.base_url = base_url
        self._shared_client: Optional[httpx.AsyncClient] = None

    async def _get_client(self) -> httpx.AsyncClient:
        if self._shared_client is None or self._shared_client.is_closed:
            headers = {"User-Agent": "RiderSync/1.0 (contact@ridersync.org)"}
            self._shared_client = httpx.AsyncClient(
                headers=headers,
                limits=httpx.Limits(max_keepalive_connections=30, max_connections=100),
                timeout=httpx.Timeout(connect=1.0, read=2.5, write=1.0, pool=2.0)
            )
        return self._shared_client

    async def close(self):
        if self._shared_client and not self._shared_client.is_closed:
            await self._shared_client.aclose()

    async def _search_photon(self, client: httpx.AsyncClient, searchTerm: str, limit: int, lat: Optional[float], lon: Optional[float]) -> List[GeocodeItem]:
        items: List[GeocodeItem] = []
        params = {"q": searchTerm, "limit": limit}
        if lat is not None and lon is not None:
            params["lat"] = lat
            params["lon"] = lon

        target_urls = [f"{self.base_url}/api"]
        if "localhost" in self.base_url or "127.0.0.1" in self.base_url:
            target_urls.append("https://photon.komoot.io/api")

        for url in target_urls:
            try:
                res = await asyncio.wait_for(client.get(url, params=params), timeout=1.2)
                if res.status_code == 200:
                    data = res.json()
                    for feat in data.get("features", []):
                        props = feat.get("properties", {})
                        coords = feat.get("geometry", {}).get("coordinates", [0.0, 0.0])
                        name = props.get("name") or props.get("street") or searchTerm
                        city = props.get("city") or props.get("state")
                        cat = detect_category(name, props)
                        item_lat = coords[1]
                        item_lon = coords[0]
                        dist = haversine_km(lat, lon, item_lat, item_lon) if lat is not None and lon is not None else None
                        dist_str = f" ({dist:.1f} km away)" if dist is not None else ""
                        formatted_name = f"{name}{dist_str}"
                        items.append(
                            GeocodeItem(
                                name=formatted_name,
                                country=props.get("country"),
                                city=city,
                                postcode=props.get("postcode"),
                                street=props.get("street"),
                                category=cat,
                                latitude=item_lat,
                                longitude=item_lon,
                            )
                        )
                    if items:
                        break
            except Exception:
                continue
        return items

    async def _search_nominatim(self, client: httpx.AsyncClient, searchTerm: str, limit: int, lat: Optional[float], lon: Optional[float]) -> List[GeocodeItem]:
        items: List[GeocodeItem] = []
        try:
            params = {
                "q": searchTerm,
                "format": "json",
                "limit": limit,
                "addressdetails": 1,
                "extratags": 1
            }
            if lat is not None and lon is not None:
                params["lat"] = lat
                params["lon"] = lon

            res = await asyncio.wait_for(
                client.get("https://nominatim.openstreetmap.org/search", params=params),
                timeout=1.2
            )
            if res.status_code == 200:
                data = res.json()
                for item in data:
                    display = item.get("display_name", "")
                    parts = [p.strip() for p in display.split(",")]
                    short_name = ", ".join(parts[:3]) if len(parts) >= 3 else display
                    address = item.get("address", {})
                    tags = item.get("extratags", {})
                    cat = detect_category(short_name, tags)
                    item_lat = float(item.get("lat", 0.0))
                    item_lon = float(item.get("lon", 0.0))
                    dist = haversine_km(lat, lon, item_lat, item_lon) if lat is not None and lon is not None else None
                    dist_str = f" ({dist:.1f} km away)" if dist is not None else ""
                    formatted_name = f"{short_name}{dist_str}"
                    items.append(
                        GeocodeItem(
                            name=formatted_name,
                            country=address.get("country"),
                            city=address.get("city") or address.get("town") or address.get("state"),
                            postcode=address.get("postcode"),
                            street=address.get("road"),
                            category=cat,
                            latitude=item_lat,
                            longitude=item_lon,
                        )
                    )
        except Exception:
            pass
        return items

    async def _search_overpass(self, client: httpx.AsyncClient, searchTerm: str, lat: float, lon: float) -> List[GeocodeItem]:
        items: List[GeocodeItem] = []
        amenity_queries = {
            "atm": 'node["amenity"="atm"];node["amenity"="bank"]',
            "bank": 'node["amenity"="bank"];node["amenity"="atm"]',
            "hospital": 'node["amenity"="hospital"];node["amenity"="clinic"];node["amenity"="pharmacy"]',
            "clinic": 'node["amenity"="clinic"];node["amenity"="hospital"]',
            "pharmacy": 'node["amenity"="pharmacy"]',
            "fuel": 'node["amenity"="fuel"]',
            "petrol": 'node["amenity"="fuel"]',
            "gas": 'node["amenity"="fuel"]',
            "mechanic": 'node["shop"="motorcycle"];node["craft"="mechanic"];node["shop"="car_repair"]',
            "workshop": 'node["shop"="motorcycle"];node["craft"="mechanic"]',
            "garage": 'node["shop"="motorcycle"];node["shop"="car_repair"]',
            "cafe": 'node["amenity"="cafe"]',
            "coffee": 'node["amenity"="cafe"]',
            "restaurant": 'node["amenity"="restaurant"]',
            "food": 'node["amenity"="restaurant"];node["amenity"="fast_food"]',
            "hotel": 'node["tourism"="hotel"];node["tourism"="guest_house"]',
            "supermarket": 'node["shop"="supermarket"]',
            "shop": 'node["shop"]'
        }

        tokens = [t.strip() for t in searchTerm.split() if len(t.strip()) >= 2]
        first_token = tokens[0] if tokens else searchTerm

        if len(first_token) < 2:
            return items

        try:
            if searchTerm in amenity_queries:
                tag_selector = amenity_queries[searchTerm]
                overpass_ql = f'[out:json][timeout:2];({tag_selector}(around:30000,{lat},{lon}););out center 15;'
            else:
                safe_token = re.sub(r'[^a-zA-Z0-9]', '', first_token)
                overpass_ql = f'[out:json][timeout:2];nwr["name"~"{safe_token}",i](around:30000,{lat},{lon});out center 15;'

            res = await asyncio.wait_for(
                client.get(f"https://overpass-api.de/api/interpreter?data={httpx.URL(overpass_ql)}"),
                timeout=1.2
            )
            if res.status_code == 200:
                data = res.json()
                for elem in data.get("elements", []):
                    tags = elem.get("tags", {})
                    name = tags.get("name") or tags.get("name:ml") or tags.get("name:en") or tags.get("operator") or tags.get("brand")
                    n_lat = elem.get("lat") or (elem.get("center", {}).get("lat") if "center" in elem else None)
                    n_lon = elem.get("lon") or (elem.get("center", {}).get("lon") if "center" in elem else None)

                    if name and n_lat and n_lon:
                        name_lower = name.lower()
                        if all(tok in name_lower for tok in tokens):
                            dist = haversine_km(lat, lon, n_lat, n_lon)
                            cat = detect_category(name, tags)
                            formatted = f"{name} ({dist:.1f} km away)"
                            items.append(
                                GeocodeItem(
                                    name=formatted,
                                    city=tags.get("addr:city") or tags.get("addr:suburb") or tags.get("addr:district") or "Local Area",
                                    country="India",
                                    category=cat,
                                    latitude=n_lat,
                                    longitude=n_lon
                                )
                            )
        except Exception:
            pass
        return items

    async def search(self, query: str, limit: int = 15, lat: Optional[float] = None, lon: Optional[float] = None) -> GeocodeSearchResponse:
        clean_q = query.strip().lower()
        if not clean_q:
            return GeocodeSearchResponse(query=query, results=[], engine="Memory Cache")

        searchTerm = clean_q.replace("near me", "").replace("nearby", "").strip()
        if not searchTerm:
            searchTerm = "point of interest"

        grid_lat = round(lat, 2) if lat is not None else None
        grid_lon = round(lon, 2) if lon is not None else None
        cache_key = f"{clean_q}_{grid_lat}_{grid_lon}"

        if cache_key in self._cache:
            return GeocodeSearchResponse(query=query, results=self._cache[cache_key], engine="RiderSync Instant Cache")

        results: List[GeocodeItem] = []
        client = await self._get_client()

        # 1. Local POI Index Search (Instant CPU lookup)
        for poi in LOCAL_POI_INDEX:
            if any(k in searchTerm or searchTerm in k for k in poi["keywords"]) or searchTerm in poi["name"].lower():
                dist = haversine_km(lat, lon, poi["lat"], poi["lon"]) if lat is not None and lon is not None else None
                dist_str = f" ({dist:.1f} km away)" if dist is not None else ""
                elem = GeocodeItem(
                    name=f"{poi['name']}{dist_str}",
                    country=poi["country"],
                    city=poi["city"],
                    category=poi["category"],
                    latitude=poi["lat"],
                    longitude=poi["lon"]
                )
                if not any(abs(r.latitude - elem.latitude) < 0.0005 and abs(r.longitude - elem.longitude) < 0.0005 for r in results):
                    results.append(elem)

        # 2. Parallel Fetch from Remote APIs (Photon, Nominatim, Overpass)
        tasks = [
            self._search_photon(client, searchTerm, limit, lat, lon),
            self._search_nominatim(client, searchTerm, limit, lat, lon)
        ]
        if lat is not None and lon is not None:
            tasks.append(self._search_overpass(client, searchTerm, lat, lon))

        fetched_responses = await asyncio.gather(*tasks, return_exceptions=True)

        for res_list in fetched_responses:
            if isinstance(res_list, list):
                for item in res_list:
                    if not any(abs(r.latitude - item.latitude) < 0.0005 and abs(r.longitude - item.longitude) < 0.0005 for r in results):
                        results.append(item)

        # 3. Fallback if no results returned
        if not results:
            fallback_lat = lat if lat is not None else (37.7749 if "san francisco" in clean_q else 9.5283)
            fallback_lon = lon if lon is not None else (-122.4194 if "san francisco" in clean_q else 76.8227)
            results.append(
                GeocodeItem(
                    name=f"{query.strip().title()} (Spatial Location)",
                    city="Region",
                    country="Global",
                    category=detect_category(query),
                    latitude=fallback_lat,
                    longitude=fallback_lon
                )
            )

        if lat is not None and lon is not None:
            results.sort(key=lambda r: haversine_km(lat, lon, r.latitude, r.longitude))

        final_results = results[:limit]
        if len(final_results) > 0:
            if len(self._cache) > 500:
                self._cache.clear()
            self._cache[cache_key] = final_results

        return GeocodeSearchResponse(
            query=query,
            results=final_results,
            engine="RiderSync High-Speed Parallel Spatial Engine"
        )

    async def reverse(self, lat: float, lon: float) -> GeocodeItem:
        rev_key = f"{round(lat, 4)}_{round(lon, 4)}"
        if rev_key in self._reverse_cache:
            return self._reverse_cache[rev_key]

        try:
            client = await self._get_client()
            res = await asyncio.wait_for(
                client.get("https://nominatim.openstreetmap.org/reverse", params={"lat": lat, "lon": lon, "format": "json", "extratags": 1}),
                timeout=1.5
            )
            if res.status_code == 200:
                data = res.json()
                display = data.get("display_name", "")
                parts = [p.strip() for p in display.split(",")]
                short_name = ", ".join(parts[:3]) if len(parts) >= 3 else display
                tags = data.get("extratags", {})
                cat = detect_category(short_name, tags)
                result_item = GeocodeItem(
                    name=short_name,
                    country=data.get("address", {}).get("country"),
                    city=data.get("address", {}).get("city") or data.get("address", {}).get("town"),
                    postcode=data.get("address", {}).get("postcode"),
                    street=data.get("address", {}).get("road"),
                    category=cat,
                    latitude=lat,
                    longitude=lon
                )
                if len(self._reverse_cache) > 500:
                    self._reverse_cache.clear()
                self._reverse_cache[rev_key] = result_item
                return result_item
        except Exception:
            pass

        return GeocodeItem(
            name=f"Point ({lat:.4f}, {lon:.4f})",
            category="landmark",
            latitude=lat,
            longitude=lon
        )

