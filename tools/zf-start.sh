#!/bin/sh
# Serves zero-footprint Ride (the _/zf bundle) from a local Dyalog and opens it
# in the browser.
#
#   tools/zf-start.sh [--port N] [--public] [--dyalog PATH] [--no-open]
#
# Dyalog serves the RIDEapp directory beside the real path of its binary, so the
# installation is copied once per checkout, without RIDEapp, to
# ~/.cache/tauride-zf/<version>-<key>, and RIDEapp there links to this
# checkout's _/zf, which is rebuilt on every start. The interpreter runs in
# the foreground, with this terminal as its stdin (it needs an open stdin for ⍞
# and multiline input). Stop it with )off, in the browser or here: Ctrl-C only
# interrupts APL. --public listens on every interface instead of 127.0.0.1 only.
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

# One server per checkout: the build replaces _/zf, which a running server
# reads. The lock holds the pid that becomes the interpreter's (exec keeps it).
lock="$root/_/zf-start.pid"
mkdir -p "$root/_"
if ! (set -C; echo $$ > "$lock") 2>/dev/null; then
  pid=$(cat "$lock" 2>/dev/null || true)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    echo "zf-start: this checkout is already serving (pid $pid); )off it or use another checkout" >&2
    exit 1
  fi
  rm -f "$lock"
  (set -C; echo $$ > "$lock") 2>/dev/null \
    || { echo "zf-start: another start from this checkout is running" >&2; exit 1; }
fi
(cd "$root" && npm run -s build:zf >/dev/null)
commit=$(git -C "$root" describe --always --dirty 2>/dev/null || echo unknown)

# One copy per installation and checkout: a running interpreter serves its
# RIDEapp link, so another checkout must not repoint it. The copy is made in a
# temporary directory and renamed into place only when complete.
version=$(basename "$(dirname "$(dirname "$(dirname "$install")")")" 2>/dev/null)
case $version in *.app) ;; *) version=$(basename "$install") ;; esac
key=$(printf '%s\n%s' "$install" "$root" | cksum | cut -d' ' -f1)
cache="${XDG_CACHE_HOME:-$HOME/.cache}/tauride-zf"
copy="$cache/$version-$key"
if [ ! -d "$copy" ]; then
  echo "zf-start: copying $install to $copy (once)"
  mkdir -p "$cache"
  tmp=$(mktemp -d "$cache/.copy.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  rsync -a --exclude RIDEapp "$install/" "$tmp/"
  ln -s "$root/_/zf" "$tmp/RIDEapp"
  # rename(2) fails if another launch has already put a copy in place.
  node -e '
    const fs = require("fs"); const [tmp, copy] = process.argv.slice(1);
    try { fs.renameSync(tmp, copy); } catch (e) {
      if (!["ENOTEMPTY", "EEXIST"].includes(e.code)) throw e;
    }' "$tmp" "$copy"
  rm -rf "$tmp"
  trap - EXIT
fi

url="http://127.0.0.1:$port/"
if [ -n "$open_browser" ]; then
  opener=$(command -v open || command -v xdg-open || true)
  # Opens the page once the interpreter answers.
  [ -n "$opener" ] && (
    i=0
    while [ $i -lt 60 ]; do
      if curl -fs -m 2 "$url" >/dev/null 2>&1; then "$opener" "$url"; exit 0; fi
      sleep 0.5; i=$((i+1))
    done
    echo "zf-start: $url did not answer; not opening the browser" >&2
  ) &
fi
echo "zf-start: serving $root/_/zf ($commit) at $url; )off to stop"
cd "$copy"
ENABLE_CEF=0 RIDE_INIT="HTTP:$host:$port" exec "$copy/$(basename "$launcher")" +s -q
