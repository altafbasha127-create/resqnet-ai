@echo off
REM RESQNET AI - double-click to start the local server and open the app.
start "" http://localhost:8080/
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Port 8080
