#!/usr/bin/env bash
# Read-only capacity measurement for the isolated topology on one host.
#   bash scripts/ops-measure.sh [--label idle|s1|after] [--out file.json]
# Sums resident memory (RSS, MiB) per role across each role's process tree (pnpm/tsx wrappers included), reads
# MemAvailable and swap, and samples swap-in/out for 30 s. Writes nothing but the optional --out JSON.
set -euo pipefail
label="snapshot"; out=""
while [ $# -gt 0 ]; do
  case "$1" in
    --label) label="$2"; shift 2 ;;
    --out) out="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 1 ;;
  esac
done

role_rss() { # $1 = command-line pattern; prints total RSS in MiB of matching processes and their descendants
  local pids all kids
  pids=$(pgrep -f -- "$1" || true)
  all="$pids"
  while [ -n "$pids" ]; do
    kids=""
    for p in $pids; do kids="$kids $(pgrep -P "$p" || true)"; done
    pids=$(echo "$kids" | xargs -n1 2>/dev/null | sort -u | xargs 2>/dev/null || true)
    all="$all $pids"
  done
  all=$(echo "$all" | xargs -n1 2>/dev/null | sort -u | xargs 2>/dev/null || true)
  if [ -z "$all" ]; then echo "0 0"; return; fi
  # current RSS and peak RSS since each process started (VmHWM: captures startup and payment peaks), MiB
  local cur peak=0 h
  cur=$(ps -o rss= -p "$(echo "$all" | tr ' ' ',')" | awk '{s+=$1} END {printf "%d", s/1024}')
  for p in $all; do h=$(awk '/^VmHWM:/ {print $2}' "/proc/$p/status" 2>/dev/null || echo 0); peak=$((peak + ${h:-0})); done
  echo "$cur $((peak / 1024))"
}

declare -A pat=(
  [hangang]="institution-serve.*HANGANG-KR"
  [harbour]="institution-serve.*HARBOUR-HK"
  [payerSigner]="signer-serve"
  [vendorSigner]="vendor-serve"
  [coordinator]="coordinator-serve"
)
declare -A rss hwm
running=0; total=0; peakTotal=0
for r in hangang harbour payerSigner vendorSigner coordinator; do
  read -r rss[$r] hwm[$r] < <(role_rss "${pat[$r]}")
  [ "${rss[$r]}" -gt 0 ] && running=$((running + 1))
  total=$((total + rss[$r])); peakTotal=$((peakTotal + hwm[$r]))
done

mem() { awk -v k="$1" '$1==k":" {printf "%d", $2/1024}' /proc/meminfo; }
memTotal=$(mem MemTotal); memAvail=$(mem MemAvailable); swapTotal=$(mem SwapTotal); swapFree=$(mem SwapFree)
swapUsed=$((swapTotal - swapFree))
echo "sampling swap activity for 30 s..." >&2
read -r si so < <(vmstat 5 7 | tail -6 | awk '{si+=$7; so+=$8} END {printf "%d %d\n", si/6, so/6}')

verdict="PASS"; reasons=()
[ "$running" -lt 5 ] && { verdict="FAIL"; reasons+=("only $running of 5 roles running"); }
[ "$memAvail" -lt 100 ] && { verdict="FAIL"; reasons+=("MemAvailable ${memAvail} MiB < 100"); }
[ "$si" -gt 50 ] && { verdict="FAIL"; reasons+=("sustained swap-in ${si} KiB/s > 50 (thrashing)"); }
[ "$verdict" = "PASS" ] && [ "$memAvail" -lt 200 ] && { verdict="WARN"; reasons+=("MemAvailable ${memAvail} MiB < 200"); }

json=$(printf '{"label":"%s","at":"%s","host":"%s","rolesRunning":%d,"rssMiB":{"hangang":%d,"harbour":%d,"payerSigner":%d,"vendorSigner":%d,"coordinator":%d,"total":%d},"peakRssMiB":{"hangang":%d,"harbour":%d,"payerSigner":%d,"vendorSigner":%d,"coordinator":%d,"total":%d},"memTotalMiB":%d,"memAvailableMiB":%d,"swapTotalMiB":%d,"swapUsedMiB":%d,"swapInKiBps":%d,"swapOutKiBps":%d,"verdict":"%s","reasons":"%s"}' \
  "$label" "$(date -u +%FT%TZ)" "$(uname -m)" "$running" "${rss[hangang]}" "${rss[harbour]}" "${rss[payerSigner]}" \
  "${rss[vendorSigner]}" "${rss[coordinator]}" "$total" "${hwm[hangang]}" "${hwm[harbour]}" "${hwm[payerSigner]}" \
  "${hwm[vendorSigner]}" "${hwm[coordinator]}" "$peakTotal" "$memTotal" "$memAvail" "$swapTotal" "$swapUsed" "$si" "$so" \
  "$verdict" "$(IFS=';'; echo "${reasons[*]:-}")")
echo "$json"
[ -n "$out" ] && echo "$json" > "$out"
echo "RESULT: $verdict" >&2
[ "$verdict" = "FAIL" ] && exit 1 || exit 0
