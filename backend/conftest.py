import sys
from pathlib import Path

# Automatically add the backend root directory to Python path for pytest
backend_dir = Path(__file__).resolve().parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))
