# Church Dashboard

A free, self-hosted, **white-label** production dashboard for church services. One screen (any
browser on the church network: laptop, iPad, phone) shows:

| Panel | Source | How it connects |
|---|---|---|
| Service plan & team | Planning Center Services | REST API over the internet (Personal Access Token) |
| Current / next slide, timers | ProPresenter 7 | ProPresenter's local network API (HTTP) |
| Mutes & fader positions | Allen & Heath SQ-5/6/7 | SQ MIDI protocol over TCP 51325 |
| Names, faders, mutes | Behringer X32 / Midas M32 | OSC over UDP 10023 |
| Battery, RF, audio level | Shure ULX-D / QLX-D / Axient | Shure command strings over TCP 2202 |

The dashboard only **reads** from devices; it never changes a mixer or mic setting.

![Dashboard in mock mode](docs/screenshot-mock.png)

## White label: what lives where

Nothing church-specific belongs in this repository.

| File | Committed? | Contains |
|---|---|---|
| `church.config.example.json` | yes | Template |
| `church.config.json` | **no** (gitignored) | Church name, logo, colors, device IPs, channel and mic names |
| `.env` | **no** (gitignored) | Planning Center token, port, `MOCK_DEVICES` |
| `branding/` | **no** (gitignored) | Logo file referenced by `church.logo` |

Point at a config elsewhere with `CHURCH_CONFIG=/path/to/church.config.json`.

### Mixer notes

- `mixer.type`: `sq`, `x32` or `none`.
- **SQ:** the protocol exposes mutes and fader levels but not channel names or meters, so list the
  channels to show (with names) in `mixer.channels`. Set `midiChannel` to match the console's
  *Setup → Control → MIDI* channel (default 1). The bar shows fader position.
- **X32/M32:** names are read from the console unless you set them in `mixer.channels`.

### Mics

List every mic in `mics`. Mics with a `receiver` IP (and `channel`) are polled live; mics without
one are shown as *not monitored* so the list still matches the stage.

## Running it: production and workbench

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
3. `cp church.config.example.json church.config.json` and `cp .env.example .env`, then edit both.
4. `npm run build && npm start` (set `PORT=3001` in the workbench `.env`).
5. Open `http://<mac-ip>:3000` (or `:3001`).

Because the dashboard is read-only, the workbench can safely point at the same live devices.
To keep it running after reboots, use `pm2` (`npm i -g pm2 && pm2 start npm --name dashboard -- start && pm2 save && pm2 startup`).

### Device setup

- **ProPresenter 7:** Settings → Network → *Enable Network*; set `propresenter.host`/`port`.
- **SQ-7:** give the console a static IP on the production network; set `mixer.host`.
- **Shure receivers:** static IPs, third-party control enabled; add them to `mics`.
- **Planning Center:** create a Personal Access Token at https://api.planningcenteronline.com/oauth/applications
  and put it in `.env`.

## Development

```bash
npm install
npm run dev:mock   # fake device data, no church network needed
```

Web UI: http://localhost:5173 (Vite, proxies to the server on :3000). Mock mode uses the channel and
mic names from `church.config.json` when one exists.

Layout: `server/` (Fastify + WebSocket, one file per device in `server/src/integrations/`) and
`web/` (React + Vite).
