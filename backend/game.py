"""In-memory room, player, WebSocket protocol, and game lifecycle management."""

from __future__ import annotations

import asyncio
import logging
import math
import secrets
import time
from dataclasses import dataclass, field
from typing import Any, Literal

from fastapi import WebSocket

from locations import RoundLocation, prefetch_round_locations

logger = logging.getLogger(__name__)

ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
ROOM_CODE_LENGTH = 6
EMPTY_ROOM_TTL_SECONDS = 600.0  # 10 minutes

PLAYER_COLORS = [
    "#38bdf8",  # sky
    "#f472b6",  # pink
    "#fbbf24",  # amber
    "#a78bfa",  # violet
    "#fb923c",  # orange
    "#fb7185",  # rose
    "#22d3ee",  # cyan
    "#818cf8",  # indigo
    "#facc15",  # yellow
    "#e879f9",  # fuchsia
    "#60a5fa",  # blue
    "#fda4af",  # light rose
]

Phase = Literal["lobby", "fetching", "round", "round_results", "game_over"]


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance between two (lat, lng) points in kilometers."""
    earth_radius_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return earth_radius_km * c


def calculate_points(distance_km: float) -> int:
    """GeoGuessr-style exponential score out of 5000."""
    return round(5000.0 * math.exp(-distance_km / 2000.0))


def _now_ms() -> int:
    return int(time.time() * 1000)


@dataclass
class GameSettings:
    rounds: int = 5
    time_limit: int | None = 120  # seconds, or None for no timer
    allow_moving: bool = True

    def to_dict(self) -> dict[str, Any]:
        return {
            "rounds": self.rounds,
            "time_limit": self.time_limit,
            "allow_moving": self.allow_moving,
        }


@dataclass
class Guess:
    lat: float
    lng: float
    distance_km: float
    points: int


@dataclass
class Player:
    name: str
    key: str
    color: str
    joined_order: int
    client_id: str | None = None
    score: int = 0
    connected: bool = True
    websocket: WebSocket | None = None


@dataclass
class Room:
    code: str
    phase: Phase = "lobby"
    settings: GameSettings = field(default_factory=GameSettings)
    players: dict[str, Player] = field(default_factory=dict)
    host_key: str | None = None
    locations: list[RoundLocation] = field(default_factory=list)
    current_round: int = 0
    round_deadline_ms: int | None = None
    round_guesses: dict[str, Guess] = field(default_factory=dict)
    last_round_end_payload: dict[str, Any] | None = None
    timer_task: asyncio.Task | None = None
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    empty_since: float | None = field(default_factory=time.monotonic)
    join_counter: int = 0

    @property
    def host_name(self) -> str | None:
        if self.host_key and self.host_key in self.players:
            return self.players[self.host_key].name
        return None

    def connected_players(self) -> list[Player]:
        return [p for p in self.players.values() if p.connected]

    def serialize_players(self) -> list[dict[str, Any]]:
        ordered = sorted(self.players.values(), key=lambda p: p.joined_order)
        return [
            {
                "name": p.name,
                "score": p.score,
                "connected": p.connected,
                "is_host": p.key == self.host_key,
                "color": p.color,
            }
            for p in ordered
        ]

    def cancel_timer(self) -> None:
        if self.timer_task and not self.timer_task.done():
            self.timer_task.cancel()
        self.timer_task = None


class GameManager:
    """Tracks all active rooms in memory."""

    def __init__(self, mapillary_token: str) -> None:
        self.mapillary_token = mapillary_token
        self.rooms: dict[str, Room] = {}

    def create_room(self) -> Room:
        while True:
            code = "".join(
                secrets.choice(ROOM_CODE_ALPHABET) for _ in range(ROOM_CODE_LENGTH)
            )
            if code not in self.rooms:
                break
        room = Room(code=code)
        self.rooms[code] = room
        return room

    def get_room(self, room_code: str) -> Room | None:
        return self.rooms.get(room_code.strip().upper())

    async def cleanup_empty_rooms_loop(self) -> None:
        """Periodically remove rooms that have been empty for >= 10 minutes."""
        try:
            while True:
                await asyncio.sleep(30)
                now = time.monotonic()
                expired_codes = [
                    code
                    for code, room in list(self.rooms.items())
                    if not room.connected_players()
                    and room.empty_since is not None
                    and (now - room.empty_since) >= EMPTY_ROOM_TTL_SECONDS
                ]
                for code in expired_codes:
                    room = self.rooms.pop(code, None)
                    if room:
                        room.cancel_timer()
                        logger.info("Deleted expired empty room %s", code)
        except asyncio.CancelledError:
            return

    def shutdown(self) -> None:
        for room in self.rooms.values():
            room.cancel_timer()

    async def _send_json(self, ws: WebSocket | None, payload: dict[str, Any]) -> bool:
        if ws is None:
            return False
        try:
            await ws.send_json(payload)
            return True
        except Exception:
            return False

    async def _broadcast(self, room: Room, payload: dict[str, Any]) -> None:
        sockets = [p.websocket for p in room.players.values() if p.connected and p.websocket]
        if not sockets:
            return
        await asyncio.gather(
            *(self._send_json(ws, payload) for ws in sockets),
            return_exceptions=True,
        )

    def _lobby_payload(self, room: Room) -> dict[str, Any]:
        return {
            "type": "lobby_state",
            "room_code": room.code,
            "phase": "fetching" if room.phase == "fetching" else "lobby",
            "host": room.host_name,
            "players": room.serialize_players(),
            "settings": room.settings.to_dict(),
        }

    def _round_start_payload(self, room: Room) -> dict[str, Any]:
        loc = room.locations[room.current_round - 1]
        guessed_names = [
            room.players[pkey].name
            for pkey in room.round_guesses
            if pkey in room.players
        ]
        return {
            "type": "round_start",
            "round": room.current_round,
            "total_rounds": len(room.locations),
            "image_id": loc.image_id,
            "deadline": room.round_deadline_ms,
            "server_time": _now_ms(),
            "allow_moving": room.settings.allow_moving,
            "guessed_players": guessed_names,
            "host": room.host_name,
            "players": room.serialize_players(),
        }

    def _game_over_payload(self, room: Room) -> dict[str, Any]:
        ordered = sorted(
            room.players.values(),
            key=lambda p: (-p.score, p.joined_order),
        )
        leaderboard = [
            {
                "rank": idx + 1,
                "name": p.name,
                "color": p.color,
                "total_score": p.score,
                "connected": p.connected,
                "is_host": p.key == room.host_key,
            }
            for idx, p in enumerate(ordered)
        ]
        return {
            "type": "game_over",
            "total_rounds": len(room.locations),
            "leaderboard": leaderboard,
            "host": room.host_name,
            "players": room.serialize_players(),
        }

    def _ensure_valid_host(self, room: Room) -> None:
        """Assign host to the earliest-joined connected player if current host is disconnected or unset."""
        if (
            room.host_key
            and room.host_key in room.players
            and room.players[room.host_key].connected
        ):
            return
        connected = sorted(room.connected_players(), key=lambda p: p.joined_order)
        if connected:
            room.host_key = connected[0].key

    async def connect_player(
        self,
        room: Room,
        websocket: WebSocket,
        nickname: str,
        client_id: str | None = None,
    ) -> Player | None:
        clean_name = " ".join(nickname.strip().split())
        if not clean_name or len(clean_name) > 24:
            await self._send_json(
                websocket,
                {
                    "type": "error",
                    "message": "Nickname must be between 1 and 24 characters.",
                },
            )
            return None

        key = clean_name.lower()
        stale_ws: WebSocket | None = None

        async with room.lock:
            existing = room.players.get(key)
            if existing is not None:
                if existing.connected:
                    # Allow seamless socket replacement if same browser client reconnects before old socket closes.
                    if client_id and existing.client_id == client_id:
                        stale_ws = existing.websocket
                    else:
                        await self._send_json(
                            websocket,
                            {
                                "type": "error",
                                "message": f'Nickname "{existing.name}" is already in use in this room.',
                            },
                        )
                        return None
                existing.connected = True
                existing.websocket = websocket
                if client_id:
                    existing.client_id = client_id
                player = existing
            else:
                color = PLAYER_COLORS[room.join_counter % len(PLAYER_COLORS)]
                room.join_counter += 1
                player = Player(
                    name=clean_name,
                    key=key,
                    color=color,
                    joined_order=room.join_counter,
                    client_id=client_id,
                    connected=True,
                    websocket=websocket,
                )
                room.players[key] = player

            room.empty_since = None
            self._ensure_valid_host(room)

            # Build initial sync payloads for this player and update for everyone else.
            if room.phase in ("lobby", "fetching"):
                await self._broadcast(room, self._lobby_payload(room))
            else:
                # Notify other players about updated roster/connection/host
                await self._broadcast(
                    room,
                    {
                        "type": "players_update",
                        "host": room.host_name,
                        "players": room.serialize_players(),
                    },
                )
                if room.phase == "round":
                    await self._send_json(websocket, self._round_start_payload(room))
                elif room.phase == "round_results" and room.last_round_end_payload:
                    payload = dict(room.last_round_end_payload)
                    payload["host"] = room.host_name
                    payload["players"] = room.serialize_players()
                    await self._send_json(websocket, payload)
                elif room.phase == "game_over":
                    await self._send_json(websocket, self._game_over_payload(room))

        if stale_ws is not None:
            try:
                await stale_ws.close(code=4001, reason="Replaced by newer connection")
            except Exception:
                pass

        return player

    async def disconnect_player(
        self, room: Room, player: Player, websocket: WebSocket
    ) -> None:
        should_end_round = False
        async with room.lock:
            # Guard against closing an older replaced socket.
            if player.websocket is not websocket:
                return
            player.connected = False
            player.websocket = None

            if not room.connected_players():
                room.empty_since = time.monotonic()
            else:
                if room.host_key == player.key:
                    self._ensure_valid_host(room)

            if room.phase in ("lobby", "fetching"):
                await self._broadcast(room, self._lobby_payload(room))
            else:
                await self._broadcast(
                    room,
                    {
                        "type": "players_update",
                        "host": room.host_name,
                        "players": room.serialize_players(),
                    },
                )
                # If no timer is set, avoid leaving remaining connected players stuck forever.
                if (
                    room.phase == "round"
                    and room.settings.time_limit is None
                    and room.connected_players()
                    and all(p.key in room.round_guesses for p in room.connected_players())
                ):
                    should_end_round = True

        if should_end_round:
            await self._end_round(room, expected_round=room.current_round)

    async def handle_message(
        self, room: Room, player: Player, data: dict[str, Any]
    ) -> None:
        msg_type = data.get("type")
        if not isinstance(msg_type, str):
            await self._send_json(
                player.websocket, {"type": "error", "message": "Invalid message format."}
            )
            return

        if msg_type == "update_settings":
            await self._handle_update_settings(room, player, data)
        elif msg_type == "start_game":
            await self._handle_start_game(room, player)
        elif msg_type == "guess":
            await self._handle_guess(room, player, data)
        elif msg_type == "next_round":
            await self._handle_next_round(room, player)
        elif msg_type == "play_again":
            await self._handle_play_again(room, player)
        else:
            await self._send_json(
                player.websocket,
                {"type": "error", "message": f"Unknown message type: {msg_type}"},
            )

    async def _handle_update_settings(
        self, room: Room, player: Player, data: dict[str, Any]
    ) -> None:
        async with room.lock:
            if room.host_key != player.key:
                await self._send_json(
                    player.websocket,
                    {"type": "error", "message": "Only the host can change settings."},
                )
                return
            if room.phase != "lobby":
                await self._send_json(
                    player.websocket,
                    {"type": "error", "message": "Settings can only be changed in the lobby."},
                )
                return

            if "rounds" in data:
                try:
                    rounds = int(data["rounds"])
                    room.settings.rounds = max(1, min(20, rounds))
                except (TypeError, ValueError):
                    pass

            if "time_limit" in data:
                raw_limit = data["time_limit"]
                if raw_limit is None or raw_limit == 0:
                    room.settings.time_limit = None
                else:
                    try:
                        seconds = int(raw_limit)
                        room.settings.time_limit = max(15, min(600, seconds))
                    except (TypeError, ValueError):
                        pass

            if "allow_moving" in data and isinstance(data["allow_moving"], bool):
                room.settings.allow_moving = data["allow_moving"]

            await self._broadcast(room, self._lobby_payload(room))

    async def _handle_start_game(self, room: Room, player: Player) -> None:
        async with room.lock:
            if room.host_key != player.key:
                await self._send_json(
                    player.websocket,
                    {"type": "error", "message": "Only the host can start the game."},
                )
                return
            if room.phase != "lobby":
                await self._send_json(
                    player.websocket,
                    {"type": "error", "message": "Game has already started."},
                )
                return

            room.phase = "fetching"
            rounds_to_fetch = room.settings.rounds
            await self._broadcast(room, self._lobby_payload(room))

        # Fetch locations outside lock so disconnects/pings are not blocked.
        try:
            locations = await prefetch_round_locations(
                self.mapillary_token, rounds_to_fetch
            )
        except Exception as exc:
            logger.exception("Failed to prefetch round locations for room %s", room.code)
            async with room.lock:
                if room.phase == "fetching":
                    room.phase = "lobby"
                    await self._broadcast(
                        room,
                        {"type": "error", "message": str(exc)},
                    )
                    await self._broadcast(room, self._lobby_payload(room))
            return

        async with room.lock:
            if room.phase != "fetching":
                return

            # Prune players who disconnected before game began, reset scores
            for pkey in list(room.players.keys()):
                if not room.players[pkey].connected:
                    del room.players[pkey]
                else:
                    room.players[pkey].score = 0
            self._ensure_valid_host(room)

            room.locations = locations
            room.current_round = 1
            room.round_guesses = {}
            room.last_round_end_payload = None
            room.phase = "round"
            self._set_round_deadline_and_timer(room)

            await self._broadcast(
                room,
                {
                    "type": "game_started",
                    "total_rounds": len(room.locations),
                    "settings": room.settings.to_dict(),
                    "host": room.host_name,
                    "players": room.serialize_players(),
                },
            )
            await self._broadcast(room, self._round_start_payload(room))

    def _set_round_deadline_and_timer(self, room: Room) -> None:
        room.cancel_timer()
        if room.settings.time_limit is None:
            room.round_deadline_ms = None
            return
        limit = room.settings.time_limit
        room.round_deadline_ms = _now_ms() + limit * 1000
        target_round = room.current_round
        room.timer_task = asyncio.create_task(
            self._round_timer_worker(room, target_round, limit)
        )

    async def _round_timer_worker(
        self, room: Room, target_round: int, delay_seconds: int
    ) -> None:
        try:
            await asyncio.sleep(delay_seconds)
            await self._end_round(room, expected_round=target_round)
        except asyncio.CancelledError:
            return

    async def _handle_guess(
        self, room: Room, player: Player, data: dict[str, Any]
    ) -> None:
        try:
            lat = float(data.get("lat"))
            lng = float(data.get("lng"))
        except (TypeError, ValueError):
            await self._send_json(
                player.websocket, {"type": "error", "message": "Invalid guess coordinates."}
            )
            return

        if (
            not math.isfinite(lat)
            or not math.isfinite(lng)
            or not (-90.0 <= lat <= 90.0)
            or not (-180.0 <= lng <= 180.0)
        ):
            await self._send_json(
                player.websocket, {"type": "error", "message": "Coordinates out of range."}
            )
            return

        should_end_round = False
        target_round = 0

        async with room.lock:
            if room.phase != "round":
                await self._send_json(
                    player.websocket,
                    {"type": "error", "message": "Round is not currently active."},
                )
                return
            if player.key in room.round_guesses:
                await self._send_json(
                    player.websocket,
                    {"type": "error", "message": "You already submitted a guess this round."},
                )
                return

            answer = room.locations[room.current_round - 1]
            dist = haversine_km(lat, lng, answer.lat, answer.lng)
            pts = calculate_points(dist)
            room.round_guesses[player.key] = Guess(
                lat=lat,
                lng=lng,
                distance_km=round(dist, 2),
                points=pts,
            )
            player.score += pts

            await self._broadcast(
                room,
                {"type": "player_guessed", "name": player.name},
            )

            connected = room.connected_players()
            if connected and all(p.key in room.round_guesses for p in connected):
                should_end_round = True
                target_round = room.current_round

        if should_end_round:
            await self._end_round(room, expected_round=target_round)

    async def _end_round(self, room: Room, expected_round: int) -> None:
        async with room.lock:
            if room.phase != "round" or room.current_round != expected_round:
                return
            room.cancel_timer()
            room.phase = "round_results"
            answer = room.locations[room.current_round - 1]

            ordered = sorted(room.players.values(), key=lambda p: p.joined_order)
            results = []
            for p in ordered:
                guess = room.round_guesses.get(p.key)
                results.append(
                    {
                        "name": p.name,
                        "color": p.color,
                        "guess": (
                            {"lat": guess.lat, "lng": guess.lng} if guess else None
                        ),
                        "distance_km": guess.distance_km if guess else None,
                        "points": guess.points if guess else 0,
                        "total_score": p.score,
                    }
                )

            results.sort(key=lambda r: (-r["points"], -r["total_score"]))

            payload = {
                "type": "round_end",
                "round": room.current_round,
                "total_rounds": len(room.locations),
                "is_last_round": room.current_round >= len(room.locations),
                "answer": {"lat": answer.lat, "lng": answer.lng},
                "results": results,
                "host": room.host_name,
                "players": room.serialize_players(),
            }
            room.last_round_end_payload = payload
            await self._broadcast(room, payload)

    async def _handle_next_round(self, room: Room, player: Player) -> None:
        async with room.lock:
            if room.host_key != player.key:
                await self._send_json(
                    player.websocket,
                    {"type": "error", "message": "Only the host can advance the game."},
                )
                return
            if room.phase != "round_results":
                await self._send_json(
                    player.websocket,
                    {"type": "error", "message": "Cannot advance right now."},
                )
                return

            if room.current_round >= len(room.locations):
                room.phase = "game_over"
                await self._broadcast(room, self._game_over_payload(room))
                return

            room.current_round += 1
            room.round_guesses = {}
            room.last_round_end_payload = None
            room.phase = "round"
            self._set_round_deadline_and_timer(room)
            await self._broadcast(room, self._round_start_payload(room))

    async def _handle_play_again(self, room: Room, player: Player) -> None:
        async with room.lock:
            if room.host_key != player.key:
                await self._send_json(
                    player.websocket,
                    {"type": "error", "message": "Only the host can restart the game."},
                )
                return
            if room.phase not in ("game_over", "round_results"):
                await self._send_json(
                    player.websocket,
                    {"type": "error", "message": "Game is still in progress."},
                )
                return

            room.cancel_timer()
            for pkey in list(room.players.keys()):
                if not room.players[pkey].connected:
                    del room.players[pkey]
                else:
                    room.players[pkey].score = 0
            self._ensure_valid_host(room)

            room.locations = []
            room.current_round = 0
            room.round_deadline_ms = None
            room.round_guesses = {}
            room.last_round_end_payload = None
            room.phase = "lobby"
            await self._broadcast(room, self._lobby_payload(room))
