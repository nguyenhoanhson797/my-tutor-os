@echo off
REM MyTutorOS Frontend Startup Script
REM Starts the frontend Next.js development server

REM Move to the project root (this script lives in scripts/)
cd /d "%~dp0.."
echo Starting MyTutorOS Frontend...
echo Frontend will be available at: http://localhost:3782
echo Press Ctrl+C to stop the server.
cd web
npm run dev -- --hostname 127.0.0.1 -p 3782
pause
