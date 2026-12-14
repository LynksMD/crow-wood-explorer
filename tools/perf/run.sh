#!/bin/bash
# Interleaved A/B benchmark: two builds served on two ports, ABBA order per quality level,
# 45 s cool-down between runs (fanless laptops throttle). Results: ./results/<date>/
#   usage: tools/perf/run.sh http://localhost:5191/ http://localhost:5192/
cd "$(dirname "$0")"
A=${1:?baseline url}; B=${2:?candidate url}; OUT=results/$(date +%Y%m%d-%H%M); mkdir -p $OUT
run() { echo "== $(date +%H:%M:%S) $1 $2 rep$3  busiest processes: $(ps -Ao pcpu -r | sed -n 2,4p | tr '\n' ' ')"; node bench.mjs "$2" "$1-rep$3" "$4" $OUT 1 | grep -E "^(walking|load|spawn|park|skate|street)" | cut -c1-200; sleep 45; }
for q in high medium low; do
  run base $q 1 $A; run opt $q 1 $B; run opt $q 2 $B; run base $q 2 $A
done
python3 summarise.py $OUT
