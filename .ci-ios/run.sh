set -euo pipefail
ffmpeg -loglevel error -f lavfi -i 'color=c=red:s=320x180:d=2:r=30' -f lavfi -i 'color=c=lime:s=320x180:d=2:r=30' -f lavfi -i 'color=c=blue:s=320x180:d=2:r=30' -filter_complex '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]' -map '[v]' -c:v libx264 -pix_fmt yuv420p -movflags +faststart /tmp/ios-impact-colors.mp4
node .ci-ios/server.ts > /tmp/ios-impact-server.log 2>&1 &
server_pid=$!
(cd mobile && EXPO_OFFLINE=1 exec npx --no-install expo start --localhost --go --no-dev --minify --port 8081) > /tmp/ios-impact-metro.log 2>&1 &
metro_pid=$!
trap 'kill "$metro_pid" "$server_pid" 2>/dev/null || true' EXIT
for attempt in $(seq 1 60); do
  kill -0 "$metro_pid" || { tail -10 /tmp/ios-impact-metro.log; exit 1; }
  kill -0 "$server_pid" || { cat /tmp/ios-impact-server.log; exit 1; }
  status=$(curl -fsS http://127.0.0.1:8081/status 2>/dev/null || true)
  if [[ "$status" == "packager-status:running" ]]; then break; fi
  sleep 1
done
test "$status" = 'packager-status:running'
curl --cacert /tmp/ios-impact-ca/rootCA.pem -sS https://127.0.0.1:3030/ -o /dev/null -w '%{http_code}' | grep -Eq '200|403'
# Warm the exact platform bundle and reject launcher responses that cannot reach Metro.
curl -fsS -H 'expo-platform: ios' -H 'accept: application/expo+json' http://127.0.0.1:8081/ > /tmp/ios-impact-manifest
bundle_url=$(node -e 'const j=JSON.parse(require("fs").readFileSync("/tmp/ios-impact-manifest")); console.log(j.launchAsset.url)')
curl -fsS --max-time 180 "$bundle_url" -o /tmp/ios-impact.bundle
test -s /tmp/ios-impact.bundle
swiftc -O .ci-ios/read.swift -o /tmp/ios-impact-read
xcrun simctl openurl "$SIM_ID" exp://127.0.0.1:8081
if ! /tmp/ios-impact-py/bin/python .ci-ios/vision-ui.py; then
  echo 'Retry UI via accessibility after native screenshots'
  /tmp/ios-impact-py/bin/python .ci-ios/ui.py || { tail -24 /tmp/ios-impact-metro.log; cat /tmp/ios-impact-server.log; exit 1; }
fi
