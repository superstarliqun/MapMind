#!/bin/sh
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-"$root/dist/windows-webview2"}
: "${WEBVIEW2_BOOTSTRAPPER:?Set WEBVIEW2_BOOTSTRAPPER to MicrosoftEdgeWebview2Setup.exe from Microsoft}"
: "${APP_VERSION:=1.0.4}"
: "${MAKENSIS:=makensis}"
: "${RSRC:=rsrc}"

mkdir -p "$out"
out=$(cd "$out" && pwd)
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT HUP INT TERM

(cd "$root" && npm run build)
mkdir -p "$build/web"
# Build from the same web frontend as the other editions, without development files.
cp -R "$root/dist/." "$build/web/"
cp "$root/windows/go.mod" "$root/windows/go.sum" "$root/windows/library.go" \
   "$root/windows/server.go" "$root/windows/main_windows.go" "$build/"
icon="$root/assets/icons/zhixu-icon.ico"
"$RSRC" -arch amd64 -ico "$icon" -manifest "$root/windows/MapMind.manifest" -o "$build/mapmind_windows_amd64.syso"
(
  cd "$build"
  GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -mod=readonly -trimpath -buildvcs=false \
    -ldflags="-s -w -H=windowsgui" -o "$out/MapMind.exe" .
  {
    for item in 'github.com/jchv/go-webview2:LICENSE' \
                'github.com/jchv/go-webview2:webviewloader/sdk/LICENSE.txt' \
                'github.com/jchv/go-winloader:LICENSE.md' 'golang.org/x/sys:LICENSE'; do
      module=${item%:*}
      license=${item#*:}
      directory=$(go list -mod=readonly -m -f '{{.Dir}}' "$module")
      printf '\n=== %s (%s) ===\n' "$module" "$license"
      cat "$directory/$license"
    done
    printf '\n=== Go runtime ===\n'
    cat "$(go env GOROOT)/LICENSE"
  } > "$out/MapMind-LICENSES.txt"
)
# macOS MakeNSIS needs a locale supported by Darwin for Unicode paths and strings.
if [ "$(uname -s)" = Darwin ]; then
  export LC_ALL=en_US.UTF-8
fi
"$MAKENSIS" -INPUTCHARSET UTF8 "-DAPP_EXE=$out/MapMind.exe" "-DOUTPUT_EXE=$out/MapMind-$APP_VERSION-x64-Setup.exe" \
  "-DBOOTSTRAPPER_EXE=$WEBVIEW2_BOOTSTRAPPER" "-DNOTICES_FILE=$out/MapMind-LICENSES.txt" "-DICON_FILE=$icon" "-DAPP_VERSION=$APP_VERSION" - < "$root/windows/installer.nsi"
