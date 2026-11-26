#!/bin/sh
# Provision a new installation once. Never print key material or replace a live signer.
set -eu
umask 077
private=${1:?private directory required}
public=${2:?public directory required}
mkdir -p "$private" "$public"
if [ -s "$private/signer.pk8" ] && [ -s "$public/JWT_VERIFICATION_KEYS" ]; then
    test -s "$private/MFA_ENCRYPTION_KEY" && test -s "$private/SOS_SIGNING_KEY" || {
        echo 'Existing identity store incomplete: restore its application keys' >&2; exit 1; }
    exit 0
fi
for file in "$private/signer.pk8" "$public/JWT_VERIFICATION_KEYS" "$private/MFA_ENCRYPTION_KEY" "$private/SOS_SIGNING_KEY"; do
    if [ -e "$file" ]; then echo 'Existing identity store incomplete: restore it before startup' >&2; exit 1; fi
done
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$stage/key.pem" 2>/dev/null
openssl pkcs8 -topk8 -nocrypt -in "$stage/key.pem" -outform DER -out "$stage/private.der"
openssl pkey -in "$stage/key.pem" -pubout -outform DER -out "$stage/public.der"
openssl base64 -A -in "$stage/private.der" -out "$stage/signer.pk8"
openssl base64 -A -in "$stage/public.der" -out "$stage/JWT_VERIFICATION_KEYS"
if [ -n "${IMPORT_MFA_KEY:-}" ]; then printf %s "$IMPORT_MFA_KEY" > "$stage/MFA_ENCRYPTION_KEY"; else openssl rand -hex 32 > "$stage/MFA_ENCRYPTION_KEY"; fi
if [ -n "${IMPORT_SOS_KEY:-}" ]; then printf %s "$IMPORT_SOS_KEY" > "$stage/SOS_SIGNING_KEY"; else openssl rand -hex 32 > "$stage/SOS_SIGNING_KEY"; fi
cp "$stage/signer.pk8" "$stage/MFA_ENCRYPTION_KEY" "$stage/SOS_SIGNING_KEY" "$private/"
cp "$stage/JWT_VERIFICATION_KEYS" "$public/"
chmod 755 "$public"
chmod 644 "$public/JWT_VERIFICATION_KEYS"
