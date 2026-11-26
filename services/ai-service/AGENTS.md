# AI and analytics service

The Python 3.11 FastAPI application in `main.py` owns `/health`, `/api/v1/ai/optimize-route` and `/api/v1/ai/safety-score`. The route handler sorts waypoints by coordinates. The score handler applies explicit penalties to ride inputs and clamps the result to 0–100. Describe these results as heuristics. Claims about road legality, arrival times or crash prediction require independent validation.

Keep request fields, defaults and units compatible with existing callers. When changing route handling, check the two-waypoint minimum, output ordering and region. For scoring changes cover threshold boundaries, score bounds and the matching risk label. Keep raw rider positions and behavior out of logs and shared fixtures.

Run these commands from `services/ai-service/` in a Python 3.11 virtual environment. The tests use FastAPI’s in-process client and need no container, API key or model download.

```sh
python -m pip install -r requirements.txt pytest
python -m pytest -q test_ai_service.py
```

For a local HTTP check, run `python -m uvicorn main:app --host 127.0.0.1 --port 8086` and request `/health`.
