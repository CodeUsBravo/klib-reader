#!/usr/bin/env bash
# KLib Reader: install the simulator build on a simulated iPhone, open it, and
# keep screenshots and the app's log. Run by .github/workflows/klib-ios.yml.
#   klib-ios-simulator.sh <path to KLib Reader.app> <folder for the results>
set -euo pipefail

app="$1"
out="$2"
id=io.github.codeusbravo.klibreader
mkdir -p "$out"

device=$(xcrun simctl list devices available -j | node -e '
  const { devices } = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const runtimes = Object.keys(devices).filter((r) => r.includes("iOS")).sort().reverse();
  const phone = runtimes.flatMap((r) => devices[r]).find((d) => d.name === "iPhone 17");
  console.log(phone.udid);
')
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b > /dev/null
xcrun simctl install "$device" "$app"

xcrun simctl spawn "$device" log stream --level debug \
  --predicate 'process == "KLib Reader"' > "$out/app.log" 2>&1 &
log=$!
trap 'kill $log 2>/dev/null || true' EXIT

xcrun simctl launch "$device" "$id"
sleep 25
xcrun simctl io "$device" screenshot "$out/1-start.png"

if ! xcrun simctl spawn "$device" launchctl list | grep -q "$id"; then
  echo "::error::KLib Reader closed by itself after it started."
  cp ~/Library/Logs/DiagnosticReports/*KLib* "$out/" 2>/dev/null || true
  exit 1
fi
echo "KLib Reader is running."
