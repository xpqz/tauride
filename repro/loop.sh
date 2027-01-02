#!/bin/bash
# Starts the interpreter over and over, ends each one after 8 seconds, and counts segmentation faults.
#   loop.sh <case> <seconds> <parallel>
case=$1; end=$((SECONDS + $2)); parallel=$3
dir=$(mktemp -d); cd "$dir" || exit 1
mkfifo in; exec 3<>in   # a stdin that stays open and says nothing
one() {
  local port=$1 rc
  export LOG_FILE="$dir/$port.dlf"
  case $case in
    plain)     ;;
    nonet)     export DYALOG_NETCORE=0 ;;
    http|curl) export RIDE_INIT=HTTP:127.0.0.1:$port ;;
    serve)     export RIDE_INIT=SERVE:127.0.0.1:$port ;;
  esac
  if [ "$case" = curl ]; then
    curl -s --retry 40 --retry-delay 1 --retry-connrefused --max-time 7 -o /dev/null "http://127.0.0.1:$port/" &
  fi
  timeout -s KILL 8 dyalog +s -q <&3 >"$port.out" 2>&1; rc=$?
  wait
  echo "$rc" >>codes
  # 137: it was still running when its time was up.
  if [ $rc != 137 ]; then echo "#### EXIT $rc"; tail -c 300 "$port.out"; fi
  rm -f "$port.out" "$port.dlf"
}
worker() { local p=$1; while [ $SECONDS -lt $end ]; do (one "$p"); p=$((p + parallel)); done; }
for i in $(seq "$parallel"); do worker $((20000 + i)) & done
wait
echo "#### TOTAL $case starts=$(wc -l <codes) by exit code: $(sort codes | uniq -c | awk '{printf "%s:%s ", $2, $1}')"
