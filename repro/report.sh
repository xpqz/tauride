#!/bin/sh
# 5000 starts, 24 at a time; prints each start that does not exit with 0.
d=$(mktemp -d); export d MAXWS=32M
seq 5000 | xargs -P 24 -I{} sh -c '
  echo ")off" | LOG_FILE=$d/{}.dlf dyalog +s -q >/dev/null 2>&1; rc=$?
  rm -f "$d/{}.dlf"; [ $rc = 0 ] || echo "start {}: exit $rc"'
