# A Mac that shows the dashboard on a TV

Use any Mac (a Mac mini behind the green-room or lobby TV works well) to show the dashboard
full screen. The dashboard itself keeps running on the main (booth) Mac; the display Mac only
shows it and runs no server of its own. After setup it needs no keyboard or mouse: when it's
switched on, or the power comes back after a cut, it starts up, logs in and shows the dashboard.

## 1. Install the app

Install Church Dashboard on the display Mac exactly as on the booth Mac
([install guide](install-mac.md)): drag it to Applications and open it.

## 2. Point it at the booth Mac

On the **booth Mac**, click the menu-bar icon and note the address under **Other devices**
(for example `http://192.168.20.226:3000`). Giving the booth Mac a fixed IP address in your
router keeps that address from changing.

On the **display Mac**, click the menu-bar icon → **Display Options** → **Show Dashboard From…**
and enter that address. The display Mac stops its own server; the menu shows
"● Showing the dashboard from 192.168.20.226".

The first time, macOS asks to let Church Dashboard find devices on your local network. Click
**Allow**, or the dashboard can't load. (To change it later: System Settings → Privacy &
Security → Local Network.)

## 3. Let the Mac run unattended

Menu → **Display Options** → **Set Up This Mac for Unattended Use…**, then enter an
administrator password. This turns off sleep and the screen saver, keeps the display on, and
makes the Mac start up again by itself after a power cut.

Two settings only you can change (the app shows these too):

1. **Automatic login**: System Settings → Users & Groups → **Automatically log in as** → this
   user. If it's greyed out, turn off FileVault first (System Settings → Privacy & Security).
   Use a standard user without access to anything sensitive, since anyone at the Mac is logged in.
2. **No password on wake**: System Settings → Lock Screen → **Require password after screen
   saver begins or display is turned off** → Never.

## 4. Show it full screen

Menu → **Show Dashboard Full Screen** (⌘F), and make sure **Start at Login** is checked. Both
are remembered, so after every restart the dashboard comes straight back full screen.

- **Esc** leaves full screen (turn it back on from the menu). **⌘R** reloads the page.
- **Display Options → Text Size** makes everything bigger for a TV across the room.
- If the booth Mac or the network isn't up yet, the TV shows "Waiting for the dashboard" and the
  dashboard appears as soon as it answers. If the dashboard is covered by something else and
  nobody is using the Mac, it comes back to the front within a minute.
- Moving the mouse to the top or bottom edge shows the menu bar or Dock.

## Optional: switch on at a set time

If you'd rather shut the display Mac down between services, it can switch itself on before the
service. In Terminal on the display Mac (every day at 7:30 AM here; it asks for your password):

```bash
sudo pmset repeat wakeorpoweron MTWRFSU 07:30:00
```

To turn that off again:

```bash
sudo pmset repeat cancel
```
