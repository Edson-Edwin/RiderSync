#!/usr/bin/env bash
# Produce local test binaries without rebuilding or retagging any runtime image.
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/../.." && pwd)
out=$(mktemp -d "${TMPDIR:-/tmp}/rs-migration.XXXXXXXX")
printf 'Build directory %s\n' "$out" >&2
cd "$root"
git rev-parse HEAD > "$out/revision"
mkdir -p "$out"/{base/services,migrate/sql}
for name in auth ride rental; do
    service="$name-service"
    dest="$out/base/services/$service"
    mkdir -p "$dest"
    cp -r "services/$service"/{src,pom.xml} "$dest/"
    (cd "$dest" && mvn -B -ntp -Dmaven.test.skip=true package >&2)
    cp -r "$dest/src/main/resources/db/migration" "$out/migrate/sql/$name"
done
unzip -q "$out/base/services/auth-service/target/auth-service-1.0.0.jar" 'BOOT-INF/lib/*' -d "$out/migrate"
javac -cp "$out/migrate/BOOT-INF/lib/*" -d "$out/migrate" deploy/go-migration/SchemaMigration.java
# Bind mounts must be readable by the unprivileged container users.
chmod -R a+rX "$out/migrate"
for name in auth ride rental gps websocket routing chat media; do
    dir="services/$name-service"
    flags=()
    case "$name" in
        auth|ride|rental) dir+=/go; flags=(-trimpath -ldflags='-s -w' -tags=nomsgpack,timetzdata);;
        *) flags=(-tags=nomsgpack);;
    esac
    (cd "$dir" && GOWORK=off CGO_ENABLED=0 go build -mod=readonly "${flags[@]}" -o "$out/$name" .)
    chmod 755 "$out/$name"
done
printf '%s\n' "$out"
