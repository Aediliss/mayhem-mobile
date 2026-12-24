#!/bin/bash
# Away from any Wi-Fi it knows, the Pi makes its own. Run once a minute by mayhem-pi-hotspot.timer.
# Two misses in a row are needed, so a router restarting does not trip it. Once up, the hotspot stays until the Pi
# restarts: one radio cannot both hold a hotspot and look for other networks.
set -u
MISSED=/run/mayhem-pi-hotspot.missed
if nmcli -t -f TYPE,STATE device | grep -q '^wifi:connected'; then rm -f "$MISSED"; exit 0; fi
nmcli -t -f TYPE,STATE device | grep -q '^wifi:' || exit 0
if [ ! -e "$MISSED" ]; then touch "$MISSED"; exit 0; fi
nmcli connection up mayhem-hotspot && exit 0
# 5 GHz carries the full 2.4 Msps with room to spare, but not every Pi or country setting allows a hotspot there
nmcli connection modify mayhem-hotspot 802-11-wireless.band bg 802-11-wireless.channel 6
nmcli connection up mayhem-hotspot
