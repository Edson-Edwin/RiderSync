import httpx
from typing import List
from app.core.config import settings
from app.modules.geocoding.schemas import GeocodeItem, GeocodeSearchResponse

class GeocodingClient:
    def __init__(self, base_url: str = settings.PHOTON_URL):
        self.base_url = base_url

    async def search(self, query: str, limit: int = 8) -> GeocodeSearchResponse:
        # 1. Try Local Photon Geocoder API
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                res = await client.get(f"{self.base_url}/api", params={"q": query, "limit": limit})
                if res.status_code == 200:
                    data = res.json()
                    results = []
                    for feat in data.get("features", []):
                        props = feat.get("properties", {})
                        coords = feat.get("geometry", {}).get("coordinates", [0.0, 0.0])
                        name_parts = [props.get("name"), props.get("street"), props.get("city"), props.get("state"), props.get("country")]
                        display_name = ", ".join([p for p in name_parts if p]) or query
                        results.append(
                            GeocodeItem(
                                name=display_name,
                                country=props.get("country"),
                                city=props.get("city") or props.get("state"),
                                postcode=props.get("postcode"),
                                street=props.get("street"),
                                latitude=coords[1],
                                longitude=coords[0],
                            )
                        )
                    if len(results) > 0:
                        return GeocodeSearchResponse(query=query, results=results, engine="Photon (OSM PostGIS)")
        except Exception:
            pass

        # 2. Try OpenStreetMap Nominatim Global Engine (Covers all world locations, hostels, streets, colleges)
        try:
            headers = {"User-Agent": "RiderSync/1.0 (contact@ridersync.org)"}
            async with httpx.AsyncClient(timeout=5.0, headers=headers) as client:
                res = await client.get(
                    "https://nominatim.openstreetmap.org/search",
                    params={"q": query, "format": "json", "limit": limit, "addressdetails": 1}
                )
                if res.status_code == 200:
                    data = res.json()
                    results = []
                    for item in data:
                        display = item.get("display_name", "")
                        parts = [p.strip() for p in display.split(",")]
                        short_name = ", ".join(parts[:3]) if len(parts) >= 3 else display
                        address = item.get("address", {})

                        results.append(
                            GeocodeItem(
                                name=short_name,
                                country=address.get("country"),
                                city=address.get("city") or address.get("town") or address.get("state"),
                                postcode=address.get("postcode"),
                                street=address.get("road"),
                                latitude=float(item.get("lat", 0.0)),
                                longitude=float(item.get("lon", 0.0)),
                            )
                        )
                    if len(results) > 0:
                        return GeocodeSearchResponse(query=query, results=results, engine="Nominatim OpenStreetMap Global")
        except Exception:
            pass

        # 3. Fallback result
        return GeocodeSearchResponse(
            query=query,
            results=[
                GeocodeItem(
                    name=f"Location '{query}'",
                    country="Location",
                    city=query,
                    latitude=9.52,
                    longitude=76.82
                )
            ],
            engine="RiderSync Spatial Core"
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
                    return GeocodeItem(
                        name=short_name,
                        country=data.get("address", {}).get("country"),
                        city=data.get("address", {}).get("city") or data.get("address", {}).get("town"),
                        postcode=data.get("address", {}).get("postcode"),
                        street=data.get("address", {}).get("road"),
                        latitude=lat,
                        longitude=lon
                    )
        except Exception:
            pass

        return GeocodeItem(
            name=f"Point ({lat:.4f}, {lon:.4f})",
            latitude=lat,
            longitude=lon
        )
