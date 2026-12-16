# Install Church Dashboard on a Mac

No Terminal needed. Works on macOS 13 (Ventura) or newer, Apple Silicon or Intel.

1. **Download** `Church-Dashboard-x.y.z.dmg` from the
   [latest release](https://github.com/JThunder99/church-dashboard/releases/latest).
2. **Open the .dmg** and drag **Church Dashboard** onto the **Applications** folder.
3. **Open Church Dashboard** from Applications.
   - The first time, macOS says it *could not verify* the app (it isn't signed with a paid Apple
     developer account). Click **Done**, then open **System Settings → Privacy & Security**, scroll
     down and click **Open Anyway** next to Church Dashboard. Confirm with your password.
     You only do this once.
   - If macOS asks to **find devices on your local network**, click **Allow**. The dashboard needs
     this to reach ProPresenter, your mixer and mic receivers.
4. The dashboard opens in your browser. Click **⚙** in the top-right corner, create an admin
   password, and fill in your church's settings.

Church Dashboard now lives in the **menu bar** (top-right of the screen) and starts automatically
when the Mac logs in.

## The menu-bar icon

| Menu item | What it does |
|---|---|
| Version … (build …) | The version this Mac is running (also shown when you hover over the icon) |
| Open Dashboard | Opens the dashboard in your browser |
| Other devices: http://… | The address to open on iPads, phones and other computers on the same network |
| Copy Address for Other Devices | Copies that address |
| Show Dashboard Full Screen | Shows the dashboard full screen on this Mac, also after every restart (Esc leaves). For a TV in a green room or lobby: see [display Mac](display-mac.md) |
| Display Options | Which dashboard to show (this Mac's, or the booth Mac's on a display-only Mac), text size, and unattended setup |
| Start at Login | Starts the dashboard automatically when this Mac logs in (on by default) |
| Keep Mac Awake | Stops the Mac from sleeping while the dashboard runs; the screen can still turn off (on by default) |
| Check for Updates… / Install Update… | Checks for a new version, or installs one that's ready |
| Update Channel | **Stable** for Sunday use; **Testing** gets every `develop` build (for a workbench Mac) |
| Restart Server | Restarts the dashboard if something looks stuck |
| Show Logs | Shows the log file, useful when asking for help |
| Open Settings Folder | Your settings, logo and saved passwords (back this up) |
| Quit | Stops the dashboard |

## Updating

Church Dashboard checks for new versions on its own (shortly after it starts, then every 6 hours).
When one is ready, an **Update available** button appears next to ⚙ in the dashboard, and the
menu-bar item changes to **Install Update…**. Install it from either place:

- **Menu bar:** click **Install Update…**, then **Install and Relaunch**.
- **Dashboard (any device):** ⚙ Settings → **Updates** → **Install** (needs the admin password).

Nothing installs by itself. The dashboard goes offline for about a minute while the app replaces
itself and reopens, so avoid updating during a service. Your settings are kept: they live in
`~/Library/Application Support/Church Dashboard`, not inside the app. Updates don't trigger the
macOS "could not verify" prompt again.

**Channels.** *Stable* (the default) gets official releases. *Testing* gets every build of the
`develop` branch, so a workbench Mac can try new features before they reach Sunday. Switch in the
menu bar (**Update Channel**) or in ⚙ Settings → Updates. Switching back to Stable waits for the
next Stable release rather than going back a version.

If the Mac user isn't an administrator, the app can't replace itself in Applications; install the
new .dmg by hand instead.

## Uninstalling

Quit it from the menu bar, turn off **Start at Login**, and drag the app to the Trash. To remove
your settings too, delete `~/Library/Application Support/Church Dashboard`.
