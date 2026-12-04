#!/bin/sh
# Runs a command in the current X display with openbox managing its windows,
# and sets RIDE_TEST_WM so the UI tests check focus and window-manager
# placement. The command starts once openbox has claimed the display.
set -e
openbox &
wm=$!
trap 'kill $wm 2>/dev/null' EXIT
i=0
until xprop -root _NET_SUPPORTING_WM_CHECK 2>/dev/null | grep -q 'window id'; do
  i=$((i + 1))
  if [ "$i" -gt 100 ] || ! kill -0 "$wm" 2>/dev/null; then
    echo "with-wm.sh: openbox did not start" >&2
    exit 1
  fi
  sleep 0.1
done
RIDE_TEST_WM=1 "$@"
