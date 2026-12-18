# Church Dashboard

A free, self-hosted, **white-label** production dashboard for church services. One screen (any
browser on the church network: laptop, iPad, phone) shows:

| Panel | Source | How it connects |
|---|---|---|
| Service plan & team (next service from any service type, or pick one from the plan menu; team per service time; declined people who were replaced aren't counted) | Planning Center Services | REST API over the internet (Personal Access Token) |
| Current / next slide, timers | ProPresenter 7 | ProPresenter's local network API (HTTP) |
| Mutes & fader positions | Allen & Heath SQ-5/6/7 | SQ MIDI protocol over TCP 51325 |
| Names, faders, mutes | Behringer X32 / Midas M32 | OSC over UDP 10023 |
| Battery, RF, audio level | Shure ULX-D / QLX-D / Axient | Shure command strings over TCP 2202 |

The dashboard only **reads** from devices; it never changes a mixer or mic setting.

![Dashboard in mock mode](docs/screenshot-mock.png)

![Settings panel](docs/screenshot-settings.png)

## Settings (the gear icon)

Deploy with no configuration at all, then click **⚙** in the top-right corner of the dashboard.
The first person to open it creates an **admin password**; after that, anyone can *view* the
dashboard but only people with the password can change settings.

From the settings panel you can set the church name, logo and accent color; connect Planning
Center; and set up ProPresenter, the mixer (with channel names) and every wireless mic. Saving
writes to the server and takes effect immediately. **Export / Import** downloads or loads the
settings as JSON (never passwords or tokens) for backups or moving to another computer.

Forgot the admin password? Delete `admin` from `church.secrets.json` on the server and restart,
then create a new one.

## White label: what lives where

Nothing church-specific belongs in this repository. The settings page writes these files next to
each other (all gitignored):

| File | Contains |
|---|---|
| `church.config.json` | Church name, logo path, colors, device IPs, channel and mic names |
| `church.secrets.json` | Admin password hash and Planning Center token (file mode 600) |
| `branding/` | Uploaded logo |
| `.env` (optional) | `PORT`, `MOCK_DEVICES`, or `PCO_APP_ID`/`PCO_SECRET` to override the settings page |

`church.config.example.json` shows the file format if you'd rather edit by hand. Point at a
config elsewhere with `CHURCH_CONFIG=/path/to/church.config.json`.

### Mixer notes

- `mixer.type`: `sq`, `x32` or `none`.
- **SQ:** the protocol exposes mutes and fader levels but not channel names or meters, so list the
  channels to show (with names) in `mixer.channels`. Set `midiChannel` to match the console's
  *Setup → Control → MIDI* channel (default 1). The bar shows fader position.
- **X32/M32:** names are read from the console unless you set them in `mixer.channels`.

### Mics

List every mic in `mics`. Mics with a `receiver` IP (and `channel`) are polled live; mics without
one are shown as *not monitored* so the list still matches the stage.

## Install on a Mac (no Terminal)

Download the `.dmg` from [Releases](https://github.com/JThunder99/church-dashboard/releases),
drag **Church Dashboard** to Applications and open it. It runs from the menu bar, starts at login,
opens the dashboard in your browser, and updates itself (Stable or Testing channel) from the menu
bar or ⚙ Settings. Full steps, including the one-time macOS security
prompt: [docs/install-mac.md](docs/install-mac.md).

For a TV in a green room or lobby, install **Church Dashboard Display** on a second Mac (e.g. a
Mac mini): a viewer-only app, no server, that shows the booth Mac's dashboard full screen and
comes back by itself after restarts and power cuts: [docs/display-mac.md](docs/display-mac.md).

With an Apple Developer account, the build signs and notarizes both apps so they open without
any security prompt: [docs/signing.md](docs/signing.md).

The app is built by GitHub Actions on a real Mac (`.github/workflows/macos-app.yml`): every push to
`main`/`develop` produces a test build (under the workflow run's *Artifacts*); each `develop` push also
replaces the rolling **testing** prerelease that Testing-channel Macs update from; and pushing a tag
like `v0.3.0` publishes a Stable release. Each release carries `update.json` + a zipped app for the
in-app updater (`macos/App/Updater.swift`). Build it yourself on a Mac with `macos/build-app.sh` (needs Xcode
command-line tools, Node and Bun).

## Running from source: production and workbench

Run two copies on the church Mac, each with its own `church.config.json` and `.env`:

| | Production | Workbench |
|---|---|---|
| Git branch | `main` | `develop` (or a feature branch) |
| Port | 3000 | 3001 |
| Use | Sunday services | Trying new features before release |

```bash
git clone https://github.com/JThunder99/church-dashboard.git church-dashboard-prod
git clone -b develop https://github.com/JThunder99/church-dashboard.git church-dashboard-workbench
```

In each folder:

1. Install Node.js 20+ (`brew install node`).
2. `npm install`
3. `npm run build && npm start` (for the workbench: `PORT=3001 npm start`).
4. Open `http://<mac-ip>:3000` (or `:3001`) and click **⚙** to configure.

Because the dashboard is read-only, the workbench can safely point at the same live devices.
To keep it running after reboots, use `pm2` (`npm i -g pm2 && pm2 start npm --name dashboard -- start && pm2 save && pm2 startup`).

### Device setup

- **ProPresenter 7:** Settings → Network → *Enable Network*; enter its IP and port in ⚙ Settings.
- **SQ-7:** give the console a static IP; in ⚙ Settings choose *Allen & Heath SQ*, enter the IP and MIDI channel, and name the channels to show.
- **Shure receivers:** static IPs, third-party control enabled; add each mic in ⚙ Settings (leave the IP blank for mics that aren't networked).
- **Planning Center:** create a Personal Access Token at https://api.planningcenteronline.com/oauth/applications
  and paste the Application ID and Secret into ⚙ Settings.

## Development

```bash
npm install
npm run dev:mock   # fake device data, no church network needed
```

Web UI: http://localhost:5173 (Vite, proxies to the server on :3000). Mock mode uses the channel and
mic names from the settings when they exist.

`npm run build:demo` writes `demo/index.html`: a single-file demo of the web app with an in-browser
fake server (simulated devices, settings kept in browser storage), handy for showing the dashboard
without installing anything.

Layout: `server/` (Fastify + WebSocket, one file per device in `server/src/integrations/`) and
`web/` (React + Vite).
