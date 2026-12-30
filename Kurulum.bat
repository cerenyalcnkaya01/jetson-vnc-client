@echo off
chcp 65001 >nul
title Jetson VNC Client - Kurulum

echo ════════════════════════════════════════════════
echo   Jetson VNC Client - Otomatik Kurulum
echo ════════════════════════════════════════════════
echo.

:: Node.js kontrolu
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [!] Node.js bulunamadi!
    echo.
    echo     Node.js indirmek icin asagidaki adrese gidin:
    echo     https://nodejs.org/
    echo.
    echo     "LTS" surumunu indirip kurun, sonra bu dosyayi tekrar calistirin.
    echo.
    pause
    exit /b 1
)

echo [OK] Node.js bulundu: 
node --version

:: npm kontrolu
where npm >nul 2>nul
if %errorlevel% neq 0 (
    echo [!] npm bulunamadi! Node.js kurulumunuzda sorun var.
    pause
    exit /b 1
)

echo [OK] npm bulundu:
npm --version

echo.
echo [..] Gerekli paketler kuruluyor (electron, noVNC, ssh2, ws)...
echo     Bu islem ilk seferde 2-3 dakika surebilir, lutfen bekleyin.
echo.

cd /d "%~dp0"
call npm install

if %errorlevel% neq 0 (
    echo.
    echo [!] Paket kurulumu basarisiz oldu.
    echo     Internete bagli oldugunuzdan emin olun.
    pause
    exit /b 1
)

echo.
echo ════════════════════════════════════════════════
echo   KURULUM TAMAMLANDI!
echo ════════════════════════════════════════════════
echo.
echo   Uygulamayi baslatmak icin "Jetson_VNC_Baslat.bat" dosyasini calistirin.
echo.
pause
