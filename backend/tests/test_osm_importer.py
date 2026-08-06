import pytest
import os
import sys

# Add root scripts directory to sys.path
root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
scripts_dir = os.path.join(root_dir, "scripts")
if scripts_dir not in sys.path:
    sys.path.insert(0, scripts_dir)

from osm_importer import download_osm_pbf


@pytest.mark.anyio
async def test_download_osm_pbf_chunked_streaming(tmp_path):
    output_dir = str(tmp_path)
    filepath = await download_osm_pbf(region="monaco", output_dir=output_dir)

    assert os.path.exists(filepath)
    assert filepath.endswith("monaco-latest.osm.pbf")
    assert os.path.getsize(filepath) > 0
