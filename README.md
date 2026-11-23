# AetherPlay

AetherPlay is an independent next-gen PC game launcher built for Windows 11 with **Electron**, **React**, and **Supabase**. It pairs low-RAM desktop performance with a fluid 2D game showcase carousel, full controller navigation & XInput haptics, automatic Steam & Epic Games scanning, 1-click guided Steam linking, and real-time Aether Account social & voice features.

## Key Features

- **Fluid 2D Game Showcase**: Responsive Horizon & Classic showcase cards with dynamic art crossfade and automatic animation/audio suspension while a game is running.
- **6 Curated Themes & Soothing Procedural Audio**: Horizon White & Gold, Horizon Midnight Black, Classic Flow Blue, Classic Anniversary Grey, Cosmic Nebula Red, and Galactic Deep Purple themes with soft Web Audio ambient soundscapes or custom local tracks.
- **Full Wireless & Pro Controller Support**: Native XInput and Pro Controller detection, dual-rumble vibration feedback (`useGamepadHaptics`), spatial UI focus, on-screen controller keyboard, and instant dashboard shortcuts.
- **Aether Accounts & Friends**: Circular Aether-style profile switcher powered by Supabase Auth & PostgreSQL, real-time presence tracking, slide-out Friends & 24-hour ephemeral safety-moderated chat drawer, and sequential `#00001` player tags.
- **Automatic Windows Library & Artwork**: Scans Steam and Epic Games manifests automatically, supports adding any `.exe`, and fetches vertical 600×900 covers and hero art via the Electron main process (SteamGridDB).
- **1-Click Guided Steam Connect & Trophies**: Auto-detects your 17-digit SteamID64 from the Windows Registry / `loginusers.vdf`, captures your Steam Web API key cleanly, and syncs games, wishlist, and Bronze/Silver/Gold/Platinum achievement tiers.
- **In-Game Control Center Overlay**: Press `Home / Guide` or `Shift+Tab` while playing a launched game to open the transparent overlay (Friends & Chat, Screenshot Capture, Downloads, Web Browser, Trophies). Encrypted keys live locally via Windows DPAPI (`safeStorage`).

## Controller Shortcuts

| Button | Action |
| --- | --- |
| **D-Pad / Left Stick** | Navigate game carousel, header, and panels |
| **A / ✕** | Launch selected game or activate focused item |
| **B / ○** | Close active sidebar/modal |
| **X / □** | Open Add Game (`.exe` Picker) & Scan Installed Games |
| **Y / △** | Open Aether Profile & Steam Trophies |
| **Share / Create** | Toggle slide-out Friends & Instant Chat sidebar |
| **Options / Menu** | Toggle slide-out Settings sidebar |
| **L1 / R1 (LB / RB)** | Switch tabs inside Settings, Profile, Friends, and Overlay |
| **Home / Guide (`Shift+Tab`)** | Toggle In-Game Overlay (active while a game is running) |

## Prerequisites

- **Node.js** 20+ and **npm**
- **Windows 11** (for full Electron features: `.exe` launching, Steam/Epic registry scanning, DPAPI encrypted vault, and `.exe` installer packaging)
- A **Supabase** project (free tier works) for Aether Accounts & Friends

## Installation & Setup

1. **Clone and install dependencies**
   ```bash
   git clone https://github.com/your-username/aetherplay.git
   cd aetherplay
   npm install
   ```

2. **Configure Supabase (Aether Accounts)**
   - Copy the example configuration file:
     ```bash
     cp src/config.example.js src/config.js
     ```
     *(On Windows Command Prompt: `copy src\config.example.js src\config.js`)*
   - Open your Supabase project's **SQL Editor** and run `supabase/schema.sql` to create the `profiles`, `friendships`, `chat_messages`, `wishlist_items`, and RLS moderation policies.
   - Edit `src/config.js` and fill in your **Project URL** (`SUPABASE_URL`) and **Anon Key** (`SUPABASE_ANON_KEY`).
   - `src/config.js` is listed in `.gitignore` so your keys are never committed publicly.

3. **Run the app**
   - Start the web UI dev server on port 3000:
     ```bash
     npm install && npm start
     ```
   - To run the Windows Electron shell connected to the dev server (in a second terminal):
     ```bash
     npm run electron
     ```

4. **Optional: Steam & SteamGridDB APIs**
   - Launch AetherPlay, press **Options / Menu** to open **Settings → API Vault**.
   - Click **Connect Steam Account** for 1-click guided Steam linking & trophy syncing, and optionally paste a **SteamGridDB API Key** for automatic high-res 600×900 cover art. All keys are encrypted on disk with Windows DPAPI.

## Building the Windows 11 Setup Installer (`.exe`)

Run the included batch builder or npm script on Windows:

```bat
build-win11-installer.bat
```

Or manually:

```bash
npm run build:win
```

The NSIS installer is output to the `release/` directory.
