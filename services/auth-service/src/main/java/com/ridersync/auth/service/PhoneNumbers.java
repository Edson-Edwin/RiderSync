package com.ridersync.auth.service;

import com.google.i18n.phonenumbers.NumberParseException;
import com.google.i18n.phonenumbers.PhoneNumberUtil;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

final class PhoneNumbers {
    private static final PhoneNumberUtil PHONES = PhoneNumberUtil.getInstance();
    private static final String ERROR = "phone_number: Enter a complete Indian number or an international number starting with + and its country code.";

    private PhoneNumbers() {}

    static String optional(String value) {
        return value == null || value.isBlank() ? null : required(value);
    }

    static String required(String value) {
        String normalized = canonical(value);
        if (normalized == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, ERROR);
        return normalized;
    }

    // Use the same parser when comparing older, unformatted contact records.
    static String canonical(String value) {
        if (value == null || value.length() > 64) return null;
        String text = value.strip();
        if (!text.matches("\\+?[0-9 ()-]+")) return null;
        String digits = text.replaceAll("[ ()-]", "");
        if (digits.startsWith("00")) return null;
        try {
            var number = PHONES.parse(digits, "IN");
            if (!PHONES.isValidNumber(number)) return null;
            return PHONES.format(number, PhoneNumberUtil.PhoneNumberFormat.E164);
        } catch (NumberParseException invalid) {
            return null;
        }
    }
}
