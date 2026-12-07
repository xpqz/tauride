#!/bin/sh
# Serves zero-footprint Ride (the _/zf bundle) from a local Dyalog and opens it
# in the browser.
#
#   tools/zf-start.sh [--port N] [--public] [--dyalog PATH] [--no-open]
#
# Dyalog serves the RIDEapp directory beside the real path of its binary, so the
# installation is copied once, without RIDEapp, to ~/.cache/tauride-zf/<version>
# and RIDEapp there links to this checkout's _/zf. The bundle is built first if
# it is missing. The interpreter runs in the foreground, with this terminal as
# its stdin (it needs an open stdin for ⍞ and multiline input); stop it with
# )off in the Session or Ctrl-C here. --public listens on every interface
# instead of 127.0.0.1 only.
set -eu

port=8080
host=127.0.0.1
dyalog=${RIDE_TEST_DYALOG:-}
open_browser=1
while [ $# -gt 0 ]; do
  case $1 in
    --port) port=$2; shift 2 ;;
    --public) host='*'; shift ;;
    --dyalog) dyalog=$2; shift 2 ;;
    --no-open) open_browser=; shift ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "zf-start: unknown argument $1" >&2; exit 2 ;;
  esac
done

root=$(cd "$(dirname "$0")/.." && pwd -P)
# On macOS the Dyalog app's launcher comes before whatever dyalog is first on
# PATH, which may be another build.
[ -n "$dyalog" ] || { [ -x /usr/local/bin/dyalog ] && dyalog=/usr/local/bin/dyalog; } || dyalog=$(command -v dyalog) \
  || { echo "zf-start: no dyalog found; use --dyalog PATH" >&2; exit 1; }
echo "zf-start: using $dyalog"
launcher=$(node -e 'console.log(require("fs").realpathSync(process.argv[1]))' "$dyalog")
install=$(dirname "$launcher")

[ -f "$root/_/zf/index.html" ] || (cd "$root" && npm run build:zf)

version=$(basename "$(dirname "$(dirname "$(dirname "$install")")")" 2>/dev/null)
case $version in *.app) ;; *) version=$(printf %s "$install" | tr '/' '_') ;; esac
copy="${XDG_CACHE_HOME:-$HOME/.cache}/tauride-zf/$version"
if [ ! -x "$copy/$(basename "$launcher")" ]; then
  echo "zf-start: copying $install to $copy (once)"
  mkdir -p "$copy"
  rsync -a --exclude RIDEapp "$install/" "$copy/"
fi
ln -sfn "$root/_/zf" "$copy/RIDEapp"

url="http://127.0.0.1:$port/"
if [ -n "$open_browser" ]; then
  opener=$(command -v open || command -v xdg-open || true)
  # Opens the page once the interpreter answers.
  [ -n "$opener" ] && ( i=0; until curl -fs "$url" >/dev/null 2>&1 || [ $i -ge 60 ]; do sleep 0.5; i=$((i+1)); done; "$opener" "$url" ) &
fi
echo "zf-start: serving $root/_/zf at $url (Ctrl-C or )off to stop)"
cd "$copy"
ENABLE_CEF=0 RIDE_INIT="HTTP:$host:$port" exec "$copy/$(basename "$launcher")" +s -q
