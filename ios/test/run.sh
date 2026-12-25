#!/bin/bash
# Tests the app in the simulator, first with the web app of this folder's commit (built already: npm run build in web/),
# then with the published one. On a Mac with Xcode; asks for sudo to give this Mac the addresses the two radios have.
# usage: ios/test/run.sh ["iPhone 17 Pro"]
set -euo pipefail
cd "$(dirname "$0")/.."
name=${1:-iPhone 17 Pro}
out=${OUT:-$(mktemp -d)}
tls=$(mktemp -d)
[ -f ../web/build/app.js ] || { echo "build the web app first: npm ci && npm run build in web/"; exit 1; }
command -v brew >/dev/null && PATH="$(brew --prefix openssl@3)/bin:$PATH"

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 30 -keyout "$tls/ca.key" -out "$tls/ca.crt" -subj "/CN=Mayhem tests" \
  -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign 2>/dev/null
printf 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$tls/ext"
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout "$tls/site.key" -subj /CN=localhost 2>/dev/null \
  | openssl x509 -req -CA "$tls/ca.crt" -CAkey "$tls/ca.key" -set_serial 2 -days 30 -extfile "$tls/ext" 2>/dev/null | cat - "$tls/site.key" > "$tls/site.pem"

for a in 10.77.0.1 192.168.77.1; do sudo ifconfig lo0 alias $a 255.255.255.255; done
python3 test/stand_ins.py ../web "$tls" > "$out/stand_ins.log" 2>&1 &
radios=$!
trap 'kill $radios 2>/dev/null; for a in 10.77.0.1 192.168.77.1; do sudo ifconfig lo0 -alias $a || true; done; rm -rf "$tls"; tail -20 "$out/stand_ins.log"' EXIT
until curl -fsS --cacert "$tls/ca.crt" -o /dev/null https://localhost:8444/index.html 2>/dev/null; do kill -0 $radios; sleep 0.5; done

xcrun simctl boot "$name" 2>/dev/null || true
xcrun simctl bootstatus "$name" >/dev/null
xcrun simctl keychain "$name" add-root-cert "$tls/ca.crt"
build=(xcodebuild -quiet -project Mayhem.xcodeproj -scheme Mayhem -destination "platform=iOS Simulator,name=$name" -derivedDataPath "$out/build" -parallel-testing-enabled NO)
"${build[@]}" build-for-testing
TEST_RUNNER_MAYHEM_SITE=https://localhost:8444/ "${build[@]}" -resultBundlePath "$out/commit.xcresult" test-without-building
"${build[@]}" -resultBundlePath "$out/published.xcresult" test-without-building
