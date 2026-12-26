---
sidebar_position: 2
description: "Get FiestaBoard running in minutes and connect your first display: a Vestaboard, a Divoom Pixoo 64, or a TV. Run it on a Raspberry Pi (easiest), with Docker Hub, or with the install wizard."
keywords: [FiestaBoard quick start, FiestaPi, Docker setup, getting started, Vestaboard setup, Vestaboard quick start, Vestaboard Docker, split-flap dashboard]
---

# Quick Start

:::note Version availability
These instructions describe FiestaBoard v10 (`next` / beta). The output-plugin setup and Divoom Pixoo 64 support are not available in stable v9. Native Apple TV and Android TV apps are coming soon; use a browser for TV viewing.

The installation paths below default to stable v9. For Pixoo or the v10 setup, first install with Docker, then follow [Beta channel](/docs/features/updating#the-beta-channel) to back up your data and switch the image to `fiestaboard/fiestaboard:beta` before connecting a display. FiestaPi images also start on stable; they do not provide v10 support just by flashing them.
:::

Get FiestaBoard running in under 5 minutes. There are two supported paths:

1. **Flash a Raspberry Pi with FiestaPi** — the easiest route for anyone, technical or not.
2. **Run with Docker** on a computer or home server you already own.

## 🥇 Easiest: Flash a Raspberry Pi (FiestaPi)

Have a Raspberry Pi 3B or newer? Flash a microSD card with our pre-built **FiestaPi** image using [Raspberry Pi Imager](https://www.raspberrypi.com/software/), boot the Pi, and open a browser. **No Docker setup, no command line, no config files.** FiestaPi self-updates with one click in Settings.

**→ [FiestaPi Quick Start](/docs/setup/raspberry-pi)** — Download, flash, boot, done.

This is what we recommend for almost everyone — including users who have never used Docker, a terminal, or a Pi before. The Pi is inexpensive, low-power, and runs 24/7, which makes it a reliable always-on home for the FiestaBoard software. The Pi runs FiestaBoard only — it sits on your network and sends pages to your displays through each display's own interface, such as Vestaboard's official API. It doesn't go inside, replace, or modify any display.

:::tip Don't have a Pi yet?
Any Raspberry Pi 3B / 3B+ / Zero 2 W / 4 / 5 with 1 GB+ RAM works. Pi 4 and Pi 5 are great choices and have been thoroughly tested.
:::

---

## Alternative: Docker (any computer)

Already have a laptop, desktop, NAS, or home server you'd rather use? FiestaBoard runs anywhere Docker runs. You'll need:

- **For a Vestaboard:** your board's API key ([how to find it](#getting-your-board-api-key)). A Divoom Pixoo 64 or a TV needs no key.
- **Docker and Docker Compose** ([install Docker Desktop](https://docs.docker.com/desktop/))

If you've never used Docker before, the [Beginner's Guide](/docs/setup/beginners-guide) walks through every step.

### Option 1: Pull from Docker Hub (no clone needed)

No repository to clone. Pick a folder to live in and run three commands:

```bash
# Create a dedicated folder and move into it (your settings will live here)
mkdir -p ~/fiestaboard && cd ~/fiestaboard

# Download the compose file
curl -O https://raw.githubusercontent.com/Fiestaboard/FiestaBoard/main/docker-compose.hub.yml

# Start FiestaBoard (pulls the image automatically)
docker compose -f docker-compose.hub.yml up -d
```

On **Windows (PowerShell)**, use these instead (`&&` and `curl -O` don't work there):

```powershell
mkdir ~\fiestaboard
cd ~\fiestaboard
Invoke-WebRequest https://raw.githubusercontent.com/Fiestaboard/FiestaBoard/main/docker-compose.hub.yml -OutFile docker-compose.hub.yml -UseBasicParsing
docker compose -f docker-compose.hub.yml up -d
```

Open **http://localhost:4420** in your browser. You'll see the FiestaBoard dashboard.

:::caution Run all `docker compose` commands from this same folder
FiestaBoard persists its config, board credentials, pages, and plugin keys in a `./data` directory created next to the compose file. The path is **relative to your current shell directory**, not a fixed location.

That means: when you later update with `docker compose pull && docker compose up -d`, you must `cd ~/fiestaboard` (or wherever you put it) first. Running the commands from a different folder will start FiestaBoard with an empty `./data` and your settings will appear to have reset. If that happens, see [Troubleshooting → Settings or board credentials are gone after an update](/docs/troubleshooting#settings-or-board-credentials-are-gone-after-an-update).
:::

:::tip Accessing from another device?
With the default Docker bridge setup, use your server's LAN IP address, for example `http://192.168.1.50:4420`. The FiestaPi image also provides `http://fiestapi.local:4420` through host Avahi. Other Docker installs need a separately configured host-level mDNS service to advertise a `.local` name.

Don't know the address? Open **[fiestaboard.app/find](https://fiestaboard.app/find/)** on a device on the same network. It looks for your board and opens it. Searching needs Chrome or Edge; in other browsers the page suggests the usual addresses.
:::

### Option 2: Clone and use the install wizard

Clone the repository and run the install script. It checks prerequisites, starts the server, and opens the setup wizard in your browser:

```bash
git clone https://github.com/Fiestaboard/FiestaBoard.git
cd FiestaBoard

# Mac/Linux
./scripts/install.sh

# Windows (PowerShell)
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

The script checks prerequisites, starts FiestaBoard and opens the setup wizard, which asks what display you want to connect.

## Connect Your Display

Once FiestaBoard is running (either on your Pi at `http://fiestapi.local:4420` or on your computer at `http://localhost:4420`):

1. The setup wizard first asks what you want to show FiestaBoard on. Pick **Vestaboard** for a split-flap board, **Divoom Pixoo 64** for an LED matrix, or **FiestaPanel** for a TV, and it guides you through connecting it. Each display has its own guide under [Supported Displays](/docs/displays). Not ready yet? Choose **Skip — I'll add a display later** to look around first. (If you've already been through setup, open **Displays** and click **Add a display** instead.)
2. Once connected, the display service starts automatically
3. Verify the dashboard shows **Running** — your display is now connected!

### Adding Another Display Later

Open **Displays** and click **Add a display**. Pick what to add — a Vestaboard, a Divoom Pixoo 64, a TV (FiestaPanel), or another installed display type — or **Find more displays** in the plugin registry. For a display plugin, name the board, choose its device model, and fill in its settings screen. Buttons such as **Test connection** work before you save.

To see every kind of display FiestaBoard can drive, open the **Marketplace** tab on the **Displays** page. It works like the **Integrations** marketplace: install a display plugin, update one, or click **Add display** on a card to set up a board with it. To side-load a display plugin that isn't listed, paste its git repository URL under **Bring your own display**. Every display plugin is available to everyone, with nothing to turn on first. Developers can add support for a new display: see [Writing an Output Plugin](/docs/development/output-plugins).

<AppShot name="settings-board-config" alt="Settings page with board API key and IP address inputs" />

## What to Do Next

Now that FiestaBoard is running, you'll want to:

1. **Enable some plugins** - Go to the **Integrations** page and turn on plugins like Date & Time, Star Trek Quotes, or Weather
2. **Create your first page** - Go to **Pages**, click **New**, and use the visual editor to design what your board shows
3. **Set up a schedule** - Go to **Schedule** to automate which pages display at which times

:::tip Start simple
Many plugins need no API key: Date & Time, Star Trek Quotes, Guest WiFi, Visual Clock, Sun Art, Disney Parks, Surf Conditions, and more. Start with those while you gather API keys for weather, traffic, etc.
:::

<AppShot name="integrations-full" alt="Integrations page showing all plugins with toggle switches" />

<AppShot name="schedule-calendar-populated" alt="Schedule calendar with multiple time-based entries" />

For a full walkthrough, see **[Your First 10 Minutes](/docs/setup/first-10-minutes)**.

## Getting Your Board API Key

For a Vestaboard, have your board API key ready before running setup. There are two connection modes:

### Local API (Recommended)

Faster updates, supports transition animations, works over your local network.

1. Request a Local API enablement token at [the Vestaboard Local API token page](https://www.vestaboard.com/local-api)
2. After approval, Vestaboard emails you the token
3. Use the token to enable the Local API — FiestaBoard's **Settings** page can do this for you, or see the [Vestaboard Local API docs](https://docs.vestaboard.com/docs/local-api/authentication)
4. Save the API key and note the board's IP address

### Cloud API (Alternative)

Works from anywhere with internet. No transition animations. See [Cloud API Setup](/docs/setup/cloud-api) for details.

1. Go to [your Vestaboard account](https://web.vestaboard.com)
2. Navigate to the API section
3. Enable **Read/Write API**
4. Copy your key

## Stopping and Restarting (Docker only)

```bash
# Stop FiestaBoard
docker compose down

# Start again later (no rebuild needed)
docker compose up -d
```

After restarting, open **http://localhost:4420** — the service resumes automatically.

On FiestaPi, FiestaBoard starts automatically on boot — there's nothing to stop or start manually.

## Next Steps

- **[FiestaPi Quick Start](/docs/setup/raspberry-pi)** - The recommended Pi-flash path, in detail
- **[Supported Displays](/docs/displays)** - Setup guides for split-flap boards, LED matrices and TVs
- **[Your First 10 Minutes](/docs/setup/first-10-minutes)** - Create your first page and enable plugins
- **[Plugin Directory](/plugins)** - See all available plugins
- **[Beginner's Guide](/docs/setup/beginners-guide)** - More detailed step-by-step instructions
- **[Docker Setup](/docs/setup/docker-setup)** - Understand the Docker architecture
- **[Raspberry Pi Deployment](/docs/deployment/raspberry-pi)** - Advanced setups (Pi you already have with Docker)
