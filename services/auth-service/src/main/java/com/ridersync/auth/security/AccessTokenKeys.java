package com.ridersync.auth.security;

import io.jsonwebtoken.JwsHeader;
import io.jsonwebtoken.JwtParser;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.LocatorAdapter;
import io.jsonwebtoken.security.Keys;

import javax.crypto.SecretKey;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.interfaces.RSAPrivateCrtKey;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.RSAPublicKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

/** Auth alone receives the private signing key. The key ID is the SHA-256 of its public SPKI. */
final class AccessTokenKeys {
    final Key signer;
    final String keyId;
    final JwtParser parser;

    AccessTokenKeys(String legacy, String signingKey, String verificationKeys) {
        SecretKey oldKey = legacy == null || legacy.isBlank() ? null
                : Keys.hmacShaKeyFor(legacy.getBytes(StandardCharsets.UTF_8));
        Map<String, RSAPublicKey> trusted = new HashMap<>();
        try {
            var factory = KeyFactory.getInstance("RSA");
            if (!verificationKeys.isBlank()) {
                for (String encoded : verificationKeys.split(",", -1)) {
                    var publicKey = (RSAPublicKey) factory.generatePublic(new X509EncodedKeySpec(
                            Base64.getDecoder().decode(encoded.trim())));
                    if (publicKey.getModulus().bitLength() < 2048) throw new IllegalArgumentException();
                    trusted.put(id(publicKey), publicKey);
                }
            }
            if (signingKey.isBlank()) {
                if (oldKey == null) throw new IllegalArgumentException();
                signer = oldKey;
                keyId = null;
            } else {
                var privateKey = (RSAPrivateCrtKey) factory.generatePrivate(new PKCS8EncodedKeySpec(
                        Base64.getDecoder().decode(signingKey.trim())));
                var publicKey = (RSAPublicKey) factory.generatePublic(new RSAPublicKeySpec(
                        privateKey.getModulus(), privateKey.getPublicExponent()));
                keyId = id(publicKey);
                if (!trusted.containsKey(keyId)) throw new IllegalArgumentException();
                signer = privateKey;
            }
        } catch (GeneralSecurityException | RuntimeException invalid) {
            throw new IllegalStateException("Configure the Auth signing key and its matching RSA verification keys");
        }
        parser = Jwts.parser().keyLocator(new LocatorAdapter<Key>() {
            @Override protected Key locate(JwsHeader header) {
                if ("RS256".equals(header.getAlgorithm())) {
                    var found = trusted.get(header.getKeyId());
                    if (found != null) return found;
                } else if (oldKey != null && header.getKeyId() == null
                        && java.util.Set.of("HS256", "HS384", "HS512").contains(header.getAlgorithm())) {
                    return oldKey;
                }
                throw new io.jsonwebtoken.UnsupportedJwtException("Unrecognized session signing key");
            }
        }).build();
    }

    static String value(String configured, String file) {
        if (configured != null && !configured.isBlank()) return configured.trim();
        if (file == null || file.isBlank()) return "";
        try { return Files.readString(Path.of(file), StandardCharsets.US_ASCII).trim(); }
        catch (IOException e) { throw new IllegalStateException("Cannot read session key file"); }
    }

    private static String id(RSAPublicKey key) throws GeneralSecurityException {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(
                MessageDigest.getInstance("SHA-256").digest(key.getEncoded()));
    }
}
