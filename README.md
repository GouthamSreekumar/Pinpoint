# Friends GeoGuess

A free, live multiplayer & solo GeoGuessr-style game built with **FastAPI** (WebSockets + in-memory room state + Mapillary API v4) and **React + Vite + TypeScript** (Photo Sphere Viewer v5 street view + Leaflet/Esri World Street Map).

---

## Project Structure

```text
/backend
  main.py           # FastAPI app, REST endpoints (/api/node, /api/rooms), WebSocket handler, static SPA serving
  game.py           # In-memory rooms, timers, scoring, reconnects, WS protocol
  locations.py      # ~185 curated seed points, 360° Mapillary API v4 discovery, node link cache
  requirements.txt  # Python dependencies
  .env              # Local Mapillary token (gitignored)
  .env.example      # Example env file
/frontend
  src/              # React + TypeScript + Leaflet + Photo Sphere Viewer v5 app
  vite.config.ts    # Dev proxy for /api and /ws -> FastAPI
README.md
.gitignore
```

---

## Local Setup & Running (Dev Mode)

**Windows Quick Start:** Once the Python `venv` is set up below, you can double-click `dev.bat` (or run `.\dev.bat`) to launch both the backend and frontend (with `--host` enabled for same-Wi-Fi play) and open `http://localhost:5173`.

### 1. Backend (FastAPI + Uvicorn)

Ensure **Python 3.11+** is installed.

**Windows (PowerShell):**
```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

*(If `backend/.env` does not exist yet, copy `backend/.env.example` to `backend/.env` and set `MAPILLARY_TOKEN`.)*

Start the backend server:
```powershell
uvicorn main:app --reload --port 8000
```

**macOS / Linux:**
```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

---

### 2. Frontend (React + Vite)

In a **second terminal**, install dependencies and start the Vite dev server:

**Windows (PowerShell):**
```powershell
cd frontend
npm.cmd install
npm.cmd run dev
```
*(Note: If PowerShell allows scripts, `npm install` and `npm run dev` work directly; if restricted by execution policy, use `npm.cmd`.)*

**macOS / Linux:**
```bash
cd frontend
npm install
npm run dev
```

### 3. Open the Game

Open **http://localhost:5173** in your browser.  
The Vite dev server proxies `/api` and `/ws` directly to `http://127.0.0.1:8000`, so there are no CORS issues.

---

## Playing with Friends on the Same Wi-Fi (LAN Testing)

1. Start the backend as usual:
   ```powershell
   cd backend
   .\venv\Scripts\Activate.ps1
   uvicorn main:app --port 8000
   ```
2. Start the Vite frontend with `--host` so it listens on your local network interface:
   ```powershell
   cd frontend
   npm.cmd run dev -- --host
   ```
   *(macOS/Linux: `npm run dev -- --host`)*
3. Find your computer's local Wi-Fi IP address:
   - **Windows:** run `ipconfig` and look for `IPv4 Address` (e.g., `192.168.1.42`).
   - **macOS/Linux:** run `ifconfig` or `ip addr` (e.g., `192.168.1.42`).
4. Open `http://<YOUR-LOCAL-IP>:5173` on your browser, create a room, click **Copy Invite Link**, and send that link (`http://<YOUR-LOCAL-IP>:5173/room/ABC123`) to your friends on the same Wi-Fi!  
   *(If friends cannot connect on Windows, allow port `5173` in Windows Defender Firewall when prompted or for Private networks.)*

---

## Production Single-Service Mode

FastAPI is pre-configured to serve the built React app from `frontend/dist` when present:

```bash
cd frontend && npm run build
cd ../backend && uvicorn main:app --host 0.0.0.0 --port 8000
```

Then open `http://localhost:8000`.

---

## Deploying Later

This project is structured to later be pushed to **GitHub** and deployed as a single web service on **Render** (serving both the FastAPI backend/WebSockets and the built `frontend/dist` static bundle from one service).
