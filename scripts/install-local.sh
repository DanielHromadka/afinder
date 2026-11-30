#!/usr/bin/env bash
# Builds aFinder for this Mac and installs it into /Applications, replacing the installed copy.
#
#   npm run install:local                 build, install, start
#   npm run install:local -- --no-open    do not start it afterwards
#   npm run install:local -- --unsigned   ad-hoc signature (no Developer ID certificate needed)
#   npm run install:local -- --skip-build package the current out/ without rebuilding it
#
# Only this machine's architecture is packaged, as a plain .app (no dmg or zip), and nothing is notarized or
# published: the Apple credentials are cleared for the run, so a local build never talks to Apple or GitHub.
set -euo pipefail
cd "$(dirname "$0")/.."

open_after=1
unsigned=0
build=1
for arg in "$@"; do
  case "$arg" in
    --no-open) open_after=0 ;;
    --unsigned) unsigned=1 ;;
    --skip-build) build=0 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

[[ "$(uname)" == "Darwin" ]] || { echo "This script installs the macOS app; it runs on a Mac only." >&2; exit 1; }

case "$(uname -m)" in
  arm64) arch=arm64; out=dist/mac-arm64 ;;
  x86_64) arch=x64; out=dist/mac ;;
  *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

app_name="aFinder.app"
target="/Applications/$app_name"
step() { printf '\n\033[1;34m▸ %s\033[0m\n' "$1"; }

if [[ $build -eq 1 ]]; then
  step "Building (typecheck is not part of this; run npm run typecheck when in doubt)"
  npm run build

  step "Input helper for remote control ($arch)"
  # Needs Rust; an already built helper from an earlier run is good enough when Rust is missing.
  if ! npm run build:input -- --host; then
    if [[ -f "native/afinder-input/dist/darwin-$arch/afinder-input" ]]; then
      echo "Rust build failed; using the helper built earlier."
    else
      echo "The input helper cannot be built (install Rust: brew install rustup)." >&2
      exit 1
    fi
  fi
fi

step "Packaging $app_name ($arch)"
rm -rf "$out/$app_name"
# No notarization and no publishing, whatever the shell has exported.
env_args=(-u APPLE_ID -u APPLE_APP_SPECIFIC_PASSWORD -u APPLE_TEAM_ID -u APPLE_API_KEY -u APPLE_API_KEY_ID -u APPLE_API_ISSUER -u APPLE_KEYCHAIN -u APPLE_KEYCHAIN_PROFILE -u GH_TOKEN -u GITHUB_TOKEN)
if [[ $unsigned -eq 1 ]]; then
  env_args+=(CSC_IDENTITY_AUTO_DISCOVERY=false)
fi
env "${env_args[@]}" npx electron-builder --mac dir "--$arch" --publish never -c.mac.notarize=false

[[ -d "$out/$app_name" ]] || { echo "Packaging produced no $out/$app_name" >&2; exit 1; }

step "Installing into $target"
# A running copy would keep the old files open: ask it to quit, then make sure it is gone.
if pgrep -x aFinder >/dev/null; then
  osascript -e 'tell application "aFinder" to quit' >/dev/null 2>&1 || true
  for _ in {1..20}; do pgrep -x aFinder >/dev/null || break; sleep 0.5; done
  pkill -x aFinder 2>/dev/null || true
  sleep 0.5
fi
if [[ -e "$target" ]]; then
  rm -rf "$target" 2>/dev/null || sudo rm -rf "$target"
fi
ditto "$out/$app_name" "$target" 2>/dev/null || sudo ditto "$out/$app_name" "$target"
xattr -dr com.apple.quarantine "$target" 2>/dev/null || true

version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$target/Contents/Info.plist")
signature=$(codesign -dvv "$target" 2>&1 | sed -n 's/^Authority=//p' | head -1)
echo "Installed aFinder $version ($arch) – signed by: ${signature:-ad-hoc}"
if [[ -e "/Applications/aFinder 2.app" ]]; then
  echo "Note: /Applications/aFinder 2.app is an older copy next to it; delete it if you do not need it."
fi

if [[ $open_after -eq 1 ]]; then
  open "$target"
fi
