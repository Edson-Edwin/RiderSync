package com.ridersync.auth.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.auth.domain.OutboxEvent;
import com.ridersync.auth.domain.User;
import com.ridersync.auth.repository.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.*;
import java.util.*;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class AccountSecurityService {
  private final JdbcTemplate db;
  private final UserRepository users;
  private final RefreshTokenRepository sessions;
  private final PasswordEncoder passwords;
  private final StringRedisTemplate redis;
  private final OutboxEventRepository outbox;
  private final ObjectMapper json;
  private final byte[] encryptionKey;

  public AccountSecurityService(
      JdbcTemplate db,
      UserRepository users,
      RefreshTokenRepository sessions,
      PasswordEncoder passwords,
      StringRedisTemplate redis,
      OutboxEventRepository outbox,
      ObjectMapper json,
      @Value("${MFA_ENCRYPTION_KEY:${jwt.secret}}") String key) {
    this.db = db;
    this.users = users;
    this.sessions = sessions;
    this.passwords = passwords;
    this.redis = redis;
    this.outbox = outbox;
    this.json = json;
    if (key == null || key.isBlank() || key.getBytes(StandardCharsets.UTF_8).length < 32) {
      throw new IllegalArgumentException("MFA encryption key must be at least 32 bytes.");
    }
    encryptionKey = hashBytes("ridersync-mfa-v1:" + key);
  }

  public void audit(UUID actor, String action, String target, String detail) {
    db.update(
        "INSERT INTO auth_schema.audit_log(id,actor_id,action,target_id,detail) VALUES(?,?,?,?,?)",
        UUID.randomUUID(),
        actor,
        action,
        target,
        detail);
  }

  public void limit(UUID user) {
    String key = "account-security-attempts:" + user + ":" + (Instant.now().getEpochSecond() / 60);
    Long count = redis.opsForValue().increment(key);
    redis.expire(key, Duration.ofMinutes(2));
    if (count == null || count > 10)
      throw new ResponseStatusException(
          HttpStatus.TOO_MANY_REQUESTS, "Too many security attempts. Try again in a minute.");
  }

  public User confirmPassword(UUID id, String password) {
    limit(id);
    User user =
        users
            .findForUpdate(id)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
    if (!Boolean.TRUE.equals(user.getIsActive())
        || password == null
        || !passwords.matches(password, user.getHashedPassword()))
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Current password is incorrect");
    return user;
  }

  public Map<String, Object> status(UUID id) {
    boolean enabled =
        Boolean.TRUE.equals(
            db.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM auth_schema.account_mfa WHERE user_id=? AND enabled)",
                Boolean.class,
                id));
    return Map.of("enabled", enabled);
  }

  @Transactional
  public Map<String, String> setup(UUID id, String password) {
    User user = confirmPassword(id, password);
    if (Boolean.TRUE.equals(status(id).get("enabled")))
      throw new ResponseStatusException(
          HttpStatus.CONFLICT, "Two-step verification is already enabled");
    byte[] bytes = new byte[20];
    new SecureRandom().nextBytes(bytes);
    String secret = base32(bytes);
    db.update(
        "INSERT INTO auth_schema.account_mfa(user_id,secret) VALUES(?,?) ON CONFLICT(user_id) DO"
            + " UPDATE SET secret=excluded.secret,setup_expires_at=now()+interval '10"
            + " minutes',last_counter=-1",
        id,
        encrypt(secret));
    return Map.of(
        "secret",
        secret,
        "uri",
        "otpauth://totp/RiderSync:"
            + java.net.URLEncoder.encode(user.getEmail(), StandardCharsets.UTF_8)
            + "?secret="
            + secret
            + "&issuer=RiderSync&algorithm=SHA1&digits=6&period=30");
  }

  @Transactional
  public List<String> enable(UUID id, String password, String code) {
    confirmPassword(id, password);
    var rows =
        db.queryForList(
            "SELECT * FROM auth_schema.account_mfa WHERE user_id=? AND NOT enabled AND"
                + " setup_expires_at>now() FOR UPDATE",
            id);
    if (rows.isEmpty())
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Start a new authenticator setup");
    var row = rows.get(0);
    long counter = validCounter(decrypt((String) row.get("secret")), code, -1);
    if (counter < 0)
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Authenticator code is incorrect");
    List<String> codes = new ArrayList<>();
    for (int i = 0; i < 10; i++) codes.add(UUID.randomUUID().toString().replace("-", ""));
    db.update(
        "UPDATE auth_schema.account_mfa SET enabled=true,last_counter=?,recovery_hashes=? WHERE"
            + " user_id=?",
        counter,
        String.join(",", codes.stream().map(AccountSecurityService::hash).toList()),
        id);
    sessions.deleteByUserId(id);
    audit(id, "MFA_ENABLED", id.toString(), "Existing refresh sessions revoked");
    return codes;
  }

  public void verifyLogin(UUID id, String code) {
    var rows =
        db.queryForList(
            "SELECT * FROM auth_schema.account_mfa WHERE user_id=? AND enabled FOR UPDATE", id);
    if (rows.isEmpty()) return;
    limit(id);
    var row = rows.get(0);
    String hashes = (String) row.get("recovery_hashes");
    String candidate = hash(Objects.requireNonNullElse(code, ""));
    var recovery = new ArrayList<>(Arrays.asList(hashes.split(",")));
    if (code != null && code.length() == 32 && recovery.remove(candidate)) {
      db.update(
          "UPDATE auth_schema.account_mfa SET recovery_hashes=? WHERE user_id=?",
          String.join(",", recovery),
          id);
      audit(id, "MFA_RECOVERY_USED", id.toString(), "Recovery code consumed");
      return;
    }
    long counter =
        validCounter(
            decrypt((String) row.get("secret")),
            code,
            ((Number) row.get("last_counter")).longValue());
    if (counter < 0)
      throw new ResponseStatusException(
          HttpStatus.FORBIDDEN, "Enter a fresh authenticator code or an unused recovery code");
    db.update("UPDATE auth_schema.account_mfa SET last_counter=? WHERE user_id=?", counter, id);
  }

  @Transactional
  public void disable(UUID id, String password, String code) {
    confirmPassword(id, password);
    verifyLogin(id, code);
    db.update("DELETE FROM auth_schema.account_mfa WHERE user_id=?", id);
    sessions.deleteByUserId(id);
    audit(id, "MFA_DISABLED", id.toString(), "Existing refresh sessions revoked");
  }

  @Transactional
  public void revoke(UUID user, UUID session) {
    users
        .findForUpdate(user)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
    int changed =
        db.update("DELETE FROM auth_schema.refresh_tokens WHERE id=? AND user_id=?", session, user);
    if (changed == 0)
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Session already expired or revoked");
    audit(user, "SESSION_REVOKED", session.toString(), "Refresh access revoked");
  }

  public void loginAlert(User user, String device) {
    audit(
        user.getId(),
        "SIGN_IN",
        user.getId().toString(),
        device == null ? "Unknown device" : device.substring(0, Math.min(device.length(), 500)));
    try {
      outbox.save(
          new OutboxEvent(
              "security.login",
              json.writeValueAsString(
                  Map.of(
                      "email",
                      user.getEmail(),
                      "device",
                      Objects.requireNonNullElse(device, "Unknown device"),
                      "time",
                      Instant.now().toString()))));
    } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
      throw new IllegalStateException("Unable to queue login alert");
    }
  }

  public static String totp(byte[] secret, long counter, int digits) {
    try {
      Mac mac = Mac.getInstance("HmacSHA1");
      mac.init(new SecretKeySpec(secret, "HmacSHA1"));
      byte[] bytes = mac.doFinal(ByteBuffer.allocate(8).putLong(counter).array());
      int offset = bytes[bytes.length - 1] & 15;
      int value = ByteBuffer.wrap(bytes, offset, 4).getInt() & 0x7fffffff;
      return String.format(Locale.ROOT, "%0" + digits + "d", value % (int) Math.pow(10, digits));
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  private long validCounter(String secret, String code, long previous) {
    if (code == null || !code.matches("[0-9]{6}")) return -1;
    long now = Instant.now().getEpochSecond() / 30;
    for (long c = now - 1; c <= now + 1; c++)
      if (c > previous
          && MessageDigest.isEqual(
              totp(unbase32(secret), c, 6).getBytes(StandardCharsets.UTF_8),
              code.getBytes(StandardCharsets.UTF_8))) return c;
    return -1;
  }

  static String base32(byte[] bytes) {
    String alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    StringBuilder out = new StringBuilder();
    int value = 0, bits = 0;
    for (byte b : bytes) {
      value = (value << 8) | (b & 255);
      bits += 8;
      while (bits >= 5) {
        out.append(alphabet.charAt((value >> (bits - 5)) & 31));
        bits -= 5;
      }
    }
    if (bits > 0) out.append(alphabet.charAt((value << (5 - bits)) & 31));
    return out.toString();
  }

  static byte[] unbase32(String text) {
    var out = new java.io.ByteArrayOutputStream();
    int value = 0, bits = 0;
    for (char c : text.toCharArray()) {
      int n = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);
      if (n < 0) throw new IllegalArgumentException();
      value = (value << 5) | n;
      bits += 5;
      if (bits >= 8) {
        out.write((value >> (bits - 8)) & 255);
        bits -= 8;
      }
    }
    return out.toByteArray();
  }

  private String encrypt(String secret) {
    try {
      byte[] iv = new byte[12];
      new SecureRandom().nextBytes(iv);
      Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
      c.init(
          Cipher.ENCRYPT_MODE,
          new SecretKeySpec(encryptionKey, "AES"),
          new GCMParameterSpec(128, iv));
      byte[] encrypted = c.doFinal(secret.getBytes(StandardCharsets.UTF_8));
      return Base64.getEncoder()
          .encodeToString(
              ByteBuffer.allocate(12 + encrypted.length).put(iv).put(encrypted).array());
    } catch (Exception e) {
      throw new IllegalStateException("Authenticator setup unavailable");
    }
  }

  private String decrypt(String value) {
    try {
      byte[] bytes = Base64.getDecoder().decode(value);
      Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
      c.init(
          Cipher.DECRYPT_MODE,
          new SecretKeySpec(encryptionKey, "AES"),
          new GCMParameterSpec(128, Arrays.copyOf(bytes, 12)));
      return new String(
          c.doFinal(Arrays.copyOfRange(bytes, 12, bytes.length)), StandardCharsets.UTF_8);
    } catch (Exception e) {
      throw new ResponseStatusException(
          HttpStatus.SERVICE_UNAVAILABLE,
          "Authenticator configuration is unavailable. Contact support.");
    }
  }

  private static byte[] hashBytes(String text) {
    try {
      return MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  private static String hash(String text) {
    return HexFormat.of().formatHex(hashBytes(text));
  }
}
