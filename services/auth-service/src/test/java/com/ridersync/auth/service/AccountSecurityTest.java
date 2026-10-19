package com.ridersync.auth.service;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;

class AccountSecurityTest {
  @Test
  void matchesRfc6238Sha1VectorsAndRoundTripsAuthenticatorSecret() {
    byte[] secret = "12345678901234567890".getBytes(StandardCharsets.US_ASCII);
    long[] times = {59, 1111111109L, 1111111111L, 1234567890L, 2000000000L, 20000000000L};
    String[] expected = {"94287082", "07081804", "14050471", "89005924", "69279037", "65353130"};
    for (int i = 0; i < times.length; i++)
      assertEquals(expected[i], AccountSecurityService.totp(secret, times[i] / 30, 8));
    assertArrayEquals(
        secret, AccountSecurityService.unbase32(AccountSecurityService.base32(secret)));
  }
}
