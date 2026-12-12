#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Runs the database test suite against a throwaway PostgreSQL cluster.
#
#   ./supabase/tests/run.sh
#
# Needs only a local PostgreSQL install (initdb / pg_ctl / psql on PATH, or
# set PGBIN). Nothing is written outside $TMPDIR, and no Supabase project is
# touched -- 00_supabase_shim.sql stands in for auth.users, auth.uid() and
# storage so schema.sql can load unchanged.
# ---------------------------------------------------------------------------
set -euo pipefail

PGBIN="${PGBIN:-}"
if [ -n "$PGBIN" ]; then export PATH="$PGBIN:$PATH"; fi

PORT="${PGTESTPORT:-55432}"
WORK="$(mktemp -d)"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCHEMA="$HERE/../schema.sql"

cleanup() {
  pg_ctl -D "$WORK/data" stop -m immediate >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

echo "==> initialising a temporary cluster"
initdb -D "$WORK/data" -U postgres --auth=trust -E UTF8 >/dev/null

echo "==> starting on port $PORT"
pg_ctl -D "$WORK/data" -l "$WORK/pg.log" -o "-p $PORT -c listen_addresses=localhost" -w start >/dev/null

run() { psql -h localhost -p "$PORT" -U postgres -q -v ON_ERROR_STOP=1 -f "$1" 2>&1 | grep -iv '^NOTICE:.*skipping' || true; }

echo "==> loading the Supabase shim"
run "$HERE/00_supabase_shim.sql" >/dev/null

echo "==> loading schema.sql"
run "$SCHEMA" >/dev/null
echo "==> loading schema.sql again (it must be idempotent)"
run "$SCHEMA" >/dev/null

PASS=0
FAIL=0
for f in "$HERE"/0[1-9]_*.sql; do
  echo ""
  echo "==> $(basename "$f")"
  OUT="$(psql -h localhost -p "$PORT" -U postgres -q -f "$f" 2>&1 | sed 's/^psql:[^ ]* //' || true)"
  echo "$OUT" | grep -E 'PASS|FAIL|ERROR' | sed 's/^NOTICE:  //' || true
  PASS=$(( PASS + $(echo "$OUT" | grep -c 'PASS' || true) ))
  FAIL=$(( FAIL + $(echo "$OUT" | grep -cE 'FAIL|ERROR' || true) ))
done

echo ""
echo "============================================"
echo "  passed: $PASS    failed: $FAIL"
echo "============================================"
[ "$FAIL" -eq 0 ]
