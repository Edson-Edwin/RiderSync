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
for suite in poll departure operations safety_ledger; do
  createdb "club_$suite"
  export "CLUB_${suite^^}_TEST_JDBC_URL=jdbc:postgresql://127.0.0.1:$PGPORT/club_$suite"
done
"$@"
