"""FastAPI entrypoint for Friends GeoGuess."""

from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from game import GameManager
from locations import get_tour_node

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

MAPILLARY_TOKEN = os.getenv("MAPILLARY_TOKEN", "").strip()
FRONTEND_DIST = BASE_DIR.parent / "frontend" / "dist"

manager = GameManager(mapillary_token=MAPILLARY_TOKEN)


@asynccontextmanager
async def lifespan(app: FastAPI):
    if not MAPILLARY_TOKEN:
        logger.warning(
            "MAPILLARY_TOKEN is missing! Set it in backend/.env before starting games."
        )
    cleanup_task = asyncio.create_task(manager.cleanup_empty_rooms_loop())
    try:
        yield
    finally:
        cleanup_task.cancel()
        try:
            await cleanup_task
        except asyncio.CancelledError:
            pass
        manager.shutdown()


app = FastAPI(title="Friends GeoGuess", lifespan=lifespan)


@app.get("/api/config")
async def get_config() -> dict[str, bool]:
    return {
        "configured": bool(MAPILLARY_TOKEN),
    }


@app.get("/api/node/{image_id}")
async def get_node(image_id: str, no_move: bool = Query(False)) -> dict[str, object]:
    if not image_id.strip():
        raise HTTPException(status_code=400, detail="Invalid image_id.")
    try:
        return await get_tour_node(
            MAPILLARY_TOKEN, image_id.strip(), include_links=not no_move
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/rooms")
async def create_room() -> dict[str, str]:
    room = manager.create_room()
    return {"room_code": room.code}


@app.get("/api/rooms/{room_code}")
async def get_room_info(room_code: str) -> dict[str, object]:
    room = manager.get_room(room_code)
    if room is None:
        raise HTTPException(status_code=404, detail="Room not found.")
    return {
        "room_code": room.code,
        "phase": room.phase,
        "player_count": len(room.connected_players()),
    }


@app.websocket("/ws/{room_code}")
async def room_websocket(
    websocket: WebSocket,
    room_code: str,
    name: str = Query(""),
    client_id: str | None = Query(None),
) -> None:
    await websocket.accept()

    room = manager.get_room(room_code)
    if room is None:
        await websocket.send_json(
            {"type": "error", "message": f'Room "{room_code.upper()}" was not found.'}
        )
        await websocket.close(code=4004, reason="Room not found")
        return

    player = await manager.connect_player(
        room, websocket, nickname=name, client_id=client_id
    )
    if player is None:
        await websocket.close(code=4000, reason="Unable to join room")
        return

    try:
        while True:
            data = await websocket.receive_json()
            if not isinstance(data, dict):
                await websocket.send_json(
                    {"type": "error", "message": "Expected a JSON object."}
                )
                continue
            await manager.handle_message(room, player, data)
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger.warning("WebSocket loop error in room %s: %s", room.code, exc)
    finally:
        await manager.disconnect_player(room, player, websocket)


# Production static serving: serve built React app when frontend/dist exists.
if (FRONTEND_DIST / "assets").is_dir():
    app.mount(
        "/assets",
        StaticFiles(directory=str(FRONTEND_DIST / "assets")),
        name="frontend-assets",
    )


@app.get("/{full_path:path}")
async def serve_spa(full_path: str):
    if full_path.startswith("api/") or full_path == "api" or full_path.startswith("ws/"):
        return JSONResponse({"detail": "Not Found"}, status_code=404)

    if FRONTEND_DIST.is_dir():
        candidate = (FRONTEND_DIST / full_path).resolve()
        dist_root = FRONTEND_DIST.resolve()
        if (
            full_path
            and candidate.is_relative_to(dist_root)
            and candidate.is_file()
        ):
            return FileResponse(candidate)

        index_file = FRONTEND_DIST / "index.html"
        if index_file.is_file():
            return FileResponse(index_file)

    return JSONResponse(
        {
            "message": "Friends GeoGuess API is running. In dev mode, open the Vite frontend; in production, run `npm run build` in /frontend."
        },
        status_code=200,
    )
