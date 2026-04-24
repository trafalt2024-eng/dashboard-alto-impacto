@echo off
title Dashboard - Meta Ads
color 0A

echo ============================================
echo   DASHBOARD - Meta Ads (B Labs)
echo ============================================
echo.

cd /d "c:\Users\Silva\Documents\Projetos\dashboard"

if not exist "node_modules" (
    echo [!] Instalando dependencias...
    call npm install
    echo.
)

echo [*] Iniciando servidor Vite...
start "" /B cmd /c "npm run dev > nul 2>&1"

echo [*] Aguardando servidor subir...
timeout /t 6 /nobreak > nul

echo [*] Buscando dados atualizados da Meta API...
echo     (pode levar alguns segundos - buscando todas as BMs)
echo.
node --input-type=module --eval "import { fetchAll } from './scripts/fetch-data.js'; fetchAll(m => process.stdout.write(m+'\n'))"

echo.
echo [*] Abrindo dashboard no navegador...
start "" "http://localhost:5173"

echo.
echo ============================================
echo   Dashboard ativo em http://localhost:5173
echo   Feche esta janela para encerrar.
echo ============================================
echo.
pause > nul
