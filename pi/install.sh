#!/bin/bash
# Turns a Raspberry Pi with an RTL-SDR into a radio for Mayhem Mobile. Run it again to update; --remove undoes it.
#
#   curl -fsSL https://raw.githubusercontent.com/Aediliss/mayhem-mobile/main/pi/install.sh | sudo bash
#
# It adds: two services and two timers named mayhem-pi*, /opt/mayhem-pi, /var/lib/mayhem-pi, a Wi-Fi hotspot profile
# used only when no known Wi-Fi is around, and (with the HackerGadgets hat) its clock in config.txt. Nothing else on
# the Pi is changed or removed.
#
# Options (after `sudo bash -s --` when piped): --no-hotspot  --no-clock  --remove
set -euo pipefail
RAW=https://raw.githubusercontent.com/Aediliss/mayhem-mobile/main/pi
APP=/opt/mayhem-pi DATA=/var/lib/mayhem-pi
FILES="mayhem_pi.py update_site.py welcome.html hotspot.sh"

main() {   # read whole before any of it runs: piped into bash, a program it starts could swallow the rest
hotspot=1 clock=1 remove=0
for a in "$@"; do
  case $a in
    --no-hotspot) hotspot=0 ;; --no-clock) clock=0 ;; --remove) remove=1 ;;
    *) echo "unknown option $a" >&2; exit 2 ;;
  esac
done
say() { printf '\n== %s\n' "$*"; }
die() { echo "Stopped: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "run this with sudo"

BOOT=/boot/firmware/config.txt; [ -e "$BOOT" ] || BOOT=/boot/config.txt
drop_clock() { [ -e "$BOOT" ] && sed -i '/^# mayhem-pi begin$/,/^# mayhem-pi end$/d' "$BOOT"; }

if [ $remove = 1 ]; then
  systemctl disable --now mayhem-pi.service mayhem-pi-update.timer mayhem-pi-hotspot.timer 2>/dev/null || true
  rm -f /etc/systemd/system/mayhem-pi*.service /etc/systemd/system/mayhem-pi*.timer /etc/modprobe.d/mayhem-pi-rtlsdr.conf \
    /etc/NetworkManager/dnsmasq-shared.d/mayhem-pi.conf
  systemctl daemon-reload
  if command -v nmcli >/dev/null; then nmcli connection delete mayhem-hotspot 2>/dev/null || true; fi
  drop_clock || true
  rm -rf "$APP" "$DATA"
  if id mayhem-pi >/dev/null 2>&1; then userdel mayhem-pi || true; fi
  echo "Mayhem Mobile is off this Pi. The rtl-sdr package was left installed."
  exit 0
fi

HOST=$(hostname -s | tr '[:upper:]' '[:lower:]')

# something else already answering as a web server would keep ours from starting: say so before changing anything
if ! systemctl is-active -q mayhem-pi.service 2>/dev/null; then
  busy=$(ss -Hltnp '( sport = :80 or sport = :443 )' | grep -vE ' (127\.|\[::1\])' || true)
  [ -z "$busy" ] || die "another program on this Pi is using port 80 or 443. Stop it first, then run this again:
$busy"
fi

say "Packages"
apt-get update -q
apt-get install -y -q rtl-sdr python3 openssl avahi-daemon iproute2 iw usbutils curl

say "Program"
install -d "$APP"
here=$(dirname "$(readlink -f "${BASH_SOURCE[0]:-/nonexistent/x}")")
for f in $FILES; do
  if [ -e "$here/$f" ]; then install -m 644 "$here/$f" "$APP/$f"
  else curl -fsSL --retry 5 "$RAW/$f" -o "$APP/$f.new" && mv "$APP/$f.new" "$APP/$f"; fi
done
chmod 755 "$APP/hotspot.sh"
id mayhem-pi >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin mayhem-pi
usermod -aG plugdev mayhem-pi
install -d -o mayhem-pi -g mayhem-pi -m 750 "$DATA"

# Linux's TV driver takes the dongle otherwise
echo 'blacklist dvb_usb_rtl28xxu' > /etc/modprobe.d/mayhem-pi-rtlsdr.conf
modprobe -r dvb_usb_rtl28xxu 2>/dev/null || true
udevadm control --reload && udevadm trigger --subsystem-match=usb || true

say "The app"
runuser -u mayhem-pi -- python3 "$APP/update_site.py" "$DATA/site" || [ -e "$DATA/site/current" ] || die "the app could not be downloaded. Run the same command again in a few minutes."

cat > /etc/systemd/system/mayhem-pi.service <<UNIT
[Unit]
Description=Mayhem Mobile: the web app and this Pi's radio
After=network.target

[Service]
User=mayhem-pi
SupplementaryGroups=plugdev
ExecStart=/usr/bin/python3 $APP/mayhem_pi.py
Restart=always
RestartSec=3
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=$DATA
ProtectHome=yes
PrivateTmp=yes
Nice=-5

[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/mayhem-pi-update.service <<UNIT
[Unit]
Description=Mayhem Mobile: fetch the latest web app

[Service]
Type=oneshot
User=mayhem-pi
ExecStart=/usr/bin/python3 $APP/update_site.py $DATA/site
UNIT
cat > /etc/systemd/system/mayhem-pi-update.timer <<UNIT
[Unit]
Description=Mayhem Mobile: look for a new web app daily

[Timer]
OnBootSec=5min
OnUnitActiveSec=1d
RandomizedDelaySec=10min

[Install]
WantedBy=timers.target
UNIT

pass=
if [ $hotspot = 1 ] && command -v nmcli >/dev/null && systemctl is-active -q NetworkManager && nmcli -t -f TYPE device | grep -qx wifi; then
  say "Hotspot for when there is no Wi-Fi"
  if ! nmcli connection show mayhem-hotspot >/dev/null 2>&1; then
    band=(802-11-wireless.band bg 802-11-wireless.channel 6)
    if iw list 2>/dev/null | grep -qE '5180(\.0)? MHz' ; then band=(802-11-wireless.band a 802-11-wireless.channel 36); fi
    pass=$(python3 -c 'import secrets; print("-".join("".join(secrets.choice("abcdefghjkmnpqrstuvwxyz23456789") for _ in range(4)) for _ in range(3)))')
    nmcli connection add type wifi con-name mayhem-hotspot ifname '*' autoconnect no ssid "Mayhem-Pi" \
      802-11-wireless.mode ap "${band[@]}" 802-11-wireless-security.key-mgmt wpa-psk 802-11-wireless-security.proto rsn \
      802-11-wireless-security.pairwise ccmp 802-11-wireless-security.psk "$pass" \
      ipv4.method shared ipv4.addresses 10.42.0.1/24 ipv6.method disabled >/dev/null
  else
    pass=$(nmcli -s -g 802-11-wireless-security.psk connection show mayhem-hotspot)
  fi
  # phones that ask the hotspot rather than the local network for .local names
  install -d /etc/NetworkManager/dnsmasq-shared.d
  echo "address=/$HOST.local/10.42.0.1" > /etc/NetworkManager/dnsmasq-shared.d/mayhem-pi.conf
  cat > /etc/systemd/system/mayhem-pi-hotspot.service <<UNIT
[Unit]
Description=Mayhem Mobile: a hotspot when no known Wi-Fi is around

[Service]
Type=oneshot
ExecStart=$APP/hotspot.sh
UNIT
  cat > /etc/systemd/system/mayhem-pi-hotspot.timer <<UNIT
[Unit]
Description=Mayhem Mobile: look after the hotspot

[Timer]
OnBootSec=30s
OnUnitActiveSec=30s
AccuracySec=5s

[Install]
WantedBy=timers.target
UNIT
fi

if [ $clock = 1 ] && [ -e "$BOOT" ] && ! grep -q '^dtoverlay=i2c-rtc' "$BOOT"; then
  say "The hat's clock, so the time is right with no network (works after a restart)"
  # [all]: whatever model filter the file ends in does not apply to these
  printf '%s\n' '# mayhem-pi begin' '[all]' 'dtparam=i2c_arm=on' 'dtoverlay=i2c-rtc,pcf85063a' '# mayhem-pi end' >> "$BOOT"
fi

systemctl daemon-reload
systemctl enable -q --now mayhem-pi-update.timer
if [ -n "$pass" ]; then systemctl enable -q --now mayhem-pi-hotspot.timer; fi
systemctl enable -q mayhem-pi.service
systemctl restart mayhem-pi.service

say "Checking"
ok=0
for _ in $(seq 20); do curl -fsk -o /dev/null "https://127.0.0.1/pi/status.json" && { ok=1; break; }; sleep 1; done
[ $ok = 1 ] || { journalctl -u mayhem-pi -n 20 --no-pager; die "the service did not start; its last words are above"; }
if lsusb | grep -qiE '0bda:283[28]'; then echo "Radio: found an RTL-SDR."
else
  echo "Radio: NO RTL-SDR on USB. A dongle goes in one of the Pi's USB ports. The HackerGadgets hat needs one USB cable to a USB port:"
  echo "       its internal cable (underneath) or one from its USB-C port, NEVER BOTH. With both in, neither works."
  if [ -n "$(dmesg 2>/dev/null | grep 'unable to enumerate USB device' || true)" ]; then
    echo "       Since it started, this Pi has seen something on USB that it could not talk to: two cables at once, a bad cable, or a loose one."
  fi
  echo "       Once it is plugged in, check with: lsusb   There is no need to run this again."
fi
openssl x509 -in "$DATA/tls/ca-$HOST.crt" -noout -fingerprint -sha256
echo
echo "On each phone or computer, the first time:  http://$HOST.local/   (or http://$(hostname -I | cut -d' ' -f1)/)"
echo "After that:                                 https://$HOST.local/"
if [ -n "$pass" ]; then echo "Away from home, join the Pi's own Wi-Fi:    Mayhem-Pi, password $pass, then https://10.42.0.1/"; fi
}
main "$@"
