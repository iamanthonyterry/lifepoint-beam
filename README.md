# Lifepoint Beam

A local light show. Phones scan a QR code and become lights that blink on the beat. The host sees every phone camera on one dashboard and controls the tempo and the light.

It runs on your laptop. In the default mode, it needs no internet.

## Run it

```bash
cd "Lifepoint Beam"
npm install
./make-cert.sh          # makes certs/ for this laptop's local address
npm start
```

Or run it as an app, with its own window and no terminal:

```bash
npm run app
```

The app starts the server for you and closes it when you close the window. It needs no separate Node install.

When the built app opens for the first time, macOS asks to let it find and connect to devices on your local network. Press **Allow**. Video from the phones needs this. If you miss the question, open **System Settings > Privacy & Security > Local Network** and turn on **Lifepoint Beam**, then quit and open the app again.

Make a file you can copy to other computers:

```bash
CSC_IDENTITY_AUTO_DISCOVERY=false npm run dist
```

The `.dmg` and `.zip` appear in `dist/` (for example `dist/LifepointBeam-0.4.0-mac.dmg` and `dist/LifepointBeam-0.4.0-mac.zip`). This local build is for Apple Silicon Macs and is not signed with an Apple Developer certificate. It opens at once on this Mac. On another Mac, macOS 15 and later blocks such an app the first time: open **System Settings > Privacy & Security**, then press **Open Anyway**. On older macOS, right-click the app and choose **Open**. For a signed local build, take away the `CSC_IDENTITY_AUTO_DISCOVERY=false` part. Then the Mac must have one signing certificate only. A local build is not notarized. GitHub release builds are signed and notarized.

The `.zip` is for updates. Keep it with the `.dmg` when you publish a release.

## Releases and updates

Lifepoint Beam uses the same release pattern as Lifepoint Screen Display. A Git tag starts a GitHub Actions build. The build publishes the installers and the update files to a GitHub Release. The installed app reads that release to find a newer version.

To make a release, follow the checklist in `RELEASING.md`. In short: set the same version in `package.json` and `package-lock.json`, run `npm test`, commit on `main`, make a tag such as `v0.3.6`, then push `main` and the tag:

```bash
git tag v0.3.6
git push origin main v0.3.6
```

A pushed `v*` tag starts the **Build installers** workflow (`.github/workflows/build.yml`). It builds on macOS. It makes `LifepointBeam-<version>-mac.dmg`, `LifepointBeam-<version>-mac.zip`, and `latest-mac.yml`. Then it publishes them in a GitHub Release. The workflow has no Windows build because the Windows app cannot make its local certificate on a new computer yet.

You can also run **Build installers** by hand from the Actions tab. A hand run builds the files and uploads them for download. It does not make a release.

The release repository is [iamanthonyterry/lifepoint-beam](https://github.com/iamanthonyterry/lifepoint-beam) (the `build.publish` block in `package.json`). It must stay public so the installed app can read releases. To use another repository, change `build.publish` in `package.json`.

Version 0.3.5 is the first version with the updater. Install 0.3.5 once by hand. Older versions cannot find or install updates.

The installed app checks for updates 5 seconds after it starts, then every 4 hours. Open **Settings** and look at **Updates** to see the version and press **Check for updates**. The app downloads a newer version in the background. When the download is done, the button changes to **Restart to update**. Press it to close the app and install the new version.

A copy started with `npm run app` cannot update itself. The Updates section says that updates work only in the installed app. In a web browser, the Updates section says to open the app.

The Mac build in a GitHub Release is signed with the Apple Developer ID certificate for Roses as Humans LLC and notarized by Apple. macOS opens it without the block above. Automatic install needs the installed app and the update to have the same signature. If you have an older unsigned build, install the first signed version by hand one time. After that, **Restart to update** works. A local build made with `CSC_IDENTITY_AUTO_DISCOVERY=false` is not signed and cannot install a signed update by itself.

The build gives the app its own executable ID and a local network reason text. So macOS asks for permission for Lifepoint Beam alone, and shows the reason.

On the first run, the app makes its own certificate in `~/Library/Application Support/lifepoint-beam/certs`. You can set your own domain and public certificate in **Settings** in the app (see below). Then it uses your public certificate instead.

If a server is already running from `npm start`, the app uses it instead of starting a second one.

Open the dashboard on the laptop at the address the terminal prints. Use the `http://` one:

```
http://192.168.2.25:8080/console
```

Put the laptop and all phones on the same Wi-Fi.

## The dashboard

**Left:** one tile per phone, with its live video. The dot is green when the video is connected. The small line shows the picture size, the frame rate and the clock error.

**Right:** the controls.

On a phone, the dashboard address shows only a dark screen with the app name. The dashboard is for the laptop. Phones join with the code, as below. A newer iPad says it is a Mac, so it gets the dashboard.

- **Phones.** **Light only** turns off video from the phones. They still use the camera light, but they send no pictures, so the Wi-Fi stays free. Use this for many phones. **Light + video** turns the feeds back on. Keep that to a few phones.

- **Video quality** (in **Settings**). **Low** is 640x480 at 15 frames per second. **Medium** is 960x540 at 20. **High** is 1280x720 at 24. High looks best on the output, but it needs strong Wi-Fi. Start low and go up. If the Wi-Fi is slow, the phone sends fewer frames. It keeps the size you chose.

- **Phone health.** A strip above the phones names the phones that need attention: offline, locked or in another app, not reporting, not clock synced, clock error over 40 ms, or using the screen light instead of the camera light. **Remove offline phones** takes every phone that is not connected out of the list. Active phones stay.

- **Name and group.** Press **…** on a phone tile to give the phone a name and a group number. The name shows on the tile, on the program line and on the output. The group number (0 to 999) is the number the patterns use. Leave it empty to use the join order.

- **Show check.** Press **Show check** in the top bar before the show. One panel checks eight things: laptop connection, Local Network permission, phone camera light, clock sync, video, output, join QR, and NDI. Each check shows **Pass** or **Fail**, what it found, and the next step. After you fix an item, press **Check again**. On a Mac, the installed app checks Local Network permission by testing a local network connection; if it is off, the panel shows how to open the setting and turn on Lifepoint Beam. In a web browser, the browser handles Local Network access. Video and NDI show **Fail** when they are off; skip those checks if you run a light-only show or do not use NDI.

- **Host lock.** Press **Lock** in the top bar to set a PIN of 4 to 8 digits. Set the first PIN on the laptop itself. After that, another browser on the Wi-Fi must enter the PIN to open the dashboard, change the show or use the NDI feed. Phones still join and send video without the PIN. A wrong PIN makes the next try wait longer. The PIN is saved as a hash in the certificate folder, so it stays after a restart. Press **Locked** to remove the lock. If you forget the PIN, stop the server or app, delete `host-pin.json` from its `certs` folder, then start it again.

- **Settings.** Press **Settings** in the top bar to set your own domain and public certificate, the corner join QR options, the video quality, the beat list, and app updates. See **Public-domain HTTPS** below for the domain steps and **Releases and updates** for updates. Only the laptop can change the domain settings.

- **Tempo.** Set the BPM with the buttons or the field. 120 BPM is one beat every 500 ms. The beat list follows the BPM and the length.
- **Start beats** sends one start time and the whole beat list to every phone.
- **Calibrate** makes every phone blink once per second for 20 seconds. Watch them together. If they match, the clocks are good.
- **Stop** stops every phone, also a show that Follow clock started.
- **Lighting.** **Flash length** sets how long each flash lasts: 1/8, 1/4, 1/2, 3/4 beat, one full beat, or a fixed time in ms. Beat lengths follow the BPM. With **Follow clock** on, they follow the MIDI clock tempo. **Flashes per beat** sets 1, 2 or 4 flashes in each beat. 2 and 4 split the beat into equal parts. Patterns use the beat number, so all flashes in a beat follow the same pattern. Auto uses the camera light where it works and the screen where it does not. Screen only makes every phone use its screen. **Blink all** is a quick test.
- **MIDI clock.** Press **Connect MIDI** and choose an input. **Follow clock** makes the phones start on MIDI Start, stop on MIDI Stop, and follow the MIDI clock tempo. The BPM field and flash length follow the clock. Turn Follow clock off to use Start beats, Calibrate and the BPM field again. **Flash all phones on MIDI notes** makes every phone flash once for each Note On message from the selected input. It uses the Lighting flash length, with at least 80 ms.
- **MIDI on a laptop browser.** Web MIDI needs a secure page. The desktop app works. In a browser, open `http://127.0.0.1:8080/console` on the laptop. The dashboard at the `192.168.…` address is not a secure page, so it cannot use MIDI. Phones never use MIDI.
- **Beat list** (in **Settings**). Type the beat times, in milliseconds from the start. A typed list stays until you press Rebuild from BPM or reload the page.

**Flip camera** switches the program phone between its front and back camera. It works only when the phones send video, because the front camera usually has no light.

**Fill screen** makes the picture fill the whole screen and crops the sides. Press it again for the whole picture with black bars. This also applies to NDI and Syphon.

**Output.** Click a tile to put that phone on the output. The tile gets a red border and a PROGRAM tag. Under **New output**, choose the output you want and press **Add output**:

- **Screen window** opens a separate window with that feed. Open one window per screen and drag each one to the display you want. Click the window for fullscreen. Press **Close** on its row to close it.
- **NDI** publishes the feed as an NDI source called `Lifepoint Beam`. Any NDI receiver on the network sees it: NDI Studio Monitor, OBS, vMix, a switcher. Choose the NDI size under **New output**: 1280x720, 1920x1080 or 3840x2160 (4K). The choice is saved on this laptop.
- **Syphon** (macOS) publishes the feed as a Syphon server called `Lifepoint Beam`. Any Syphon receiver on the Mac sees it.

Each output has a row in the output list. Press **Stop** on the NDI or Syphon row to remove that output. **Clear** makes the output black. NDI and Syphon keep running when you minimize or hide the dashboard window, so you can leave the output on the screen.

**Join QR on output.** Puts the join code on the main output, so people can scan it from the screen. **Corner** keeps the feed and puts the code in a small white card. **Full screen** replaces the feed with a large code. Corner and full screen show on every output window and on NDI. Choose **Off** to go back to the feed alone. Set the card place (**Bottom right**, **Bottom left**, **Top right**, or **Top left**), its **Size** (**Small**, **Medium**, or **Large**), its **Caption** (clear the caption for no text), and **Show web address under the code** in **Settings**. The corner options are saved on this laptop.

In the default mode, phones still need the certificate first, one time each. That code is in **Add phones**. Public-domain HTTPS skips that step.

The NDI and Syphon picture runs at 25 frames per second. The NDI size is 1280x720 by default. The phone picture usually sits in the middle with black bars at the sides, unless **Fill screen** is on. The output row shows the frame count, so you can see it is running.

NDI needs a native library. `npm install` puts it in place (the `grandi` package, with prebuilt files for this Mac). Syphon needs the `node-syphon` package and its macOS framework. `npm install` gets both. On a computer where Syphon is missing or is not a Mac, the **Syphon** choice is greyed out and says not available.

A web page cannot send NDI or Syphon by itself. The dashboard draws the program feed, turns each picture into a JPEG and sends it to the local server, and the server publishes it to NDI or Syphon. One picture is about 60 KB instead of 3.7 MB of raw pixels, so the cost is small.

NDI and Syphon only run while the dashboard page is open. When you close the page, the output stops after 3 seconds. If the page stops sending pictures for 5 seconds, the output also stops, so a frozen frame never stays on the network. A page reload keeps the output, because the page reconnects within the 3 seconds.

**Add phones** opens the one QR code that sets up a phone.

## Add a phone

In the default local-certificate mode, one code does the whole setup. Scan it and the page walks you through:

1. **Install the certificate.** One tap downloads it.
2. **Turn it on.** On iPhone this is Settings > General > About > Certificate Trust Settings. Android trusts it after the install.
3. **Open the light show.** The page checks that the secure show page opens. If it does not open yet, it says why: the certificate is not trusted yet, or the phone cannot reach the laptop. Fix that step, then press **Check again**. Once it opens, the page goes to the show by itself.

Then allow the camera. The show page starts by itself and shows only a dark screen with the app name. Keep it open and unlocked. If the camera is blocked or busy, one button on the screen says what to do.

You do this once per phone. After that, the same code opens the show straight away, with no steps.

The certificate is tied to the laptop address. If the laptop gets a new address, the app and the server make a new server certificate for that address under the same local authority. Phones that already installed the authority keep working. Run `./make-cert.sh` again only if the certificate folder is missing or you want a new authority; then install the new code on the phones again.

### Public-domain HTTPS (no phone certificate)

Phones can join with no certificate install. Use a real domain name that points at the laptop and a certificate from a public authority. Phones already trust that certificate. In this mode the server does not make or renew a local certificate, and it does not change your public certificate files.

The easy way is in the app: press **Settings** in the top bar, enter the domain, choose the certificate chain file and the private key file, then press **Save domain and restart**. The app checks the domain, certificate, key and trust chain before it saves. It restarts the server and reloads the dashboard. Phones must scan the new code after the restart. Press **Use local certificate** to go back to the local certificate. In a web browser, restart the server yourself after you save. You can also put the files in place yourself, as below.

What you need:

1. **A domain name you control**, for example `show.example.com`.
   - Add a DNS `A` record that points to the laptop's Wi-Fi address, for example `192.168.2.25`.
   - Reserve that address on the router so it does not change.
   - Use a public name. The app rejects IP addresses, `localhost`, and `.local` names. Public authorities cannot issue certificates for them.
   - Every phone must be able to look up the name. With normal internet, this works. At a venue with no internet, add a DNS entry on the Wi-Fi router that maps the name to the laptop address.

2. **A public certificate for that name**, for example from Let's Encrypt.
   - Use a DNS challenge (DNS-01). The laptop does not need to be reachable from the internet.
   - If you put the files in place yourself, save the certificate chain as `server.crt` and its private key as `server.key` in the cert folder:
     - From source: `certs/` in this folder.
     - Built app: `~/Library/Application Support/lifepoint-beam/certs/`.
   - Put the full chain in `server.crt`, with the certificate for your domain first, then the intermediate certificate. Put the matching private key in `server.key`. A file with only the leaf certificate, or a self-signed certificate, does not pass the trust check.
   - Set the domain with a file named `public-domain.txt` in the same cert folder. Put only the domain in it:
     ```
     show.example.com
     ```
     Or set `BEAM_PUBLIC_DOMAIN=show.example.com` before you start the server or app. The environment variable wins when both are set. When it is set, the app shows the domain as fixed and does not let you change it in **Settings**.

3. **Start the server or app.** If you used **Settings** in the app, it restarts the server for you. Otherwise, start the server or app. It checks that the certificate covers the domain, is valid now, matches the key, and chains to a trusted public certificate authority. If something is wrong, it stops and says why. It does not change the certificate files. Do not run `make-cert.sh` in this mode. The script also refuses to replace the public certificate. An empty or unreadable `public-domain.txt` is an error, not a switch back to local mode.

In this mode, the join QR code, the QR on the output, and the NDI QR code use `https://show.example.com:8443/join` (or your HTTPS port). Plain `http://` requests to `/join`, `/install`, or `/setup.html` go straight to that address, so the phone does not see the certificate setup page. The **Add phones** steps leave out the certificate steps. `/ca.crt` is not served.

Renew the public certificate before it expires. Replace `server.crt` and `server.key`, then restart the server or app. Phones need no new setup.

## Modes

The dashboard has three modes. Pick one under **Mode** on the dashboard.

- **Light show** is the default mode. Phones blink on the beat and send the camera feed, as below.
- **Team picker** deals the phones into teams at random.
- **Quiz** shows questions on the phones and on every output (output windows, NDI and Syphon), takes one answer from each phone, and keeps a scoreboard.

Each phone gets a random silly game name when it joins, such as **Wobbly Pickle**. The name shows on the phone, on the dashboard tile, on the team board and on the scoreboard. Change it under **…** on a phone tile.

When you leave Light show, the phones stop blinking and close the camera. When you go back to Light show, the camera starts again. Phones that join while another mode is on open straight into that mode, with no camera question.

### Team picker

1. Choose **Team picker** under **Mode**.
2. Set the number of teams (2 to 12) and type a name for each team. Team names can have up to 24 characters.
3. Press **Shuffle teams**.

The laptop puts the online phones in a random order and deals them out one by one, so the teams have the same size, give or take one. Each phone shows its team number, team name and team colour. The team list on the dashboard and the team board on every output (output windows, NDI and Syphon) show who is on each team. Press **Shuffle teams** again for a new deal. A phone that joins after the deal goes to the team with the fewest phones.

### Quiz

1. Choose **Quiz** under **Mode**.
2. Type each question and up to four answers. Pick the correct answer from the **Correct answer** list. Leave an answer empty to remove it. A question needs at least two answers.
3. Press **Save questions**. Press **Add question** to add more questions and **Remove** to delete one.
4. Press **Start quiz**.

Each phone shows the question and the answer buttons. A phone can pick one answer. The answer locks in and cannot change. The dashboard shows how many phones picked each answer. Every output (output windows, NDI and Syphon) shows the question and the answers, and the phone shows **Answer locked in**.

Press **Reveal answer**. Every output and the phones mark the correct answer in green. Each phone shows its own result and score. Each correct answer adds 1 point.

Press **Next question** to go on. On the last question the button says **Show scoreboard**. Press **Scoreboard** at any time to show the top scores on every output and on the phones. The scoreboard lists each phone by game name and score. Press **End quiz** to stop the quiz. Edit the questions again after the quiz ends.

Questions are stored in the server until you change them or close the app.

## Show controls

**Tap tempo.** Press **Tap tempo** on each beat of the song. The BPM follows your taps. A pause of more than 2.5 seconds starts a new count, so a wrong tap is easy to fix.

**Pattern.** Sets how the phones blink together:

- **All**: every phone blinks on every beat.
- **Alternate**: every second phone blinks, then the other half.
- **Rolling**: groups of phones take turns, two beats on and two beats off.
- **Random**: each phone picks its own beats, so the crowd sparkles.

Each phone gets a number when it joins, and the pattern uses that number. A phone that rejoins gets a new number. You can set a **group number** on the dashboard for a phone; the pattern then uses that group number instead. Phones with the same group number blink together. A group change works at once, also in the middle of a show.

The number is the group or join order, not the place in the room. So a pattern makes groups take turns. It cannot move light across the room. If you want light to travel, give the phones group numbers in the order you want, or join them in that order.

**Screen colour.** White, warm, red or blue. This works in **Screen only** mode. The camera light is always white.

Pattern and colour apply at once, also to phones that join later.

## How the sync works

Each phone asks the laptop for the time several times and keeps the fastest answer. That gives the difference between the phone clock and the laptop clock. Phones sync again every 10 seconds, and once more just before each show.

The tile shows `±.. ms`. A small number means a good connection. Above 40 ms, move the phone closer to the router.

A phone that cannot use the camera light blinks with its screen instead. If the camera light stops working during a show, the phone switches to the screen for the rest of the show.

If flashes are dropped, raise the flash length, for example to 1/2 beat or a fixed 200 ms. Some phones cannot switch the camera light faster than about 5 times a second. With Follow clock on, the phones lock to the next MIDI beat after Start and swap future beats when the tempo changes. The lead is 200 ms, so the beat that is on now is never cut off.

A hidden page stops blinking. The phone must stay open and unlocked during a show. Beats that pass while the page is hidden are skipped.

## Limits

- Phone video depends on the phone and the Wi-Fi. Low is 640x480 at 15 frames per second. High is 1280x720 at 24. The picture also costs more Wi-Fi at High: up to 4 Mbit each second for each phone.
- There is no audio. The laptop plays the song.
- If a phone cannot connect at all, check that the Wi-Fi network does not block devices from seeing each other. Many guest networks do.
- On a Mac, the app must have Local Network permission to get video from the phones. If the tiles say no video, open **System Settings > Privacy & Security > Local Network** and turn on **Lifepoint Beam**. Then quit and open the app again.

## How many phones

**Light only: hundreds.** With Start beats, the server sends one small message per show, and each phone runs its own clock. There is almost no traffic. With Follow clock on, the dashboard sends a small window of beats to every phone about every 0.45 seconds. That is about 2.2 short messages each second for each phone, or about 440 each second for 200 phones. The dashboard shows one short row per phone in this mode, so 200 phones fit on one screen. A test with 200 phones joined in 36 ms, and their reports reached the dashboard as one list update.

**Light + video: a few dozen.** One phone sends up to 1.2 Mbit each second on Low, and up to 4 Mbit on High. So thirty phones at Low is about 36 Mbit each second going up into the Wi-Fi, and every phone needs a strong signal at the same time. Use more than one access point and the 5 GHz band. On High, keep it to a handful of phones. Test before the show.

**Screen only** also helps. In that mode the phone does not open the camera at all, so there is no camera permission question and less battery use. The screen blinks instead.

## Tests

```bash
npm test
```

This starts its own server on ports 19080 and 19443 with a temporary certificate folder, then runs a fake camera in the desktop app. It does not touch your show, your settings or your host PIN. It checks:

- The macOS build helper gives the packaged app its own executable UUID, so macOS can ask for Local Network access for Lifepoint Beam alone.
- The phone page shows only the app name, starts the camera with no tap, and has no old hidden controls.
- Low sends 640x480 from the first frame on two fresh phones. Medium is 960x540 and High is 1280x720.
- The camera flip and a dashboard reload keep the video.
- Names and groups show on the tile, and the program name follows.
- A group number changes which beats the phone blinks on in the Alternate pattern.
- Beat flash lengths and fixed flash times show in the hint. Two flashes per beat land in the right windows, and patterns still change on beats.
- A fake MIDI input measures clock tempo, follows MIDI Start and Stop, follows a live tempo change, flashes all phones on MIDI notes, and gives back the manual controls when Follow clock is turned off. The new MIDI routes also need the host PIN when locked.
- When the laptop address changes, the server renews the phone certificate for the new address under the same local authority.
- Public-domain HTTPS mode uses the configured domain and certificate, sends join links and the QR code straight to the public HTTPS address, skips the certificate setup page and CA download, and changes the **Add phones** steps.
- Public-domain mode leaves the public certificate and local authority untouched when the laptop address changes. A missing, expired, wrong-name, mismatched, self-signed, or incomplete-chain public certificate stops the server without changing the files. `make-cert.sh` refuses to replace a public certificate, and an empty or unreadable `public-domain.txt` stops the server instead of falling back to local renewal.
- The in-app **Settings** dialog saves a domain, certificate chain and private key, rejects bad domains, wrong keys, incomplete chains and other origins, starts in public mode after a restart, switches back to the local certificate, and stays read-only when `BEAM_PUBLIC_DOMAIN` is set. The app restart bridge and the server restart steps are also checked.
- The **Updates** section shows the app version and update states, keeps the ready state after a reload, calls the app bridge to check and restart, keeps the update button hidden in a web browser, and the updater wiring checks on start and every 4 hours, reports status, and blocks calls from other origins. The release config uses GitHub Releases with a Mac build.
- The health strip shows offline, hidden, unsynced, clock error and screen-light phones. **Remove offline phones** clears them.
- The setup page opens the show when the phone trusts the certificate, and explains the two failure reasons: the certificate is not trusted yet, or the laptop cannot be reached.
- The dashboard offers off, corner and full screen join QR. The corner place, size, caption and web address options, the video quality controls, and the beat list are in **Settings** and are not in the main sidebar. The QR options are saved for the next dashboard load, and the dialog shows feedback for changes made inside it. **Add output** with **Screen window** opens a real output window that shows the selected corner QR and keeps the feed visible, follows the corner options and a switch to full screen, hides the QR when set to Off, and keeps a long caption inside the card. The output choice lists **Screen window**, **NDI** and **Syphon**.
- **Show check** lists all eight checks with Pass or Fail and a next step. It reports a blocked Local Network permission with a fix action, passes when phones, video, output, QR and NDI are ready, and fails cleanly with no phones. It fails for a loopback-only laptop address, screen-light or unsynced phones, weak clocks, video that does not arrive, a missing picture on the output, Join QR with no place to show it, and NDI with stalled frames.
- The Local Network check reads the Mac default route, does not trust a VPN tunnel for the answer, and maps blocked, refused, timeout and no-network errors to the right result.
- The host PIN locks other browsers and the NDI socket, refuses a wrong PIN, slows down repeated guesses, opens with the right one, and can be removed. The PIN file holds a hash, not the digits.
- NDI keeps sending pictures at full speed while the dashboard window is hidden and while the join QR is shown. NDI frames also draw the corner QR in the chosen corner and size.

It prints one PASS or FAIL line per check and ends with the count. It takes about a minute.

The Electron tests were made for this Mac. The MIDI checks use a fake MIDI input in the dashboard page; test with your real MIDI device too before the show. A real phone is still the best check for the camera and the certificate steps.

## Files

```
make-cert.sh        makes the local certificate
server.mjs          the two servers (http 8080, https 8443)
electron/main.cjs   the desktop app window
electron/preload.cjs  the bridge from the dashboard to the app
electron/updater.cjs  the app update checks and status messages
electron/server-lifecycle.cjs  the server restart steps
electron/local-network.cjs  the macOS Local Network check
electron/public-domain.cjs  public-domain HTTPS setting and certificate checks
electron/syphon.cjs  the Syphon output (macOS)
scripts/setup.cjs    fetches the pinned Syphon framework for builds
public/console.*    the host dashboard
public/qr-options.js  shared join QR choices
public/join.*       the phone page
public/setup.*      the one-scan setup page
public/out.*          the output window (video, join QR, team board and quiz screen)
RELEASING.md        the release checklist
.github/workflows/build.yml  builds installers and GitHub Releases
test/               the saved fake-camera checks: npm test
certs/              made by make-cert.sh, not in git
```
