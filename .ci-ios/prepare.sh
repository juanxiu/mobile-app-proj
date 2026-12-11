set -euo pipefail
mkdir -p /tmp/ios-impact-evidence /tmp/ios-impact-ca /tmp/ios-impact-go/ExpoGo.app
# Use Xcode 26 and its matching installed iOS simulator.
xcode_path=$(ls -d /Applications/Xcode_26*.app | sort -V | tail -1)
sudo xcode-select -s "$xcode_path/Contents/Developer"
xcodebuild -version
xcrun simctl list -j devices available > /tmp/ios-impact-devices
sim_id=$(python3 - <<'PY'
import json
sets=json.load(open('/tmp/ios-impact-devices'))['devices']
for runtime in sorted((r for r in sets if '.iOS-26-' in r), key=lambda r:tuple(int(v) for v in r.split('iOS-')[1].split('-')), reverse=True):
    phones=[d for d in sets[runtime] if d['name'].startswith('iPhone')]
    if phones:
        phone=next((d for d in phones if d['name']=='iPhone 17'),phones[0])
        open('/tmp/ios-impact-evidence/simulator.txt','w').write(runtime+' '+phone['name']+'\n')
        print(phone['udid'])
        break
else: raise SystemExit('Missing iOS 26 simulator')
PY
)
echo "SIM_ID=$sim_id" >> "$GITHUB_ENV"
open -a "$xcode_path/Contents/Developer/Applications/Simulator.app" --args -CurrentDeviceUDID "$sim_id"
(xcrun simctl boot "$sim_id" || true; xcrun simctl bootstatus "$sim_id" -b) &
boot_pid=$!
(command -v axe || brew install cameroncooke/axe/axe
 command -v ffmpeg || brew install ffmpeg
 command -v mkcert || brew install mkcert) > /tmp/ios-impact-brew.log 2>&1 &
brew_pid=$!
npm ci --no-audit --no-fund > /tmp/ios-impact-root.log 2>&1 &
root_pid=$!
npm --prefix mobile ci --no-audit --no-fund > /tmp/ios-impact-deps.log 2>&1 &
deps_pid=$!
if ! test -s /tmp/ios-impact-go.tgz; then curl --silent --show-error --fail --location --retry 3 'https://github.com/expo/expo-go-releases/releases/download/Expo-Go-58.0.7/Expo-Go-58.0.7.tar.gz' -o /tmp/ios-impact-go.tgz; fi
tar xzf /tmp/ios-impact-go.tgz -C /tmp/ios-impact-go/ExpoGo.app
wait "$boot_pid"
wait "$brew_pid" || { tail -15 /tmp/ios-impact-brew.log; exit 1; }
wait "$root_pid" || { tail -15 /tmp/ios-impact-root.log; exit 1; }
wait "$deps_pid" || { tail -15 /tmp/ios-impact-deps.log; exit 1; }
which axe mkcert ffmpeg
app=/tmp/ios-impact-go/ExpoGo.app
if ! test -f "$app/Info.plist"; then
  app=$(find /tmp/ios-impact-go/ExpoGo.app -mindepth 1 -name '*.app' -type d | head -1)
fi
if [[ -z "$app" || ! -f "$app/Info.plist" ]]; then
  tar tzf /tmp/ios-impact-go.tgz | sed -n '1,12p'
  exit 1
fi
/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Info.plist"
xcrun simctl install "$sim_id" "$app"
env CAROOT=/tmp/ios-impact-ca mkcert -cert-file /tmp/ios-impact-ca/server.pem -key-file /tmp/ios-impact-ca/server-key.pem 127.0.0.1 localhost
xcrun simctl keychain "$sim_id" add-root-cert /tmp/ios-impact-ca/rootCA.pem
python3 -m venv /tmp/ios-impact-py
/tmp/ios-impact-py/bin/pip -q install pillow
