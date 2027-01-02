#!/bin/bash
# Starts the interpreter over and over, lets each one quit by itself, and counts the exit codes.
# 139 is a segmentation fault.
#   loop.sh <case> <seconds> <parallel>
case=$1; end=$((SECONDS + $2)); parallel=$3
here=$(cd "$(dirname "$0")" && pwd)
dir=$(mktemp -d); cd "$dir" || exit 1
run=(dyalog +s -q); input=$here/off.apl
case $case in
  off) ;;
  nostartup) ;;
  nonet|nostartup-nonet) export DYALOG_NETCORE=0 ;;
  smallws) export MAXWS=32M ;;
  smallws-nonet) export MAXWS=32M DYALOG_NETCORE=0 ;;
  noaslr) run=(setarch -R dyalog +s -q) ;;
  fix) input=$here/fix.apl ;;
esac
worker() {
  local rc
  while [ $SECONDS -lt "$end" ]; do
    LOG_FILE="$dir/$1.dlf" timeout -s KILL 120 "${run[@]}" <"$input" >"$1.out" 2>&1; rc=$?
    echo $rc >>codes
    [ $rc = 0 ] || { echo "#### EXIT $rc"; tail -c 200 "$1.out"; }
  done
}
for i in $(seq "$parallel"); do worker "$i" & done
wait
[ "$case" = fix ] && grep -ao 'FIXED.*' 1.out | head -1
echo "#### TOTAL $case starts=$(wc -l <codes) by exit code: $(sort codes | uniq -c | awk '{printf "%s:%s ", $2, $1}')"
