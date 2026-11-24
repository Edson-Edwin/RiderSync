package com.ridersync.auth.service;

import java.util.Objects;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

final class PersonName {
    private static final int MAX_CODE_POINTS = 255;
    private static final Pattern SPACES = Pattern.compile("\\p{Zs}");
    private static final Pattern OUTER_SPACES = Pattern.compile("^ +| +$");
    private static final String SEPARATORS = " .'-\"\u2018\u2019\u2010\u2011\u201C\u201D";
    private static final String ALLOWED = "Use letters, accents, spaces, apostrophes, hyphens, periods or quotation marks.";

    private PersonName() {}

    static String required(String value) {
        return validate(normalizeSpaces(value));
    }

    static String optional(String value) {
        String name = normalizeSpaces(value);
        return name.isEmpty() ? null : validate(name);
    }

    static String changed(String submitted, String existing) {
        // An unrelated profile edit must not invalidate a stored legacy name.
        return submitted == null || Objects.equals(submitted, existing) ? null : required(submitted);
    }

    private static String normalizeSpaces(String value) {
        if (value == null) return "";
        return OUTER_SPACES.matcher(SPACES.matcher(value).replaceAll(" ")).replaceAll("");
    }

    private static String validate(String name) {
        if (name.isEmpty()) throw invalid("Enter your full name.");
        if (name.codePointCount(0, name.length()) > MAX_CODE_POINTS) {
            throw invalid("Use 255 characters or fewer.");
        }

        int[] points = name.codePoints().toArray();
        boolean containsLetter = false;
        for (int i = 0; i < points.length; i++) {
            int point = points[i];
            if (Character.isLetter(point)) {
                containsLetter = true;
            } else if (!isMark(point) && SEPARATORS.indexOf(point) < 0
                    && !allowedJoiner(points, i)) {
                throw invalid(ALLOWED);
            }
        }
        if (!containsLetter) throw invalid("Include at least one letter in your name.");
        return name;
    }

    private static boolean allowedJoiner(int[] points, int index) {
        int joiner = points[index];
        if ((joiner != 0x200C && joiner != 0x200D) || index == 0) return false;
        int previous = points[index - 1];
        int next = index + 1 < points.length ? points[index + 1] : -1;
        // A mark followed by a word boundary accommodates older Malayalam chillu encodings.
        return (Character.isLetter(previous) || isMark(previous))
                && (Character.isLetter(next) || isMark(next)
                        || (isMark(previous) && (next == -1 || SEPARATORS.indexOf(next) >= 0)));
    }

    private static boolean isMark(int codePoint) {
        return switch (Character.getType(codePoint)) {
            case Character.COMBINING_SPACING_MARK, Character.NON_SPACING_MARK, Character.ENCLOSING_MARK -> true;
            default -> false;
        };
    }

    private static ResponseStatusException invalid(String reason) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "full_name: " + reason);
    }
}
