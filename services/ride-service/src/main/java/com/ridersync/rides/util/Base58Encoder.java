package com.ridersync.rides.util;

import java.math.BigInteger;

public class Base58Encoder {
    private static final String ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    private static final BigInteger BASE = BigInteger.valueOf(58);

    public static String encode(byte[] input) {
        if (input.length == 0) {
            return "";
        }
        BigInteger value = new BigInteger(1, input);
        StringBuilder sb = new StringBuilder();
        while (value.compareTo(BigInteger.ZERO) > 0) {
            BigInteger[] divAndRem = value.divideAndRemainder(BASE);
            sb.append(ALPHABET.charAt(divAndRem[1].intValue()));
            value = divAndRem[0];
        }
        // Handle leading zeros
        for (byte b : input) {
            if (b == 0) {
                sb.append(ALPHABET.charAt(0));
            } else {
                break;
            }
        }
        return sb.reverse().toString();
    }
}
