# Phase 3 acceptance: Steam library and Downloads

Run this on the Steam Deck with the controller. You only need your phone with the Steam app for the sign-in (item 1). Keep Wi-Fi on unless item 6 says otherwise.

## Before you start

- The Deck runs a build with the Steam library and Downloads tab.
- Your Steam account has a few games you own, some installed and some not. Pick one small game that is not installed to test with (item 4).
- The Steam app is on your phone and you know your Steam login.

## Checklist

Each item says what to do and what should happen. Mark each one pass or fail in the table at the end.

### 1. Connect Steam

**What to do:** Open the launcher. Go to **Settings**, then **Steam library**, then select **Connect**.

**What should happen:** Steam's sign-in page fills the screen and shows a QR code. Open the Steam app on your phone, scan the code, and follow the prompts in the app. The page closes by itself and the launcher comes back at once. You can use the controller right away. A small "Loading your Steam games…" line shows while the list loads, then the library fills with every game you own, including games that are not installed.

### 2. Cancel the sign-in

**What to do:** Select **Connect** again. When the QR code page appears, press **B** (Back) or the **Steam** button on the Deck.

**What should happen:** The page closes right away and you are back in the launcher. Nothing is signed in and nothing breaks. The library still shows what it showed before.

### 3. Library filters and "Not installed" tags

**What to do:** Open the library. Use the library filters to look at installed games and games that are not installed. Check how many games each filter shows.

**What should happen:** Games you own that are not on the Deck are tagged **Not installed**. Installed games have no tag. The installed count and the not-installed count add up to the total number of games you own on Steam.

### 4. Install a small game (no Steam window)

**What to do:** Pick a small game tagged **Not installed**. Select it and press its **Install** button.

**What should happen:** Normally no Steam window appears at all. Open the **Downloads** tab. It shows progress, size, speed, time left and free space for the game. Steam downloads say **Steam manages this download**, and there is no pause or cancel button for them. This is expected. When the download finishes, the game changes to **Playable**.

If Steam's own install dialog appears, it should appear only right after you pressed **Install** (the launcher first says "Opening Steam’s install window… Press Home to cancel."). It should then go away by itself, and the launcher should come back. Pressing the **Steam** button closes it at any time; the game then is not left behind in **Downloads**. If the dialog stays on screen or you have to close it, that is a fail. Record it.

### 5. Install two games quickly

**What to do:** Press **Install** on one not-installed game, then press **Install** on a second one within a few seconds.

**What should happen:** Steam restarts once for both installs, not twice. Both games appear in the **Downloads** tab. Both finish and become **Playable**. Record anything that looks wrong during the restart.

### 6. Owned list with Wi-Fi off

**What to do:** Turn Wi-Fi off (use the Wi-Fi control in the Quick Menu, or the network settings in Desktop Mode). Then restart the Deck (Quick Menu, then **Restart**).

**What should happen:** The Deck starts into the launcher normally. The library still shows the games you own, including the not-installed ones, from the saved list. Turn Wi-Fi back on when you are done.

### 7. Disconnect Steam

**What to do:** Go to **Settings**, then **Steam library**, then select **Disconnect**. The button changes to **Press again to disconnect**. Press **A** again.

**What should happen:** Nothing happens on the first press except the button change. Moving away from the button cancels it. After the second press, games you own that are **not installed** disappear from the library. Games that are **installed** stay, and they still play. You can reconnect with item 1.

### 8. Still connected after a restart

**What to do:** With Steam connected (item 1), restart the Deck. Go to **Settings**, then **Steam library**.

**What should happen:** It still says **Connected**, with the time of the last sync.

### 9. The owned list the next day

**What to do:** Leave the Deck for a day (or longer), then open the launcher and the library.

**What should happen:** The games you own are still there, including the not-installed ones. If Steam ended the web sign-in meanwhile, **Settings** says **Sign-in expired** and the library shows a **Reconnect** button. The library is never empty. Selecting **Reconnect** works like item 1.

### 10. Install while another game downloads

**What to do:** While a game is downloading (item 4), press **Install** on another not-installed game.

**What should happen:** No Steam window pops up. The second game shows as **Up next** (queued) in the **Downloads** tab and starts when the first one finishes.

### 11. Install, then play another game

**What to do:** Press **Install** on a not-installed game, then right away open an installed game and press **Play**.

**What should happen:** The game starts and keeps running. Steam does not close it. If Steam was restarting for the install, the start screen says **Steam is restarting…** first, then the game starts.

### 12. Record which install path happened

Write which install path you saw in item 4 in the blank line below. Write **silent** if no Steam window appeared, or **dialog** if Steam's install dialog appeared and went away by itself. Add any other notes.

Install path seen in item 4: ______________________________________________

Notes: ______________________________________________________________________

## Results

Mark each item pass or fail.

| # | Item | Result | Notes |
|---|---|---|---|
| 1 | Connect Steam | | |
| 2 | Cancel the sign-in | | |
| 3 | Library filters and tags | | |
| 4 | Install a small game | | |
| 5 | Install two games quickly | | |
| 6 | Owned list with Wi-Fi off | | |
| 7 | Disconnect Steam | | |
| 8 | Still connected after a restart | | |
| 9 | Owned list the next day | | |
| 10 | Install while another game downloads | | |
| 11 | Install, then play another game | | |
| 12 | Install path recorded | | |

## If something goes wrong

1. Take a photo of the screen showing the problem. If the screen shows an error, include it in the photo.
2. Switch to **Desktop Mode** and open **Konsole**.
3. Run this command and press **Enter**:

   ```
   bash ~/Downloads/atrium-report.sh
   ```

4. Copy the output or save a photo of it.
5. Send the photo and the output with a short note saying which item failed and what you did just before it.
