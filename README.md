# Church Dashboard

A free, self-hosted production dashboard for Sunday services. One screen (any browser on the
church network — laptop, iPad, phone) shows:

| Panel | Source | How it connects |
|---|---|---|
| Service plan & team | Planning Center Services | REST API over the internet (Personal Access Token) |
| Current / next slide, timers | ProPresenter 7 | ProPresenter's local network API (HTTP) |
| Channel names, faders, mutes | Behringer X32 / Midas M32 | OSC over UDP 10023 on the LAN |
| Battery, RF, audio level | Shure ULX-D / QLX-D / Axient | Shure command strings over TCP 2202 on the LAN |

![Dashboard in mock mode](docs/screenshot-mock.png)

## Run it on the church Mac

1. Install Node.js 20+ (`brew install node` or https://nodejs.org).
2. `npm install`
3. `cp .env.example .env` and fill in your Planning Center token and device IPs.
4. `npm run build && npm start`
5. Open `http://<mac-ip>:3000` from any device on the network.

To keep it running after reboots, use a LaunchAgent or `pm2` (`npm i -g pm2 && pm2 start npm -- start && pm2 save && pm2 startup`).

### Device setup

- **ProPresenter 7:** Settings → Network → *Enable Network*; set `PROPRESENTER_HOST`/`PORT`.
- **X32/M32:** give the console a static IP; set `MIXER_HOST`.
- **Shure receivers:** enable third-party control on the network; list IPs in `SHURE_RECEIVERS`.
- **Planning Center:** create a Personal Access Token at https://api.planningcenteronline.com/oauth/applications.

## Development

```bash
npm install
npm run dev:mock   # fake device data — no church network needed
```

Web UI: http://localhost:5173 (Vite, proxies to the server on :3000).

Layout: `server/` (Fastify + WebSocket, one file per integration in `server/src/integrations/`)
and `web/` (React + Vite).
