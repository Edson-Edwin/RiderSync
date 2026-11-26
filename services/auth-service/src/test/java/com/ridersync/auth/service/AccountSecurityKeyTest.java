package com.ridersync.auth.service;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;

class AccountSecurityKeyTest {
  private AccountSecurityService create(String key) {
    return new AccountSecurityService(null, null, null, null, null, null, null, key);
  }

  @Test
  void startupRequiresAConfiguredEncryptionKey() {
    assertThrows(IllegalArgumentException.class, () -> create(""));
    assertThrows(IllegalArgumentException.class, () -> create(" ".repeat(32)));
    assertThrows(IllegalArgumentException.class, () -> create("x".repeat(31)));
    assertDoesNotThrow(() -> create("é".repeat(16)));
  }
}
