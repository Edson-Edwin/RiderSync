from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter(prefix="/ws", tags=["Live Tracking"])

@router.websocket("/tracking/{ride_id}")
async def tracking_websocket(websocket: WebSocket, ride_id: str):
    await websocket.accept()
    try:
        while True:
            data = await websocket.receive_text()
            await websocket.send_text(f"Location update for ride {ride_id}: {data}")
    except WebSocketDisconnect:
        pass
