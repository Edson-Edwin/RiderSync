#!/usr/bin/env python3
"""
RiderSync OpenStreetMap (OSM) Region Extract Downloader & Importer
Phase 2.1 — Get OSM Data Flowing
"""

import os
import sys
import httpx
import asyncio
from typing import Optional

# Geofabrik default region extracts for local development
GEOFABRIK_EXTRACTS = {
    "monaco": "https://download.geofabrik.de/europe/monaco-latest.osm.pbf",
    "liechtenstein": "https://download.geofabrik.de/europe/liechtenstein-latest.osm.pbf",
    "andorra": "https://download.geofabrik.de/europe/andorra-latest.osm.pbf",
}

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "osm")

async def download_osm_pbf(region: str = "monaco", output_dir: str = DATA_DIR) -> str:
    os.makedirs(output_dir, exist_ok=True)
    url = GEOFABRIK_EXTRACTS.get(region.lower(), GEOFABRIK_EXTRACTS["monaco"])
    filename = os.path.basename(url)
    filepath = os.path.join(output_dir, filename)

    print(f"🌐 Fetching OSM PBF extract for region: '{region}' from {url}...")
    
    async with httpx.AsyncClient(follow_redirects=True, timeout=300.0) as client:
        async with client.stream("GET", url) as response:
            response.raise_for_status()
            with open(filepath, "wb") as f:
                async for chunk in response.aiter_bytes(chunk_size=1024 * 1024):
                    f.write(chunk)

    file_size_kb = os.path.getsize(filepath) / 1024
    print(f"✅ Downloaded OSM extract to '{filepath}' ({file_size_kb:.2f} KB)")
    return filepath

if __name__ == "__main__":
    region = sys.argv[1] if len(sys.argv) > 1 else "monaco"
    asyncio.run(download_osm_pbf(region))
