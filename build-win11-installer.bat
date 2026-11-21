@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

title AetherPlay - Windows 11 Installer Builder
echo ============================================================
echo   AetherPlay - Windows 11 Setup (.exe) Builder
echo ============================================================
echo.

:: 1. Verify Node.js & npm are installed
where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js was not found in PATH.
    echo Please install Node.js LTS from https://nodejs.org/ and re-run this script.
    pause
    exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
    echo [ERROR] npm was not found in PATH.
    pause
    exit /b 1
)

echo [1/5] Node.js detected:
node -v
echo.

:: 2. Install base npm dependencies if needed (check vite binary, not just folder)
if not exist "node_modules\.bin\vite.cmd" (
    echo [2/5] Installing project dependencies...
    call npm install --no-audit --no-fund
    if errorlevel 1 (
        echo [WARN] Standard npm install hit a dependency conflict. Retrying with --legacy-peer-deps...
        call npm install --legacy-peer-deps --no-audit --no-fund
        if errorlevel 1 (
            echo [ERROR] npm install failed.
            pause
            exit /b 1
        )
    )
) else (
    echo [2/5] Base dependencies present.
)
echo.

:: 3. Ensure Electron & electron-builder are available locally
set "NEED_ELECTRON=0"
if not exist "node_modules\electron\package.json" set "NEED_ELECTRON=1"
if not exist "node_modules\.bin\electron-builder.cmd" set "NEED_ELECTRON=1"

if "%NEED_ELECTRON%"=="1" (
    echo [3/5] Installing Electron and electron-builder for Windows packaging...
    call npm install --no-save -D --legacy-peer-deps --no-audit --no-fund electron electron-builder
    if errorlevel 1 (
        echo [ERROR] Failed to install electron / electron-builder.
        pause
        exit /b 1
    )
) else (
    echo [3/5] Electron and electron-builder ready.
)
echo.

:: 4. Clean previous output and build Vite production bundle
echo [4/5] Building production frontend bundle (dist/)...
if exist "dist" rmdir /s /q "dist"
if exist "release" rmdir /s /q "release"
call npm run build
if errorlevel 1 (
    echo [ERROR] Vite production build failed.
    pause
    exit /b 1
)
echo.

:: 5. Package Windows 11 NSIS Setup .exe (skipping code-sign auto-discovery for local builds)
echo [5/5] Packaging Windows 11 x64 Installer (.exe)...
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
call npx --no-install electron-builder --win nsis --x64 --config electron-builder.json
if errorlevel 1 (
    echo [ERROR] electron-builder packaging failed.
    pause
    exit /b 1
)

echo.
echo ============================================================
echo   Build Complete! Windows 11 Installer Ready:
echo ============================================================
set "INSTALLER_EXE="
for %%F in ("release\*.exe") do (
    echo   %%~fF
    if not defined INSTALLER_EXE set "INSTALLER_EXE=%%~fF"
)
echo.

if defined INSTALLER_EXE (
    choice /C YN /M "Do you want to launch the Windows 11 installer right now"
    if errorlevel 2 (
        explorer "release"
    ) else (
        start "" "!INSTALLER_EXE!"
    )
) else (
    echo [WARN] Check the release\ folder for build output.
    explorer "release"
)

endlocal
exit /b 0
