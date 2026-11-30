@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

title AetherPlay - Windows 11 Release Builder
echo ============================================================
echo   AetherPlay - Windows 11 Setup (.exe) + latest.yml Builder
echo ============================================================
echo.

:: 1. Verify Node.js & npm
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

for /f "delims=" %%V in ('node -p "require('./package.json').version"') do set "CURRENT_VER=%%V"
echo Current package.json version: v%CURRENT_VER%
set "NEW_VER="
set /p "NEW_VER=Enter new version (or press Enter to keep v%CURRENT_VER%): "

if not "%NEW_VER%"=="" (
    node -e "const fs=require('fs');const v=process.argv[1].trim();if(!/^\d+\.\d+\.\d+([-.][A-Za-z0-9.]+)?$/.test(v)){console.error('Invalid semver version:',v);process.exit(1);}const p=JSON.parse(fs.readFileSync('package.json','utf8'));p.version=v;fs.writeFileSync('package.json',JSON.stringify(p,null,2)+'\n');" "%NEW_VER%"
    if errorlevel 1 (
        echo [ERROR] Invalid version number. Use format like 1.0.1
        pause
        exit /b 1
    )
    set "CURRENT_VER=%NEW_VER%"
    echo Updated package.json version to v!CURRENT_VER!
)
echo.

:: 2. Install base npm dependencies if needed
if not exist "node_modules\.bin\vite.cmd" (
    echo [1/4] Installing project dependencies...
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
    echo [1/4] Base dependencies present.
)
echo.

:: 3. Ensure Electron & electron-builder are available locally
set "NEED_ELECTRON=0"
if not exist "node_modules\electron\package.json" set "NEED_ELECTRON=1"
if not exist "node_modules\.bin\electron-builder.cmd" set "NEED_ELECTRON=1"

if "%NEED_ELECTRON%"=="1" (
    echo [2/4] Installing Electron and electron-builder...
    call npm install --no-save -D --legacy-peer-deps --no-audit --no-fund electron electron-builder
    if errorlevel 1 (
        echo [ERROR] Failed to install electron / electron-builder.
        pause
        exit /b 1
    )
) else (
    echo [2/4] Electron and electron-builder ready.
)
echo.

:: 4. Clean previous output and build Vite bundle (build/)
echo [3/4] Building production bundle (npm run build)...
if exist "build" rmdir /s /q "build"
if exist "dist" rmdir /s /q "dist"
call npm run build
if errorlevel 1 (
    echo [ERROR] Vite build failed.
    pause
    exit /b 1
)
echo.

:: 5. Build local Windows .exe installer + latest.yml into dist/ (no publish/upload)
echo [4/4] Packaging Windows .exe + latest.yml into dist\ ...
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
call npx electron-builder --win --publish never
if errorlevel 1 (
    echo [ERROR] electron-builder packaging failed.
    pause
    exit /b 1
)

echo.
echo ============================================================
echo   Build Complete (v%CURRENT_VER%) - Ready for Manual Upload
echo ============================================================
echo   Files generated in dist\:
for %%F in ("dist\*.exe") do echo     %%~nxF
if exist "dist\latest.yml" echo     latest.yml
for %%F in ("dist\*.blockmap") do echo     %%~nxF
echo.
echo   Use GitHub tag: v%CURRENT_VER%
echo   Upload the .exe, latest.yml, and .blockmap (if present) to:
echo   https://github.com/artorias-7s/AetherPlay/releases
echo ============================================================
echo.
explorer "dist"
pause
endlocal
exit /b 0
