#!/usr/bin/env bash
# Runs every tests/sql/*.test.sql. Each file runs in one transaction that is rolled back, so the
# database is left as it was. A failed check raises and stops the file.
#
#   tests/sql/run.sh                      uses the local Supabase database container
#   DB_CONTAINER=name tests/sql/run.sh    uses another container
#   DATABASE_URL=... tests/sql/run.sh     uses psql and that database (must connect as postgres)
set -uo pipefail
cd "$(dirname "$0")"

run_psql() {
  if [[ -n "${DATABASE_URL:-}" ]]; then
    psql "$DATABASE_URL" "$@"
  else
    docker exec -i "${DB_CONTAINER:-supabase_db_athlete-os}" psql -U postgres -d postgres "$@"
  fi
}

passed=0
failed=0
for file in *.test.sql; do
  # The fixtures travel as a psql variable, because the server cannot read files on this machine.
  if output=$({
      echo '\set ON_ERROR_STOP on'
      echo 'begin;'
      printf "\\\\set fixtures '%s'\n" "$(tr -d '\n' < gate-fixtures.json | sed "s/\\\\/\\\\\\\\/g; s/'/''/g")"
      cat helpers.sql "$file"
      echo 'rollback;'
    } | run_psql -X -q -At -v VERBOSITY=terse 2>&1); then
    checks=$(grep -c 'ok - ' <<<"$output")
    if (( checks == 0 )); then
      failed=$((failed + 1)); echo "FAIL $file (ran no checks)"; continue
    fi
    passed=$((passed + 1)); echo "PASS $file ($checks checks)"
    [[ -n "${VERBOSE:-}" ]] && grep 'ok - ' <<<"$output"
  else
    failed=$((failed + 1)); echo "FAIL $file"; echo "$output" | tail -15
  fi
done
echo "sql tests: $passed files passed, $failed failed"
(( failed == 0 ))
