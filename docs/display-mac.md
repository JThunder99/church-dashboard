# A Mac that shows the dashboard on a TV

Use any Mac (a Mac mini behind the green-room or lobby TV works well) to show the dashboard
full screen. The dashboard itself keeps running on the main (booth) Mac; the display Mac only
shows it and runs no server of its own. After setup it needs no keyboard or mouse: when it's
switched on, or the power comes back after a cut, it starts up, logs in and shows the dashboard.

## 1. Install Church Dashboard Display

The display Mac gets **Church Dashboard Display**, a small viewer-only app with no server inside. It runs on macOS 12 (Monterey) and later, so older Mac minis work too. (The main Church Dashboard app needs macOS 13.)
Download `Church-Dashboard-Display-….dmg` from the same
[releases page](https://github.com/JThunder99/church-dashboard/releases) as the main app, drag
it to Applications and open it (the first time, macOS may need **Open Anyway** in System
Settings → Privacy & Security, as in the [install guide](install-mac.md)).

## 2. Point it at the booth Mac

On the **booth Mac**, click the menu-bar icon and note the address under **Other devices**
(for example `http://192.168.20.226:3000`). Giving the booth Mac a fixed IP address in your
router keeps that address from changing.

Church Dashboard Display asks for that address the first time it opens (later: its menu-bar icon
→ **Dashboard Address…**). The dashboard then fills the screen.

The first time, macOS asks to let Church Dashboard Display find devices on your local network.
Click **Allow**, or the dashboard can't load. (To change it later: System Settings → Privacy &
Security → Local Network.)

## 3. Let the Mac run unattended

Menu-bar icon → **Set Up This Mac for Unattended Use…**, then enter an
administrator password. This turns off sleep and the screen saver, keeps the display on, and
makes the Mac start up again by itself after a power cut.

Two settings only you can change (the app shows these too):

1. **Automatic login**: System Settings → Users & Groups → **Automatically log in as** → this
   user. If it's greyed out, turn off FileVault first (System Settings → Privacy & Security).
   Use a standard user without access to anything sensitive, since anyone at the Mac is logged in.
2. **No password on wake**: System Settings → Lock Screen → **Require password after screen
   saver begins or display is turned off** → Never.

On macOS 12 (Monterey) these are in System Preferences: **Users & Groups** → click the lock →
**Login Options** → **Automatic login**; and **Security & Privacy** → **General** → turn off
**Require password after sleep or screen saver begins**.

## 4. That's it

**Start at Login** is on from the first launch, and full screen is remembered, so after every
restart the dashboard comes straight back full screen.

- To leave full screen, **click the dashboard, then press Esc** (turn it back on with **Show Full Screen** in the menu). **⌘R** reloads.
- The dashboard covers the menu bar and Dock, whichever app is in front, so nothing shows over it on the TV.
- The TV gets the dashboard's **TV layout**: everything fits one screen, no scrolling. Cards with
  nothing set up are left out, and a card with more than fits scrolls through slowly by itself
  (the service plan keeps the live item in view while Services LIVE runs). Such a card rolls slowly
  down and back up, like credits; ⚙ Settings → TV layout can switch to a page-by-page glide or fade. Any browser can use
  the same layout with the **TV layout** button in the top bar.
- **Text Size** in the menu makes everything bigger for a TV across the room.
- If the booth Mac or the network isn't up yet, the TV shows "Waiting for the dashboard" and the
  dashboard appears as soon as it answers. If something covers the dashboard and nobody is using
  the Mac, it comes back to the front within a minute.
- **Updates** install themselves overnight (2–5 AM) when **Install Updates Automatically** is on
  (the default), so the TV keeps matching the booth Mac. Use the same Update Channel as the booth Mac.

The main Church Dashboard app can also show its own dashboard full screen (menu →
**Show Dashboard Full Screen**), for a single Mac that runs the dashboard and drives a screen.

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
