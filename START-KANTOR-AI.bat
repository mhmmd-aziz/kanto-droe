@echo off
title KANTOR AI - Affiliate Studio
cd /d "%~dp0"

echo [KANTOR AI] Membersihkan server lama di port 3001 & 5173 (jika ada)...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetTCPConnection -LocalPort 3001,5173 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { if ($_ -gt 4) { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue } }; Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'chrome.exe' -and $_.CommandLine -like '*KANTOR AI*browser-profiles*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"

timeout /t 1 /nobreak >nul
echo [KANTOR AI] Menjalankan Backend API (3001) dan Web UI (5173)...
echo [KANTOR AI] Jangan tutup jendela ini selama memakai KANTOR AI.
start "" cmd /c "timeout /t 4 /nobreak >nul && start http://localhost:5173/"
call npm run dev
if errorlevel 1 (
  echo.
  echo [KANTOR AI] Server berhenti dengan error. Pastikan Node.js/npm terpasang.
  pause
)
