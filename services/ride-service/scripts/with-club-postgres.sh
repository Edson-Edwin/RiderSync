#!/usr/bin/env bash
# Run the existing Maven build once, with a separate empty database for each club suite.
set -euo pipefail
if ! command -v initdb >/dev/null && command -v pg_config >/dev/null; then
  PATH="$(pg_config --bindir):$PATH"
fi
fixture=$(mktemp -d "${TMPDIR:-/tmp}/ridersync-club-pg.XXXXXXXX")
cleanup() {
  if [[ -f "$fixture/data/postmaster.pid" ]]; then
    pg_ctl -D "$fixture/data" -m fast -w stop >/dev/null
  fi
  rm -rf -- "$fixture"
}
trap cleanup EXIT
export PGUSER=club_test PGHOST=127.0.0.1
PGPASSWORD=$(openssl rand -hex 24)
export PGPASSWORD
(umask 077; printf '%s\n' "$PGPASSWORD" > "$fixture/password")
initdb -D "$fixture/data" -U "$PGUSER" --pwfile="$fixture/password" --auth=scram-sha-256 --no-locale -E UTF8 >/dev/null
PGPORT=$(python3 -c "import socket; s=socket.socket(); s.bind(('127.0.0.1',0)); print(s.getsockname()[1]); s.close()")
export PGPORT
pg_ctl -D "$fixture/data" -l "$fixture/server.log" -o "-h 127.0.0.1 -k '$fixture' -p $PGPORT" -w start >/dev/null
# Each enabled JDBC fixture gets its own disposable database. Run from the module being tested.
case "$(basename "$PWD")" in
  auth-service) suites=(GARAGE_TEST SUPPORT_CASE_TEST RIDERSYNC_NOTICE_TEST) ;;
  rental-service) suites=(TRIP_SEARCH_TEST HANDOVER_TEST FLEET_TEST RIDERSYNC_FLEET_TEST) ;;
  ride-service) suites=(CLUB_POLL_TEST CLUB_DEPARTURE_TEST CLUB_OPERATIONS_TEST CLUB_SAFETY_LEDGER_TEST
                        RIDE_RECAP_TEST RIDE_LOCATION_TEST RIDE_ACCOUNT_FENCE_TEST RIDE_INVITATION_TEST RIDE_BIKE_TEST RIDE_VOICE_TEST RIDE_PAGINATION) ;;
  *) echo "Run the PostgreSQL test wrapper from a Java service directory." >&2; exit 2 ;;
esac
for suite in "${suites[@]}"; do
  database="fixture_${suite,,}"
  createdb "$database"
  export "${suite}_JDBC_URL=jdbc:postgresql://127.0.0.1:$PGPORT/$database"
  if [[ "$suite" == RIDERSYNC_NOTICE_TEST ]]; then
    while IFS= read -r migration; do
      PGOPTIONS='-c search_path=auth_schema,public' psql -Xq -1 -v ON_ERROR_STOP=1 -d "$database" -f "$migration" >/dev/null
    done < <(find src/main/resources/db/migration -maxdepth 1 -name 'V*.sql' | sort -V)
  fi
done
"$@"
