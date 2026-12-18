#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

bundle="TestRun App.app"
destination="$HOME/Applications/$bundle"
echo "Installing TestRun App into $HOME/Applications."
echo "This is an unsigned internal build. The installer signs this copy locally."
if [[ ! -d "$bundle" ]]; then
    echo "Keep this installer beside $bundle in the extracted download."
    read -r -p "Press Return to close..."
    exit 1
fi

machine_arch="$(uname -m)"
runtime_arch="$(/usr/bin/file "$bundle/Contents/Resources/Base/runtime/bin/python3.12")"
if [[ "$machine_arch" == "x86_64" && "$runtime_arch" != *"x86_64"* ]] || \
   [[ "$machine_arch" == "arm64" && "$runtime_arch" != *"arm64"* ]]; then
    echo "This package is for a different Mac processor. Download arm64 for Apple Silicon or x64 for Intel."
    read -r -p "Press Return to close..."
    exit 1
fi

mkdir -p "$HOME/Applications"
if [[ -e "$destination" ]]; then
    /bin/mv "$destination" "$HOME/Applications/TestRun App previous $(date +%Y%m%d-%H%M%S).app"
fi
/usr/bin/ditto "$bundle" "$destination"
/usr/bin/codesign --force --deep --sign - --entitlements MAC-ENTITLEMENTS.plist "$destination"
# Trust only the app copy that this installer has just installed and signed.
/usr/bin/xattr -dr com.apple.quarantine "$destination" 2>/dev/null || true

runtime="$destination/Contents/Resources/Base/runtime/bin/python3"
"$runtime" -B -s -c 'import requests, pytz, yaml, bs4, openpyxl; print("Bundled report runtime verified.")'
/usr/bin/open "$destination"
echo "Installation complete. Open TestRun App from Applications next time."
