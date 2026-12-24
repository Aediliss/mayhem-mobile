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

## Good to know

- One device has the radio at a time: the last one to connect. The other shows a message and can take it back with CONNECT;
  a phone that merely wakes up does not take it.
- If the log says samples are being lost, pick a lower sample rate in Settings, RADIO, or move closer to the Wi-Fi.
- The bias tee is off whenever nobody is connected.
- The hat's LoRa radio and GPS are not used. Its clock is, so the time is right with no network.
- Anyone on the same network can open the app and use the radio. Do not forward its ports to the internet.

## Options

`--no-hotspot`, `--no-clock`, and `--remove`, which takes everything off again. When piping: `... | sudo bash -s -- --remove`.

Logs: `journalctl -u mayhem-pi`. To try it without a radio: `python3 mayhem_pi.py --fake --site ../web --state /tmp/tls --port 8443 --http-port 8080`
after `npm run build` in `web/`.
