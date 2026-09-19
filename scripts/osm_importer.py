#!/usr/bin/env python3
"""
RiderSync OpenStreetMap (OSM) Region Extract Downloader & Importer
Targeting India Motoring & Touring Circuits
"""

import os
import sys
import httpx
import asyncio

# Geofabrik regional extracts for India and development
GEOFABRIK_EXTRACTS = {
    "india": "https://download.geofabrik.de/asia/india-latest.osm.pbf",
    "india-south": "https://download.geofabrik.de/asia/india/south-zone-latest.osm.pbf",
    "india-north": "https://download.geofabrik.de/asia/india/north-zone-latest.osm.pbf",
    "india-west": "https://download.geofabrik.de/asia/india/west-zone-latest.osm.pbf",
    "india-east": "https://download.geofabrik.de/asia/india/east-zone-latest.osm.pbf",
    "monaco": "https://download.geofabrik.de/europe/monaco-latest.osm.pbf",
}

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "osm")

async def download_osm_pbf(region: str = "india", output_dir: str = DATA_DIR) -> str:
    os.makedirs(output_dir, exist_ok=True)
    url = GEOFABRIK_EXTRACTS.get(region.lower(), GEOFABRIK_EXTRACTS["india"])
    filename = os.path.basename(url)
    filepath = os.path.join(output_dir, filename)

    print(f"🌐 Fetching OpenStreetMap (OSM) PBF extract for region: '{region}' from {url}...")
    
    async with httpx.AsyncClient(follow_redirects=True, timeout=600.0) as client:
        async with client.stream("GET", url) as response:
            response.raise_for_status()
            with open(filepath, "wb") as f:
                async for chunk in response.aiter_bytes(chunk_size=1024 * 1024):
                    f.write(chunk)

    file_size_mb = os.path.getsize(filepath) / (1024 * 1024)
    print(f"✅ Downloaded OSM extract to '{filepath}' ({file_size_mb:.2f} MB)")
    return filepath

if __name__ == "__main__":
    region = sys.argv[1] if len(sys.argv) > 1 else "india"
    asyncio.run(download_osm_pbf(region))
