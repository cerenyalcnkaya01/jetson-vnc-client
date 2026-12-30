@echo off
chcp 65001 >nul
title Jetson Orin NX - VNC Client

:: Node.js kontrolu
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo Node.js bulunamadi! Lutfen once Kurulum.bat dosyasini calistirin.
    pause
    exit /b 1
)

:: node_modules kontrolu
cd /d "%~dp0"
if not exist "node_modules" (
    echo Paketler henuz kurulmamis. Kurulum baslatiliyor...
    call npm install
    if %errorlevel% neq 0 (
        echo Kurulum basarisiz! Internete bagli oldugunuzdan emin olun.
        pause
        exit /b 1
    )
)

echo Jetson Orin NX VNC Istemcisi Baslatiliyor...
npm start
