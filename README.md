<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://fiestaboard.app/img/branding/logo-lockup-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="https://fiestaboard.app/img/branding/logo-lockup-light.png">
    <img alt="FiestaBoard" src="https://fiestaboard.app/img/branding/logo-lockup-light.png" width="320">
  </picture>
</h1>

<p align="center">
  <a href="https://hub.docker.com/r/fiestaboard/fiestaboard"><img src="https://img.shields.io/badge/docker-fiestaboard-blue?logo=docker" alt="Docker"></a>
  <a href="https://fiestaboard.app"><img src="https://img.shields.io/badge/docs-fiestaboard.app-orange" alt="Documentation"></a>
  <a href="https://discord.gg/2GAqKnRF6h"><img src="https://img.shields.io/badge/Discord-Join%20us-7289da?logo=discord&logoColor=white" alt="Discord"></a>
</p>

<p align="center"><strong>Your data, out in the real world.</strong></p>

**FiestaBoard turns live data into something you can glance at from across the room** — your morning commute, the markets, the surf, a little Star Trek wisdom — on the displays around you: split-flap boards like Vestaboard, LED matrices like the Divoom Pixoo 64, or any TV with a browser. Pick from 60+ plugins, design pages in a visual editor, schedule what shows when, and build your own plugins. Free, open source, and self-hosted in Docker.

**Works with:**

- **Split-flap:** Vestaboard Flagship (22 × 6), Note (15 × 3), and Note arrays (multiple Notes tiled into one larger canvas)
- **LED matrix:** Divoom Pixoo 64, [Ulanzi TC002](https://github.com/rummeyer/fiestaboard-output--ulanzi-tc002) running AWTRIX NG (community plugin), and [BUSY Bar](https://github.com/omarpr/fiestaboard-output--busy-bar) (community plugin)
- **TV:** [FiestaPanel](docs/displays/tv.md) turns any TV or screen with a web browser into a life-size board. Native Apple TV and Android TV apps are coming soon.

Every display is an [output plugin](docs/development/output-plugins.md), so support for new hardware can be added without changing FiestaBoard. See [Supported Displays](docs/displays/index.md).

Outputs that support [native page rotation](docs/development/output-plugins.md#native-page-rotation) can optionally let their device rotate a timed collection and use its navigation buttons. Each display opts in through its output settings; ordinary core rotation remains the default.

**Version availability:** Divoom Pixoo 64 support and the output-plugin setup described here target v10 (`next` / beta). Stable v9 does not include them. Native TV apps are coming soon; browser viewing is available.

You bring the display and the API keys for the services you care about. FiestaBoard handles the rest.

**[Full Documentation](https://fiestaboard.app)** &nbsp;|&nbsp; **[Discord Community](https://discord.gg/2GAqKnRF6h)**

---

## Get Started in 5 Minutes

### 🥇 Easiest path for everyone: Flash a Raspberry Pi

If you have (or are willing to buy) a Raspberry Pi 3B or newer, this is by far the simplest way to run FiestaBoard — no Docker setup, no command line, no config files. You only need three things:

1. A **Raspberry Pi** (3B / 3B+ / Zero 2 W / 4 / 5) with a microSD card and 5 V power supply
2. **[Raspberry Pi Imager](https://www.raspberrypi.com/software/)** — a free official tool from the Raspberry Pi Foundation that flashes SD cards (works on Mac, Windows, Linux)
3. The latest **FiestaPi image** from our [Releases page](https://github.com/Fiestaboard/FiestaBoard/releases/latest) (`FiestaPi-<version>-arm64.img.xz`)

**The 4-step flow:**

1. Open Raspberry Pi Imager → **Choose OS** → **Use custom** → pick the FiestaPi `.img.xz`.
2. Choose your microSD card and click **Next** → **Edit Settings** to pre-fill your Wi-Fi and timezone, then **Write**.
3. Insert the SD card into the Pi, plug in power, and wait 2–3 minutes for first boot.
4. Open **http://fiestapi.local:4420** in any browser on the same network. The setup wizard takes it from there. If it doesn't load, open **[fiestaboard.app/find](https://fiestaboard.app/find/)** in Chrome or Edge to search your network for the Pi.

That's it — FiestaBoard starts on every boot and updates itself with one click in Settings.

**→ [Full Raspberry Pi setup guide](docs/internal/setup/RASPBERRY_PI.md)** with detailed flashing instructions, headless Wi-Fi setup, and troubleshooting.

> **Why we recommend this path:** The Pi is inexpensive, low-power, and runs 24/7, which makes it a reliable always-on home for the FiestaBoard software. The Pi runs FiestaBoard only — it sits on your network and sends messages to your board through the board's official API. It doesn't go inside, replace, or modify your board. Even users who have never touched a Raspberry Pi before can complete this in under 15 minutes.

### Already running Home Assistant? Use the HA add-on (beta)

If you have **Home Assistant OS** or **Home Assistant Supervised**, you can install FiestaBoard from the HA Add-on Store. You get sidebar Ingress, MQTT auto-discovery with the Mosquitto add-on, HA-managed backups of all your settings, and updates through HA's UI.

[![Open your Home Assistant instance and show the app store with a specific repository URL pre-filled.](https://my.home-assistant.io/badges/supervisor_store.svg)](https://my.home-assistant.io/redirect/supervisor_store/?repository_url=https%3A%2F%2Fgithub.com%2FFiestaboard%2FFiestaBoard-Home-Assistant-App)

**→ [Home Assistant Add-on setup guide](https://fiestaboard.app/docs/setup/home-assistant-addon)**

> 🧪 **The HA add-on is in beta and we want your feedback.** Report bugs or feature requests at the [add-on repo issues](https://github.com/Fiestaboard/FiestaBoard-Home-Assistant-App/issues), or come say hi on [Discord](https://discord.gg/2GAqKnRF6h) — even "it just worked" reports help us stabilize the beta.

### Alternative: Run on a computer with Docker

Already have a laptop, desktop, NAS, or home server? FiestaBoard runs anywhere Docker runs. **All you need:** Your board's API key + [Docker](https://docs.docker.com/get-started/get-docker/) installed.

#### Pull from Docker Hub (no clone needed)

```bash
# 1. Create a dedicated folder and move into it (this is where your settings will live)
mkdir -p ~/fiestaboard && cd ~/fiestaboard

# 2. Download the compose file
curl -O https://raw.githubusercontent.com/Fiestaboard/FiestaBoard/main/docker-compose.hub.yml

# 3. Start FiestaBoard
docker compose -f docker-compose.hub.yml up -d
```

On **Windows (PowerShell)**, use these instead (`&&` and `curl -O` don't work there):

```powershell
mkdir ~\fiestaboard
cd ~\fiestaboard
Invoke-WebRequest https://raw.githubusercontent.com/Fiestaboard/FiestaBoard/main/docker-compose.hub.yml -OutFile docker-compose.hub.yml -UseBasicParsing
docker compose -f docker-compose.hub.yml up -d
```

Open **http://localhost:4420** in your browser, connect your board, and you're running.

> **Important — keep using the same folder.** FiestaBoard stores all your settings, board credentials, and plugin configuration in a `./data` folder next to the compose file. Always `cd ~/fiestaboard` (or wherever you put it) before running `docker compose pull`, `up`, `down`, or any other compose command. Running compose from a different folder creates a brand-new empty `./data` and your previous settings will appear to be gone. See the [troubleshooting guide](https://fiestaboard.app/docs/troubleshooting#settings-or-board-credentials-are-gone-after-an-update) if this has already happened to you.

#### Clone and use the install wizard

```bash
git clone https://github.com/Fiestaboard/FiestaBoard.git
cd FiestaBoard

# Mac/Linux
./scripts/install.sh

# Windows (PowerShell)
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

The wizard collects your board API key, starts the server, and opens the setup page in your browser.

> **New to Docker or the terminal?** Follow the detailed [Beginner's Guide](https://fiestaboard.app/docs/setup/beginners-guide) for step-by-step instructions with screenshots — it leads with the easy Pi-flash path and falls back to Docker if you don't have a Pi.

### After Setup

1. Open **http://localhost:4420** on the computer running Docker, or **http://fiestapi.local:4420** for a FiestaPi on your network.
2. Choose where your content will appear: a **Vestaboard**, **FiestaPanel** for a TV or browser, or another supported display. The wizard guides you through saving its connection. For FiestaPanel, open the viewer address on your TV and leave its browser open.
3. Optionally choose **Integrations**, which supply live information such as the time or weather. Start with Date & Time; some integrations need a location, event date, or API key configured later.
4. Choose **Save & create my first page**. A page is the layout of text, colors, and information you want to show. Preview it in the editor before sending it to your display. The welcome test message is optional; your integration choices save either way.
5. Later, use **Schedule** to decide when pages appear, **Displays** to manage connections, and **Integrations** to configure or add live data.

> **No display yet?** Choose **I'll add a display later** to explore FiestaBoard and create page previews. You can connect a display whenever you are ready.

> **Use `http://`, not `https://`.** FiestaBoard runs on your local network and is served over plain HTTP — it has no SSL certificate. Type the address with `http://` (for example `http://localhost:4420`). If your browser shows a "connection is not secure" or `ERR_SSL_PROTOCOL_ERROR` page, it upgraded the address to `https://`; delete the `s` and reload. See [Can't reach the web UI](#cant-reach-the-web-ui) if it keeps happening.

> **Accessing from other devices:** From another device on the same network, open FiestaBoard at your server's IP address — for example `http://192.168.1.50:4420`. This works on a default Docker install. Don't know the address? **[fiestaboard.app/find](https://fiestaboard.app/find/)** searches your network for it (Chrome or Edge).
>
> The default `docker-compose.yml` uses bridge networking (`4420:3000`) and does **not** advertise `fiestaboard.local`. A generic Docker host needs a separately configured host-level mDNS service for a `.local` name. The FiestaPi image ships Avahi and advertises as `fiestapi.local`; newly built FiestaPi images also publish an HTTP service that Bonjour apps can discover. See [MCP clients — Hostname tip](docs/internal/setup/MCP_CLIENTS.md) for details.

---

## What Can You Display?

FiestaBoard has a catalog of **60+ plugins** covering weather, finance, transit, sports, entertainment, and home automation. Here's what they look like:

**Weather** - Temperature, UV index, precipitation, high/low, sunset time

![Weather Display](https://fiestaboard.app/img/weather-display.png)

**Stocks** - Real-time prices with color-coded change indicators

![Stocks Display](https://fiestaboard.app/img/stocks-display.png)

**Sports Scores** - Recent match scores from NFL, Soccer, NHL, and NBA

![Sports Scores Display](https://fiestaboard.app/img/sports-scores-display.png)

**Nearby Aircraft** - Real-time aircraft info with call signs, altitude, and speed

![Nearby Aircraft Display](https://fiestaboard.app/img/nearby-aircraft-display.png)

### All Available Plugins

<!-- Sorted alphabetically by plugin name -->
| Plugin | What It Shows | API Key? |
|--------|--------------|----------|
| [Air Quality & Fog](https://github.com/Fiestaboard/fiestaboard-plugin--air-fog) | AQI and fog conditions | Yes |
| [Airport Board](https://github.com/Fiestaboard/fiestaboard-plugin--airport-board) | Live flights near a configurable airport | No |
| [Allergy & Health](https://github.com/Fiestaboard/fiestaboard-plugin--health) | Allergy levels and health risk indicators | No |
| [Aurora Forecast](https://github.com/Fiestaboard/fiestaboard-plugin--aurora-forecast) | Geomagnetic Kp index and aurora visibility | No |
| [Bluesky Stats](https://github.com/Fiestaboard/fiestaboard-plugin--bluesky-stats) | Show any Bluesky account's followers, following and post counts, with today's change. No sign-in or API key needed | No |
| [Calendar Subscription](https://github.com/Fiestaboard/fiestaboard-plugin--calendar-sub) | Upcoming events from any .ics URL | No |
| [Countdown](./plugins/countdown/README.md) | Time remaining until an event | No |
| [Currency Exchange](https://github.com/Fiestaboard/fiestaboard-plugin--currency) | Live exchange rates (Frankfurter/ECB) | No |
| [Dad Jokes](https://github.com/Fiestaboard/fiestaboard-plugin--dad-jokes) | Random dad jokes | No |
| [Date & Time](./plugins/date_time/README.md) | Current date/time in many formats | No |
| [Disney Park Queue Times](https://github.com/Fiestaboard/fiestaboard-plugin--disney-parks-times) | Wait times for Disney rides | No |
| [Earthquake Monitor](https://github.com/Fiestaboard/fiestaboard-plugin--earthquake) | Recent USGS earthquake data | No |
| [Element of the Day](https://github.com/Fiestaboard/fiestaboard-plugin--element-of-day) | Periodic table element of the day | No |
| [Facebook Page](https://github.com/Fiestaboard/fiestaboard-plugin--facebook-page) | Show a Facebook Page's followers and likes, with today's change. Paste a Page access token, or sign in with Facebook through your own free Meta app | Own Meta app |
| [Game of Thrones Quotes](https://github.com/rummeyer/fiestaboard-plugin--game-of-thrones-quotes) | A quote from the show, sized to fit the board | No |
| [Generative AI Art](https://github.com/Fiestaboard/fiestaboard-plugin--generative-ai-art) | LLM-generated abstract art using the board's 8-color palette | Yes |
| [Generative Dashboard](https://github.com/Fiestaboard/fiestaboard-plugin--generative-dashboard) | AI-curated dashboard from your other plugins' data | Yes |
| [Generic Data](https://github.com/Fiestaboard/fiestaboard-plugin--generic-data) | Custom data from any JSON/XML URL | No |
| [GitHub](https://github.com/Fiestaboard/fiestaboard-plugin--github) | Pull requests waiting for your review, your own open pull requests, and the CI status and stars of a repository. Signs in to GitHub with a code, no password or token to paste | Sign-in |
| [Google Calendar & Tasks](https://github.com/Fiestaboard/fiestaboard-plugin--google-calendar) | Show today's agenda, what's next and what's happening now from Google Calendar, plus your Google Tasks due today. Signs in to your Google account through your own Google Cloud app | Own app (free) |
| [Guest WiFi](https://github.com/Fiestaboard/fiestaboard-plugin--guest-wifi) | WiFi credentials for guests | No |
| [Hacker News](https://github.com/Fiestaboard/fiestaboard-plugin--hacker-news) | Top Hacker News story title and score | No |
| [Home Assistant](https://github.com/Fiestaboard/fiestaboard-plugin--home-assistant) | Smart home status (doors, locks, garage) | Yes (self-hosted) |
| [Instagram](https://github.com/Fiestaboard/fiestaboard-plugin--instagram) | Show an Instagram professional account's followers, following and posts, with today's change. Paste a long-lived access token or sign in through your own Meta app; the plugin renews the token for you | Own Meta app |
| [ISS Tracker](https://github.com/Fiestaboard/fiestaboard-plugin--iss-tracker) | Real-time ISS position and altitude | No |
| [Last.fm Now Playing](https://github.com/Fiestaboard/fiestaboard-plugin--last-fm) | Currently playing music | Yes (free) |
| [Lightning Alerts](https://github.com/Fiestaboard/fiestaboard-plugin--lightning) | Active NWS weather alerts by US state | No |
| [Lucasfilm Quotes](https://github.com/rummeyer/fiestaboard-plugin--lucasfilm-quotes) | A quote from Star Wars, Indiana Jones and more, sized to fit the board | No |
| [Lyft Bike Share](https://github.com/Fiestaboard/fiestaboard-plugin--lyft-bike-share) | Lyft bike share availability — Bay Wheels, CitiBike, Divvy, and more | No |
| [Mastodon Stats](https://github.com/Fiestaboard/fiestaboard-plugin--mastodon-stats) | Show follower, following and post counts for any Mastodon account, with an optional change since the start of the day. No sign-in needed | No |
| [Moon Phase](https://github.com/Fiestaboard/fiestaboard-plugin--moon-phase) | Current lunar phase and illumination | No |
| [Muni Transit](https://github.com/Fiestaboard/fiestaboard-plugin--muni) | Real-time SF Muni arrivals | Yes (free) |
| [National Day](https://github.com/Fiestaboard/fiestaboard-plugin--national-day) | Today's national days and observances | No |
| [Nearby Aircraft](https://github.com/Fiestaboard/fiestaboard-plugin--nearby-aircraft) | Real-time aircraft tracking | Optional |
| [Netatmo Weather](https://github.com/rummeyer/fiestaboard-plugin--netatmo-weather) | Netatmo Weather Station readings, one module per row | Own app (free) |
| [Network Speed](https://github.com/Fiestaboard/fiestaboard-plugin--network-speed) | Internet download/upload speed | No |
| [On This Day](https://github.com/Fiestaboard/fiestaboard-plugin--on-this-day) | Historical event from today's date | No |
| [Open Meteo Weather](https://github.com/rummeyer/fiestaboard-plugin--open-meteo-weather) | Current weather and the week as color tiles, from Open-Meteo | No |
| [Oura](https://github.com/Fiestaboard/fiestaboard-plugin--oura) | Show your Oura Ring's daily Sleep, Readiness and Activity scores, last night's sleep and resting heart rate, and today's steps. Signs in to your Oura account through your own free Oura API application | Own app (free) |
| [Pet Facts](https://github.com/Fiestaboard/fiestaboard-plugin--pet-facts) | Random cat or dog fact | No |
| [Pi-hole Stats](https://github.com/Fiestaboard/fiestaboard-plugin--pihole) | DNS query stats from local Pi-hole | No |
| [Plex Now Playing](https://github.com/Fiestaboard/fiestaboard-plugin--plex) | Movies, TV episodes and music playing on your Plex server | Yes (Plex token) |
| [Price List](https://github.com/Fiestaboard/fiestaboard-plugin--price-list) | Styled price list or menu sign with page rotation | No |
| [Quote of the Day](https://github.com/Fiestaboard/fiestaboard-plugin--quote-of-day) | Daily inspirational quote | No |
| [Random](./plugins/random/README.md) | Randomly selected values from a custom list, coin flip, or board color | No |
| [Reddit Hot](https://github.com/Fiestaboard/fiestaboard-plugin--reddit-hot) | Top post from any subreddit | No |
| [River Flow](https://github.com/Fiestaboard/fiestaboard-plugin--river-flow) | Real-time USGS streamflow data | No |
| [Santa Tracker](https://github.com/Fiestaboard/fiestaboard-plugin--santa-tracker) | Track Santa's journey on Christmas | No |
| [Shopify](https://github.com/Fiestaboard/fiestaboard-plugin--shopify) | Sales, orders, latest order and low stock from your Shopify store | Yes (Shopify app credentials) |
| [Solar Activity](https://github.com/Fiestaboard/fiestaboard-plugin--solar-activity) | Sunspot count and solar flare data | No |
| [Spacecraft Launches](https://github.com/Fiestaboard/fiestaboard-plugin--spacecraft-launches) | Upcoming rocket launch countdowns | No |
| [Sports Scores](https://github.com/Fiestaboard/fiestaboard-plugin--sports-scores) | NFL, Soccer, NHL, NBA scores | Optional |
| [Spotify](https://github.com/Fiestaboard/fiestaboard-plugin--spotify) | What's playing on your Spotify account, with progress and up next | Yes (your own Spotify app; Premium) |
| [Star Trek Quotes](https://github.com/Fiestaboard/fiestaboard-plugin--star-trek-quotes) | Quotes from TNG, Voyager, DS9 | No |
| [Stardate](https://github.com/Fiestaboard/fiestaboard-plugin--stardate) | Current TNG-era stardate | No |
| [Stocks](https://github.com/Fiestaboard/fiestaboard-plugin--stocks) | Stock prices with color indicators | Optional |
| [Strava](https://github.com/Fiestaboard/fiestaboard-plugin--strava) | Show your latest Strava activity (distance, time, pace) and your recent and year-to-date totals. Signs in to your Strava account through your own free Strava API app | Own app (free) |
| [Sun Art](https://github.com/Fiestaboard/fiestaboard-plugin--sun-art) | Art pattern that follows the sun | No |
| [Surf Conditions](https://github.com/Fiestaboard/fiestaboard-plugin--surf) | Wave height and quality ratings | No |
| [Threads](https://github.com/Fiestaboard/fiestaboard-plugin--threads) | Show your Threads followers, plus profile views and likes from the last two days. Signs in through your own free Meta app, or uses a long-lived access token you paste | Own Meta app |
| [Tide Times](https://github.com/Fiestaboard/fiestaboard-plugin--tide-times) | NOAA tide predictions by station | No |
| [TikTok](https://github.com/Fiestaboard/fiestaboard-plugin--tiktok) | Show your TikTok follower, following, like and video counts. Signs in to your TikTok account through your own free TikTok developer app | Own app (free) |
| [Todoist](https://github.com/Fiestaboard/fiestaboard-plugin--todoist) | Show what's on your Todoist plate: how many tasks are due today, how many are overdue, and the next task to do. Sign in with Todoist, or paste a personal API token | Sign-in |
| [Traffic](https://github.com/Fiestaboard/fiestaboard-plugin--traffic) | Travel time with live traffic | Yes (free tier) |
| [Twitch](https://github.com/Fiestaboard/fiestaboard-plugin--twitch) | See which channels you follow are live on Twitch, with game, viewers and uptime, plus a channel's follower count. Signs in to your Twitch account with a short code | Sign-in |
| [UV Index](https://github.com/Fiestaboard/fiestaboard-plugin--uv-index) | UV index and sun protection advice | No |
| [Visual Clock](https://github.com/Fiestaboard/fiestaboard-plugin--visual-clock) | Large pixel-art style clock | No |
| [Volcano Activity](https://github.com/Fiestaboard/fiestaboard-plugin--volcano) | Active volcanoes from Smithsonian GVP | No |
| [Weather](https://github.com/Fiestaboard/fiestaboard-plugin--weather) | Temperature, UV, precipitation, high/low | Yes (free) |
| [Webhook](https://github.com/Fiestaboard/fiestaboard-plugin--webhook) | Custom message via HTTP webhook | No |
| [White Noise](https://github.com/Fiestaboard/fiestaboard-plugin--white-noise) | Ambient rain/white noise effect | No |
| [Wildfire Monitor](https://github.com/Fiestaboard/fiestaboard-plugin--wildfire) | Active wildfires from NIFC | No |
| [Word Clock](https://github.com/Fiestaboard/fiestaboard-plugin--word-clock) | Time spelled out in words, QLOCKTWO style | No |
| [Word of the Day](https://github.com/Fiestaboard/fiestaboard-plugin--word-of-day) | Word, pronunciation, and definition | No |
| [World of Warcraft](https://github.com/Fiestaboard/fiestaboard-plugin--wow) | Retail character gear, Mythic+ scores, weekly keys, and raid progress from Raider.IO | No |
| [WSDOT Ferries](https://github.com/Fiestaboard/fiestaboard-plugin--wsdot) | WA State ferry schedules and alerts | Yes (free) |
| [YouTube Stats](https://github.com/Fiestaboard/fiestaboard-plugin--youtube-stats) | Show a YouTube channel's subscribers, total views and video count. Uses your own free YouTube Data API key; no sign-in needed | Yes (free) |

### Transition Plugins (Beta, Deprecated)

> ⚠️ **Deprecated.** Enable with the **Transition Plugins** switch in a display's Transition section (Displays → a display → Transition). The transition plugin SDK will not reach general availability; see [Transitions](./docs/features/transitions.md).

Transition plugins drive **frame-by-frame board animations** that go beyond the built-in flip patterns offered by Vestaboard's Local API. They're picked per page (or as a display's transition) and animate the change from one display to the next. Transition plugins are **deprecated**: existing pages keep working, and removal is being considered for v11.

<!-- Sorted alphabetically -->
| Plugin | What It Does |
|--------|--------------|
| [Quiet Library](./plugins/quiet_library/README.md) | Updates word by word in small batches with long pauses — the quietest refresh |
| [Simple Dissolve](./plugins/simple_dissolve/README.md) | Flips changed tiles in a random order for a gradual dissolve |
| [Slot Machine](./plugins/slot_machine/README.md) | Spins each column like a flap reel before locking left-to-right |
| [Typewriter](./plugins/typewriter/README.md) | Reveals the message one character at a time, left-to-right |

Build your own with the [Transition Plugin Development Guide](./docs/internal/development/TRANSITION_PLUGIN_DEVELOPMENT.md).

---

## Features

### Rich Page Editor (WYSIWYG)

Create and edit board pages with a visual editor. See exactly how content will appear on your display, including dynamic data from plugins, colors, and alignment - all in real time.

![Rich Page Editor](./images/page-editor-wysiwyg.png)

### Pencil Draw Mode

Toggle the pencil in the editor toolbar to paint directly on the board preview. Click or drag to fill tiles with any of the 8 board colors, erase, or stamp individual characters — with full undo/redo. Works on every board size, from a single Note to large note arrays.

### Schedule Mode

Use the visual calendar to schedule which page displays at which time. Set different pages for mornings, afternoons, and evenings. Choose a default page for gaps, or turn scheduling off to pick pages manually.

![Schedule Calendar](./images/schedule-calendar.png)

### Multi-Device Support

Create pages for both Vestaboard Flagship (22x6) and Note (15x3). The editor and preview adapt to each device's dimensions automatically.

### FiestaPanel (Virtual Boards)

Turn any TV or screen with a web browser into a split-flap display that fills the screen — no Vestaboard hardware required. A FiestaPanel is a virtual board sized automatically to your screen (flaps drawn at a true-to-life split-flap size, borderless edge to edge), driven by the same pages, schedules, and plugins as a physical board; the TV just opens a URL and shows it, with an optional full flip animation. See the [FiestaPanel guide](docs/features/fiestapanel.md).

### AI Page Drafts (Optional)

Click the **Gen AI** button in the page editor, describe what you want ("commute home dashboard with weather and the next two Muni arrivals"), and an LLM drafts the page for you. You always review and click **Save** — nothing is auto-published to your board.

**Bring your own provider.** FiestaBoard ships with no bundled LLM credentials and supports both **OpenAI-compatible** APIs (OpenRouter, OpenAI, Ollama, LM Studio, vLLM, llama.cpp) and the **Anthropic Messages API** (direct Claude access). See [docs/internal/setup/AI_PROVIDERS.md](docs/internal/setup/AI_PROVIDERS.md) for setup.

### More

- **Configurable Update Interval** - Refresh every 10 seconds to every hour
- **Silence Schedule** - Set quiet hours so the board doesn't flip at night
- **Smart Caching** - Page previews load fast; active displays always get fresh data
- **Docker Ready** - One command to deploy on any system, including Raspberry Pi

---

## Getting Your Board API Key

You'll need your board's API key to finish setup. There are two options:

### Local API (Recommended)

Faster, supports transition animations, works over your local network.

1. Request a Local API enablement token at [vestaboard.com/local-api](https://www.vestaboard.com/local-api)
2. After approval, Vestaboard emails you the token
3. Use the token to enable the Local API on your board (see [Vestaboard Local API docs](https://docs.vestaboard.com/docs/local-api/authentication))
4. Save the API key and note the board's IP address

### Cloud API

Works from anywhere with internet. No transition animations.

1. Go to [web.vestaboard.com](https://web.vestaboard.com)
2. Navigate to **Settings** > **API**
3. Enable **Read/Write API**
4. Copy the key

See [Cloud API Setup](https://fiestaboard.app/docs/setup/cloud-api) for details on choosing between the two modes.

### Note Array

A **Note array** is several Vestaboard Notes tiled into one larger display. FiestaBoard treats the array as a single canvas and renders pages across it. Each Note is 15 × 3 characters, so an array's size is `(notes wide × 15) × (notes tall × 3)` characters.

Five preset sizes are available, plus a custom size up to **8 × 8 Notes**:

| Preset | Notes (W × H) | Characters (W × H) |
|--------|---------------|--------------------|
| 2 side-by-side | 2 × 1 | 30 × 3 |
| 4 side-by-side | 4 × 1 | 60 × 3 |
| 2 stacked | 1 × 2 | 15 × 6 |
| 4 stacked | 1 × 4 | 15 × 12 |
| 2×2 grid | 2 × 2 | 30 × 6 |

Note arrays connect two ways: through the **Vestaboard Cloud API** using an `X-Vestaboard-Token` (from your Vestaboard Cloud API subscription — not the Read/Write key), or in **local mode**, where FiestaBoard drives each Note directly over your network with its own IP and Local API key — no cloud subscription, no rate limit, and transitions work. Configure the board type, size, and connection on its page in **Displays**: paste the token (cloud), or assign each Note to its slot in the tile grid (local) and use **Identify** to flash position numbers on the wall and verify the layout. **Auto-detect from board** can read the array and pick the size for you.

**→ [Note Array setup guide](docs/internal/setup/NOTE_ARRAYS.md)** for the full walkthrough, and the [Note Arrays reference](docs/internal/reference/NOTE_ARRAYS.md) for the dimensions model and API details.

---

## Running on a Raspberry Pi

For most users, the easiest way to run on a Pi is the pre-built **FiestaPi** image — see the [Get Started](#get-started-in-5-minutes) section above for the 4-step flash flow, or the [full Raspberry Pi setup guide](docs/internal/setup/RASPBERRY_PI.md).

If you'd rather run Docker on a Pi you've already set up, the pre-built Docker image supports ARM64 out of the box — follow the same Docker Hub setup above. See the [Raspberry Pi Deployment guide](https://fiestaboard.app/docs/deployment/raspberry-pi) for advanced options.

---

## Stopping and Restarting

Run these from the folder you originally started FiestaBoard in (the one with your `docker-compose.hub.yml` or cloned `docker-compose.yml` and your `./data` directory).

```bash
# Stop FiestaBoard
docker compose down

# Start it again (no rebuild needed)
docker compose up -d

# View logs if something isn't working
docker compose logs -f
```

If you pulled the image with `docker-compose.hub.yml`, add `-f docker-compose.hub.yml` to each command (for example `docker compose -f docker-compose.hub.yml down`).

Then open **http://localhost:4420** — the service starts automatically once the container is running.

---

## Troubleshooting

### Can't reach the web UI

- **Use `http://`, not `https://`.** FiestaBoard is a local-network app served over plain HTTP with no SSL certificate. A `https://localhost:4420` address fails with "connection is not secure", `ERR_SSL_PROTOCOL_ERROR`, or a blank page. Retype the address starting with `http://`.
- **Browser keeps forcing HTTPS?** Some browsers auto-upgrade addresses or remember a past HTTPS visit. Turn off the "Always use secure connections" / "HTTPS-Only Mode" setting for this site, or add `http://localhost:4420` (and `http://fiestaboard.local:4420`) as an exception:
  - **Chrome/Edge:** Settings → Privacy and security → Security → turn off "Always use secure connections".
  - **Firefox:** Settings → Privacy & Security → HTTPS-Only Mode → "Don't enable" (or add an exception for the site).
  - **Safari:** typing `http://` explicitly is enough; it does not force HTTPS on local addresses.
- **Still blank?** Confirm the container is running (`docker compose ps`) and that you're using port `4420` (or whatever host port you mapped).

### Board Not Updating

- Make sure the service shows **Running** on the dashboard (http://localhost:4420)
- Check your board API key is correct (Settings page in the web UI)
- For local mode: verify your board is on the same network as the server
- Check logs: `docker compose logs -f`

### Docker Issues

- Make sure Docker Desktop is running (look for the whale icon)
- Check if the container is running: `docker ps`
- Port conflict? Change the host port in your compose file (left side of `4420:3000`)

### Plugin Issues

- Find the setup guide for your plugin:
  - **Built-in plugins** (Countdown, Date & Time, Random): `plugins/<plugin_name>/docs/SETUP.md` in this repo.
  - **External plugins** (Weather, Stocks, Muni, and all others): open the plugin's GitHub repository, linked in the "All Available Plugins" table above, and look for `docs/SETUP.md` there. You can also reach setup docs from the **Integrations** page in the web UI.
- Verify API keys are correct and have no extra spaces
- Check API rate limits haven't been exceeded

### Still stuck?

- Check the full [Troubleshooting Guide](https://fiestaboard.app/docs/troubleshooting)
- Ask in [Discord](https://discord.gg/2GAqKnRF6h)
- [Open an issue](https://github.com/Fiestaboard/FiestaBoard/issues) on GitHub

---

## MCP Server

FiestaBoard exposes a built-in **MCP (Model Context Protocol) server** at `/api/mcp`. This lets external AI tools — Claude Desktop, Claude Code, or any MCP-compatible client — fully control your FiestaBoard via conversation: install plugins, create pages, manage schedules, and more.

### Connecting Claude Desktop

Claude Desktop only accepts stdio MCP entries, so connect via the `mcp-remote` proxy. First generate a bearer token in **Settings → AI → MCP / external clients**, then add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "fiestaboard": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://fiestaboard.local:4420/api/mcp/",
        "--allow-http",
        "--header",
        "Authorization: Bearer <YOUR_TOKEN>"
      ]
    }
  }
}
```

### Connecting Claude Code

```bash
claude mcp add fiestaboard --transport http \
    --url http://fiestaboard.local:4420/api/mcp/ \
    --header "Authorization: Bearer <YOUR_TOKEN>"
```

### Available tools

The MCP server exposes 28 tools covering the full FiestaBoard API:

| Category | Tools |
|----------|-------|
| Plugins | `list_installed_plugins`, `list_registry_plugins`, `install_plugin`, `enable_plugin`, `disable_plugin`, `uninstall_plugin`, `configure_plugin`, `update_plugin`, `get_template_variables`, `get_plugin_data` |
| Pages | `list_pages`, `get_page`, `create_page`, `update_page`, `delete_page`, `render_page_preview` |
| Schedules | `list_schedules`, `create_schedule`, `update_schedule`, `delete_schedule` |
| Collections | `list_collections`, `create_collection`, `update_collection`, `delete_collection` |
| System | `get_system_status`, `get_settings_summary`, `set_active_page`, `set_schedule_mode` |

The MCP server requires a bearer token for all requests. Generate one in **Settings → AI → MCP / external clients**. See [MCP Clients Setup](docs/internal/setup/MCP_CLIENTS.md) for full setup details and troubleshooting.

---

## Documentation

Full documentation is at **[fiestaboard.app](https://fiestaboard.app)**, including:

- **[Beginner's Guide](https://fiestaboard.app/docs/setup/beginners-guide)** - Step-by-step for non-technical users
- **[Your First 10 Minutes](https://fiestaboard.app/docs/setup/first-10-minutes)** - What to do right after setup
- **[Plugin Directory](https://fiestaboard.app/plugins)** - Browse every plugin and its setup guide
- **[Schedule Mode](https://fiestaboard.app/docs/features/schedule)** - Automate your display
- **[Raspberry Pi Deployment](https://fiestaboard.app/docs/deployment/raspberry-pi)** - Always-on setup
- **[Web Push Backend](docs/development/web-push.md)** - Browser enrollment, test notifications, and delivery limits
- **[Plugin Development Guide](https://fiestaboard.app/docs/development/plugin-guide)** - Build your own plugins

---

## For Developers

If you want to **contribute code** or **build plugins** (not just use FiestaBoard), see the development guides:

- **[Contributing Guide](./CONTRIBUTING.md)** - Branch workflow, PR process, standards
- **[Local Development](./docs/internal/setup/LOCAL_DEVELOPMENT.md)** - Dev environment with hot-reload
- **[Plugin Development](./docs/internal/development/PLUGIN_DEVELOPMENT.md)** - Create custom plugins

```bash
# Development environment (hot-reload for Python, volume mounts)
docker compose -f docker-compose.dev.yml up --build
```

### Project Structure

```text
FiestaBoard/
├── plugins/          # Plugin-based data sources (weather, stocks, etc.)
├── src/              # Platform core (API server, display service, plugin system)
├── web/              # React Router v7 + Vite web UI
├── docs/             # Documentation markdown (synced to the site repo, which builds fiestaboard.app)
├── Dockerfile        # Unified container (API + Web UI + nginx)
└── docker-compose.yml
```

## Accessibility

FiestaBoard aims to meet [WCAG 2.2 Level AA](https://www.w3.org/TR/WCAG22/) standards. We are committed to making the web UI accessible to everyone, including users who rely on assistive technologies. If you find an accessibility issue, please [open an issue](https://github.com/Fiestaboard/FiestaBoard/issues) or reach out on [Discord](https://discord.gg/2GAqKnRF6h).

---

## Sponsors

- [Vestaboard](https://fiestaboard.app/buyavestaboard) — Get $200 off a Vestaboard. Using this referral link helps support FiestaBoard at no extra cost to you.

## Support the Project

FiestaBoard is free and open source. If you find it useful and want to support continued development, consider buying me a coffee!

<a href="https://www.buymeacoffee.com/fiestaboard" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" style="height: 60px !important;width: 217px !important;" ></a>

---

## Disclaimer

FiestaBoard is an independent, open-source project and is not affiliated with, sponsored by, or endorsed by Vestaboard, Inc. "Vestaboard" is a trademark of Vestaboard, Inc. FiestaBoard simply provides software that is compatible with Vestaboard hardware via their official APIs.

Made with ❤️ in San Francisco.
