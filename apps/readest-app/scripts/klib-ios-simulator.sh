#!/usr/bin/env bash
# KLib Reader: try the simulator build on a simulated iPhone, and keep
# screenshots and the app's log. Run by .github/workflows/klib-ios.yml.
#   klib-ios-simulator.sh <path to KLib Reader.app> <folder for the results>
#
# The steps on screen are the Maestro flows in e2e/klib-ios. A flow that fails
# does not stop the next ones, so one run shows everything that is wrong.
set -euo pipefail

app="$1"
out="$2"
id=io.github.codeusbravo.klibreader
here="$(cd "$(dirname "$0")/.." && pwd)"
flows="$here/e2e/klib-ios"
books="$here/src/__tests__/fixtures/data"
failed=0
mkdir -p "$out"

device=$(xcrun simctl list devices available -j | node -e '
  const { devices } = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const runtimes = Object.keys(devices).filter((r) => r.includes("iOS")).sort().reverse();
  const phone = runtimes.flatMap((r) => devices[r]).find((d) => d.name === "iPhone 17");
  console.log(phone.udid);
')
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b > /dev/null

xcrun simctl spawn "$device" log stream --level debug \
  --predicate 'process == "KLib Reader"' > "$out/app.log" 2>&1 &
log=$!
trap 'kill $log 2>/dev/null || true' EXIT

documents() { echo "$(xcrun simctl get_app_container "$device" "$id" data)/Documents"; }

running() {
  # Read whole before the search: a pipe that grep closes early counts as failed.
  local programs
  programs=$(xcrun simctl spawn "$device" launchctl list)
  if [[ "$programs" == *"$id"* ]]; then return; fi
  echo "::error::KLib Reader closed by itself $1."
  cp ~/Library/Logs/DiagnosticReports/*KLib* "$out/" 2>/dev/null || true
  exit 1
}

try() {
  echo "::group::$1"
  if ! maestro --device "$device" test --test-output-dir "$out/$1" "$flows/$1.yaml"; then
    echo "::error::The iPhone check \"$1\" failed."
    xcrun simctl io "$device" screenshot "$out/$1-failed.png"
    failed=1
  fi
  echo "::endgroup::"
  running "during $1"
}

xcrun simctl install "$device" "$app"
# What a PC would copy into the KLib Reader folder: a book, and a book in a folder.
before=$(documents)
mkdir -p "$before/Tests"
cp "$books/sample-alice.epub" "$before/"
cp "$books/repro-6155-footnote-images.epub" "$before/Tests/"

xcrun simctl launch "$device" "$id"
sleep 20
xcrun simctl io "$device" screenshot "$out/0-start.png"
running "after it started"

try 1-folder
try 2-read-aloud

# Installing the app over itself gives its folder another address.
xcrun simctl terminate "$device" "$id"
xcrun simctl install "$device" "$app"
after=$(documents)
echo "The folder was $before"
echo "The folder is  $after"
ls -R "$after" | head -20
xcrun simctl launch "$device" "$id"
try 3-after-reinstall
try 4-google-drive
try 5-offline-voice

exit "$failed"
