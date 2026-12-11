@echo off
setlocal
set "ROOT=%~dp0"

if not exist "%ROOT%backend\venv\Scripts\python.exe" (
    echo [ERROR] Python virtual environment not found at:
    echo   %ROOT%backend\venv\Scripts\python.exe
    echo.
    echo Run these commands first:
    echo   cd backend
    echo   python -m venv venv
    echo   .\venv\Scripts\pip install -r requirements.txt
    pause
    exit /b 1
)

if not exist "%ROOT%frontend\node_modules" (
    echo Installing frontend dependencies...
    pushd "%ROOT%frontend"
    call npm.cmd install
    if errorlevel 1 (
        popd
        pause
        exit /b 1
    )
    popd
)

echo Starting Friends GeoGuess...
start "Friends GeoGuess - Backend" /D "%ROOT%backend" cmd /k ".\venv\Scripts\python.exe -m uvicorn main:app --reload --port 8000"
start "Friends GeoGuess - Frontend" /D "%ROOT%frontend" cmd /k "npm.cmd run dev -- --host"

timeout /t 3 /nobreak >nul
start "" "http://localhost:5173"

echo.
echo Both servers started in separate windows:
echo   App:     http://localhost:5173
echo   Backend: http://127.0.0.1:8000
echo Close those two terminal windows to stop the servers.
