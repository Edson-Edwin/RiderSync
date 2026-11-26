# Session signing keys and rotation

Auth issues and verifies access tokens. In an RSA deployment the signer is a base64-encoded PKCS8 DER private RSA key. Supply it only to Auth as `JWT_SIGNING_PRIVATE_KEY` or via `JWT_SIGNING_PRIVATE_KEY_FILE`. Configure `JWT_VERIFICATION_KEYS` or `JWT_VERIFICATION_KEYS_FILE` on Auth and each Go service that verifies access tokens. The value is a comma-separated list of base64 DER SubjectPublicKeyInfo RSA public keys, each at least 2048 bits. The key ID in each RS256 token is the unpadded base64url SHA-256 of that public DER. Clients continue sending the issued bearer unchanged.

Rides and Rentals consult Auth's current-session endpoint and use the current subject and role. Set their `AUTH_SERVICE_URL` to the internal Auth origin or its HTTPS origin. Chat, Events, GPS, Realtime, Routing and Media need the public keys for local token verification. Revocation, consent and membership are still checked at their respective boundaries. Use separate stable secret values for `MFA_ENCRYPTION_KEY` and `SOS_SIGNING_KEY`. Replacing either can invalidate enrolled authenticators or open acknowledgement links.

## Provision and restore

Compose bootstraps a private volume for Auth and a public volume for verifiers. Each verifier mounts only the public volume, read-only. Back up the private volume with the database using operator-controlled encryption. Restore both volumes with the database. During an upgrade of the old Compose installation, keep the former `JWT_SECRET` and any separately configured MFA/SOS values available to the initial key-provisioning job so it can preserve the actual secret used for each purpose.

For hosted services, provision the key material in an operator-controlled directory outside the checkout, or use compatible key material from your secret manager. Supply only public keys to verification services, including Catalyst GPS. The following creates files under a new directory with restrictive permissions.

```sh
key_store=$(mktemp -d)
sh deploy/identity/init-keys.sh "$key_store/private" "$key_store/public"
```

Copy the contents of `private/signer.pk8` to the Auth-only signing setting. Copy the public file to the verification settings. Keep the separate MFA and SOS values in the Auth secret store. For an existing installation, set these to the **existing effective values** before applying the new blueprint. On a fresh hosted installation the generated MFA and SOS secrets may be used.

## Rotation without signing riders out

1. Generate a second signer and public key outside the deployment. Keep the application's existing MFA, SOS and refresh-token settings.
2. Deploy or restart every verifier, including Auth, with the old and new public keys in its ring. Keep signing with the old key. Verify a protected request on each ingress.
3. Switch only Auth's signer to the new private key. Check an authenticated request using a token issued before the switch and another issued after it. During rollback, a previous compatible signer can be restored while both public keys remain trusted.
4. After the last token issued with the old key has expired, plus the deployment's clock margin, remove the old public key from all verifiers. Restart them and verify that a retired token is denied and a newly issued token still succeeds. Revoke sessions and retire the key immediately for a suspected compromise.

## First rollout from HMAC

Deploy the new verifier code first with the public ring and the explicitly supplied existing `JWT_SECRET` during the compatibility window. Keep Auth on its old signer until every Go verifier recognizes RSA. Auth can accept historical, unexpired HMAC tokens alongside RSA tokens while `JWT_SECRET` remains configured. After the historic access-token lifetime, remove `JWT_SECRET` from Auth and every verifier and restart them. For either hosted or local upgrades using final manifests without a compatibility window, older HMAC access tokens require the client's normal refresh or sign-in flow. Audit provider dashboards and remove stale secrets manually when the platform retains environment variables omitted from a manifest.

## Rehearse on a disposable deployment

Start the Compose stack with the E2E API provider fixture and publish the gateway and fixture mailbox only on loopback. Pass a wrapper that invokes this specific Compose project to the rehearsal. It creates a synthetic account, then starts temporary Auth and Events instances against the fixture database. It checks both HTTP boundaries before and after the old key is removed.

```sh
python3 tests/render/session_rotation.py /path/to/disposable-compose-wrapper
```
