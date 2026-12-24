# Mayhem Mobile on a Raspberry Pi

A Raspberry Pi with an RTL-SDR becomes a small radio you open from any phone or computer on the same Wi-Fi. The Pi sends
the app and the raw samples; your phone does the decoding. iPhones work too, which cannot use a USB radio in a browser.

It is receive only, and nothing on it can transmit.

## What you need

- A Raspberry Pi 3B+, 4 or 5 with Raspberry Pi OS Bookworm or newer. A 3B or Zero 2 W has only 2.4 GHz Wi-Fi, which may not carry the full 2.4 Msps.
- An RTL-SDR: the [HackerGadgets hat](https://hackergadgets.com/products/rtl-sdr-lora-gps-rtc-hat-for-raspberry-pi), or any dongle.
- With the hat: one USB cable to one of the Pi's USB ports, from its USB-C port (J2) or its internal plug underneath (J6). **Never both:** they
  share the same wires, and with both connected the Pi finds no radio at all. The 40-pin plug carries power but not the radio's data. The antenna goes on the SDR port (J3).

## Install

On the Pi:

```bash
curl -fsSL https://raw.githubusercontent.com/Aediliss/mayhem-mobile/main/pi/install.sh | sudo bash
```

It ends by printing the address to open, and the hotspot's password. It adds to the Pi and removes nothing; if another program
already has the web ports (80 and 443) it stops and says which. Run it again to update the Pi's side. The app updates itself daily.

## On each phone or computer, once

Open `http://<pi's name>.local/` and follow its two steps: trust the Pi's certificate, then open the app. Browsers allow sound,
location and the offline copy only on pages with a trusted certificate. This one can vouch only for this Pi's name and private
addresses, so it is no use for imitating a website.

The certificate comes over plain http, so do this on your own Wi-Fi. If others you do not trust share it, compare the SHA-256 fingerprint your device
shows with the one the installer printed, before you trust it.

After that the app is at `https://<pi's name>.local/`. Add it to your home screen and it opens like any other app. If a phone cannot find
the name, use the Pi's address instead.

## Away from home

About a minute after it finds no Wi-Fi it knows, the Pi makes its own: **Mayhem-Pi**. Join it and open `https://10.42.0.1/`. Maps you have not
looked at before need internet, which this network does not have. While nobody is on it, it
stops for half a minute every ten to look for the Wi-Fi it knows. Wi-Fi that drops while the Pi is running gets five minutes to come back first.

## In a car (Tesla)

The car's browser shows the app, the Pi in the car is the radio, and an iPhone or Android phone on a cable gives both of them internet:
phone, cable, Pi, the Pi's Wi-Fi, car. **Not yet tried in a real car.** The Tesla facts here come from other people's projects.

Two things about a Tesla's browser need getting around: it opens no private addresses, and it accepts only certificates it already trusts. So the
Pi needs a real name. At home, on your Wi-Fi:

1. Sign in at [duckdns.org](https://www.duckdns.org) (free) and add a domain, any name that is free. Keep the page open for its token.
2. On the Pi: `curl -fsSL https://raw.githubusercontent.com/Aediliss/mayhem-mobile/main/pi/install.sh | sudo bash -s -- --car`
   It asks for the name and the token, and certbot asks whether you agree to Let's Encrypt's terms. It ends by printing the car's address and the Pi's Wi-Fi password.

In the car, once:

1. Power the Pi from a USB port that gives 3 A. Plug the phone into one of the Pi's USB ports. iPhone: turn on Personal Hotspot, Allow Others to Join,
   unlock it and tap Trust. Android: turn on USB tethering.
2. Within about a minute the Pi's Wi-Fi, **Mayhem-Pi**, is there. Join it on the car's Wi-Fi screen and turn on **Remain connected in Drive**.
3. In the car's browser open `https://<your name>.duckdns.org/pi/check`, which says what the browser can do, then `https://<your name>.duckdns.org/`, and bookmark it.

After that: plug the phone in, and open the bookmark.

- With no phone plugged in, the Pi's Wi-Fi has no internet. The car is then likely to drop it and go back to its own connection, so it stays online but without the radio.
- On this Wi-Fi all of the car's internet goes through the phone and its data plan, and a Tesla may download its software updates over any Wi-Fi.
- If the car has the Wi-Fi but no internet, turn the iPhone's Personal Hotspot off and on with the cable in. iPhones over a cable can be fussy with Linux.
- While a phone or a network cable gives it internet, the Pi keeps its own Wi-Fi up and stays off your home Wi-Fi.
- The certificate lasts 90 days and renews itself when the Pi has internet. After months unused, run step 2 at home again.
- The name leads to an address that exists only on the Pi's own Wi-Fi. Nothing on the internet can reach the Pi through it.
- It is for a passenger, or for when you are parked.

## Good to know

- One device has the radio at a time: the last one to connect. The other shows a message and can take it back with CONNECT;
  a phone that merely wakes up does not take it.
- If the log says samples are being lost, pick a lower sample rate in Settings, RADIO, or move closer to the Wi-Fi.
- The bias tee is off whenever nobody is connected.
- The hat's LoRa radio and GPS are not used. Its clock is, so the time is right with no network.
- Anyone on the same network can open the app and use the radio. Do not forward its ports to the internet.

## Options

`--car`, `--no-hotspot`, `--no-clock`, and `--remove`, which takes everything off again. When piping: `... | sudo bash -s -- --remove`.

Logs: `journalctl -u mayhem-pi`. To try it without a radio: `python3 mayhem_pi.py --fake --site ../web --state /tmp/tls --port 8443 --http-port 8080`
after `npm run build` in `web/`.
