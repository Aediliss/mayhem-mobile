#!/bin/bash
# Away from any Wi-Fi it knows, the Pi makes its own. Run twice a minute by mayhem-pi-hotspot.timer.
# Started where there is none, it takes about a minute. Wi-Fi lost while running is given five minutes to come back, so
# a router restarting does not trip it. One radio cannot both hold a hotspot and look for other networks, so while
# nobody has joined, it stops every ten minutes and looks for the Wi-Fi it knows.
#
# Set up for a car (install.sh --car): a phone sharing its internet by cable brings the hotspot up at once, even with a
# known Wi-Fi in reach, and NetworkManager passes the phone's internet on to whoever joins.
set -u
RUN=${MAYHEM_RUN:-/run}
MISSED=$RUN/mayhem-pi-hotspot.missed SEEN=$RUN/mayhem-pi-hotspot.seen HELD=$RUN/mayhem-pi-hotspot.held

count() { local n; n=$(cat "$1" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$1"; echo "$n"; }
home() { nmcli -t -f TYPE,STATE,CONNECTION device | grep '^wifi:connected' | grep -qv ':mayhem-hotspot$'; }
# somebody is on the hotspot, or there is no telling
joined() {
  local all i; all=$(iw dev 2>/dev/null) || return 0
  for i in $(awk '$1 == "Interface" {print $2}' <<< "$all"); do iw dev "$i" station dump; done | grep -q '^Station'
}
up() {
  nmcli connection up mayhem-hotspot && return
  # 5 GHz carries the full 2.4 Msps with room to spare, but not every Pi or country setting allows a hotspot there
  nmcli connection modify mayhem-hotspot 802-11-wireless.band bg 802-11-wireless.channel 6
  nmcli connection up mayhem-hotspot
}

if [ -e "${MAYHEM_CAR:-/etc/mayhem-pi-car.json}" ]; then
  ip addr replace 240.3.3.4/32 dev lo   # CAR_IP in car.py: what the car's name leads to
  if nmcli -t -f TYPE,STATE device | grep -q '^ethernet:connected'; then
    nmcli -t -f TYPE,STATE,CONNECTION device | grep -q '^wifi:connected.*:mayhem-hotspot$' || up
    rm -f "$MISSED" "$HELD"; exit 0
  fi
fi

if home; then rm -f "$MISSED" "$HELD"; touch "$SEEN"; exit 0; fi
nmcli -t -f TYPE,STATE device | grep -q '^wifi:' || exit 0

if nmcli -t -f TYPE,STATE,CONNECTION device | grep -q '^wifi:connected.*:mayhem-hotspot$'; then
  if joined; then rm -f "$HELD"; exit 0; fi
  # no Wi-Fi to go back to: leave it be
  nmcli -t -f TYPE,NAME connection show | grep '^802-11-wireless:' | grep -qv ':mayhem-hotspot$' || exit 0
  [ "$(count "$HELD")" -ge 20 ] || exit 0
  rm -f "$HELD"
  nmcli connection down mayhem-hotspot
  for _ in 1 2 3 4 5 6; do sleep "${MAYHEM_WAIT:-5}"; if home; then rm -f "$MISSED"; touch "$SEEN"; exit 0; fi; done
  up; exit
fi

need=2; [ -e "$SEEN" ] && need=10
[ "$(count "$MISSED")" -ge "$need" ] || exit 0
up && rm -f "$MISSED"
