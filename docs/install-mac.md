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
| Open Dashboard | Opens the dashboard in your browser |
| Other devices: http://… | The address to open on iPads, phones and other computers on the same network |
| Copy Address for Other Devices | Copies that address |
| Start at Login | Starts the dashboard automatically when this Mac logs in (on by default) |
| Keep Mac Awake | Stops the Mac from sleeping while the dashboard runs; the screen can still turn off (on by default) |
| Restart Server | Restarts the dashboard if something looks stuck |
| Show Logs | Shows the log file, useful when asking for help |
| Open Settings Folder | Your settings, logo and saved passwords (back this up) |
| Quit | Stops the dashboard |

## Updating

Download the new .dmg, quit Church Dashboard from the menu bar, and drag the new version onto
Applications (choose **Replace**). Your settings are kept: they live in
`~/Library/Application Support/Church Dashboard`, not inside the app.

## Uninstalling

Quit it from the menu bar, turn off **Start at Login**, and drag the app to the Trash. To remove
your settings too, delete `~/Library/Application Support/Church Dashboard`.
