#!/usr/bin/env python3
"""
RiderSync GraphHopper Persistent Graph Cache & Scheduled OSM Updater
Handles atomic downloading of fresh OpenStreetMap (OSM) PBF extracts,
graph cache invalidation, and seamless GraphHopper container restarts.
"""

import os
import sys
import shutil
import time
import httpx
import subprocess
from pathlib import Path

# Paths & Settings
BASE_DIR = Path(__file__).resolve().parent.parent
DATA_OSM_DIR = BASE_DIR / "data" / "osm"
DEFAULT_OSM_URL = "https://download.geofabrik.de/asia/india-latest.osm.pbf"
CONTAINER_NAME = "roadsync_graphhopper"

def download_fresh_pbf(url: str = DEFAULT_OSM_URL, target_dir: Path = DATA_OSM_DIR) -> Path:
    """Downloads fresh PBF file atomically to prevent partial reads."""
    target_dir.mkdir(parents=True, exist_ok=True)
    temp_file = target_dir / "india-latest.osm.pbf.tmp"
    final_file = target_dir / "data.pbf"

    print(f"📥 Downloading latest India OSM extract from {url}...")
    start_time = time.time()
    
    with httpx.stream("GET", url, follow_redirects=True, timeout=600.0) as response:
        response.raise_for_status()
        with open(temp_file, "wb") as f:
            for chunk in response.iter_bytes(chunk_size=1024 * 1024):
                f.write(chunk)

    elapsed = time.time() - start_time
    file_size_mb = temp_file.stat().st_size / (1024 * 1024)
    print(f"✅ Download complete: {file_size_mb:.2f} MB in {elapsed:.1f} seconds.")

    # Atomic move to data.pbf (which GraphHopper uses)
    shutil.move(str(temp_file), str(final_file))
    print(f"🚚 Moved fresh PBF to '{final_file}'")
    return final_file

def invalidate_graph_cache(data_dir: Path = DATA_OSM_DIR):
    """Removes old compiled graph cache directories to force re-indexing on updated OSM PBF."""
    cache_patterns = ["*.pbf-gh", "graph-cache", "*.gh"]
    found_caches = []
    
    for pattern in cache_patterns:
        for p in data_dir.glob(pattern):
            found_caches.append(p)

    if not found_caches:
        print("ℹ️ No legacy graph cache directories found. GraphHopper will index from scratch.")
        return

    for cache_path in found_caches:
        print(f"🗑️ Clearing old graph cache: '{cache_path}'")
        if cache_path.is_dir():
            shutil.rmtree(cache_path)
        else:
            cache_path.unlink()

def restart_graphhopper_container(container_name: str = CONTAINER_NAME):
    """Restarts GraphHopper docker container to trigger new graph build/load."""
    print(f"🔄 Triggering restart for Docker container '{container_name}'...")
    try:
        res = subprocess.run(["docker", "restart", container_name], capture_output=True, text=True, check=True)
        print(f"✅ Container restart output: {res.stdout.strip()}")
    except Exception as e:
        print(f"⚠️ Warning: Could not restart container '{container_name}': {e}")
        print("👉 You can manually restart using: docker compose restart graphhopper")

def main():
    print("==========================================================")
    print("🚀 RiderSync - GraphHopper & India OSM Graph Update Engine")
    print("==========================================================")
    
    force_update = "--force" in sys.argv
    osm_url = DEFAULT_OSM_URL
    
    for arg in sys.argv[1:]:
        if arg.startswith("http://") or arg.startswith("https://"):
            osm_url = arg

    download_fresh_pbf(osm_url)
    invalidate_graph_cache()
    restart_graphhopper_container()

    print("==========================================================")
    print("✨ Graph update cycle complete! GraphHopper is re-indexing.")
    print("==========================================================")

if __name__ == "__main__":
    main()
