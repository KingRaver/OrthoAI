#!/usr/bin/env bash
# R02-L6: runs `npm run benchmark:clinical:decision-support` against a built app (`npm run build` first).
# It makes a throwaway account, starts the app, signs in and runs the benchmark. It writes to .data,
# so it refuses to run where a database already exists: use it only on a fresh checkout, as CI does.
set -euo pipefail

if [ -e .data/orthoai.db ]; then
  echo "Refusing to run: .data/orthoai.db already exists. This script is for a fresh checkout." >&2
  exit 1
fi

export ORTHOAI_REQUIRE_ENCRYPTED_DATA=false
port="${BENCHMARK_PORT:-3123}"
base="http://127.0.0.1:$port"
password="$(openssl rand -hex 24)"
log="$(mktemp)"

printf '%s\n' "$password" | npm run auth:users -- create ci-benchmark --role clinician

node_modules/.bin/next start -H 127.0.0.1 -p "$port" >"$log" 2>&1 &
server=$!
trap 'status=$?; kill "$server" 2>/dev/null || true; [ "$status" -eq 0 ] || cat "$log"; rm -f "$log"' EXIT

for _ in $(seq 1 60); do
  curl -s -o /dev/null "$base/login" && break
  sleep 1
done

cookie="$(curl -fsS -D - -o /dev/null -H 'Content-Type: application/json' \
  -d "{\"name\":\"ci-benchmark\",\"password\":\"$password\"}" "$base/api/auth/login" \
  | sed -nE 's/^[Ss]et-[Cc]ookie: *([^;]+).*/\1/p')"

BENCHMARK_COOKIE="$cookie" BENCHMARK_BASE_URL="$base" npm run benchmark:clinical:decision-support
