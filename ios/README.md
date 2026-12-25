# Mayhem Mobile for iPhone and iPad

A small app around the published web app. **It has no copy of the web app inside:** it opens
<https://aediliss.github.io/mayhem-mobile/>, so whatever is merged to `main` is in the app the next time it opens. The page keeps
its own offline copy, as in Chrome, so after the first time it also opens with no signal. An app left in the background for a while loads a newer
version by itself when you come back to it, unless a radio is in use.

What the app adds is a way to the radios, which Safari cannot reach:

- **A HackRF on the USB-C port** (receive only). It needs RocketGod's iPhone support in its firmware: on a computer, in Chrome,
  Settings, Firmware, ADD IPHONE SUPPORT (offered for the HackRF Pro so far). On a PortaPack, open HackRF mode, then plug it in. An iPhone 15 or newer, or an iPad with USB-C.
- **An RTL-SDR on a Raspberry Pi** ([pi/](../pi/README.md)), by its name or address. No certificate to install: the app asks once whether it is your Pi.

An RTL-SDR plugged into the iPhone itself cannot work; iOS gives apps no way to one.

Tap CONNECT and choose. iOS then asks to allow the app on your local network, which is how it reaches both.
Chat's Google and Apple sign-in are made for browsers and are not expected to work in the app.

## Put it on your iPhone

1. Open `ios/Mayhem.xcodeproj` in Xcode (16 or newer). Under the Mayhem target, Signing & Capabilities, choose your team.
2. Plug in the iPhone, choose it at the top of the window, press Run. The first time, iOS asks for Developer Mode (Settings, Privacy & Security).

With a free Apple account the app stops opening after 7 days until you press Run again. With a paid one ($99 a year) it lasts a year.

To keep your team out of git, put `DEVELOPMENT_TEAM = ABCDE12345` in `ios/Local.xcconfig`. If Xcode says the bundle identifier is taken, add your own there too:
`PRODUCT_BUNDLE_IDENTIFIER = com.yourname.mayhem`.

## Share it with TestFlight

This needs the paid account.

1. On [App Store Connect](https://appstoreconnect.apple.com/apps) add an app with the bundle identifier above. Its name has to be one nobody uses on the App Store, and
   "Mayhem Mobile" is likely taken by RocketGod's own app.
2. In Xcode choose Any iOS Device, then Product, Archive, then Distribute App, TestFlight.
3. In App Store Connect, TestFlight: people on your team can have it at once; friends get a link after Apple's beta review.

A TestFlight build runs for 90 days, so send a new one (raise `CURRENT_PROJECT_VERSION` in `Config.xcconfig`) before then. That is the only regular reason to:
changes to the web app need no new build. Changes in `ios/Mayhem` do.

Mayhem Mobile is GPL-3.0 with several authors, and the GPL's terms and Apple's have clashed before (VLC was taken off the App Store in 2011 over it).
Before sharing it more widely than with friends, ask RocketGod.

## How it fits together

- `Mayhem/WebViewController.swift`: the web view, and what a browser would do for a page (dialogs, saved files, links out, permissions).
- `Mayhem/Pipes.swift`: carries bytes for the page: datagrams to local addresses, and WebSockets to a Pi. It knows nothing of radios.
- `web/src/iosapp.ts` is the page's end of the pipes and the radio chooser; `web/src/netrf.ts` speaks to the HackRF. They are updated with the web app.
- `test/run.sh` runs it all in the simulator against a stand-in HackRF and the Pi's server with a simulated dongle. CI: `.github/workflows/ios.yml`.
