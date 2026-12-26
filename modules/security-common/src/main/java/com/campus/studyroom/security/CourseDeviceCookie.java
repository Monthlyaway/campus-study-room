package com.campus.studyroom.security;

import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** Both HTTP services require the browser credential bound at course login. */
public final class CourseDeviceCookie {
  public static final String NAME = "__Host-QixueDevice";
  public static final String SESSION_PROOF = "courseDeviceProof";

  private CourseDeviceCookie() {}

  public static String fingerprint(HttpServletRequest request) {
    var cookies = request.getCookies();
    if (cookies == null) return null;
    String proof = null;
    for (var cookie : cookies) {
      if (!NAME.equals(cookie.getName())) continue;
      String token = cookie.getValue();
      if (proof != null || token == null || !token.matches("[0-9A-F]{64}")) return null;
      proof = digest(token);
    }
    return proof;
  }

  public static boolean bound(HttpServletRequest request) {
    var session = request.getSession(false);
    if (session == null || !(session.getAttribute(SESSION_PROOF) instanceof String expected))
      return false;
    String actual = fingerprint(request);
    return actual != null
        && MessageDigest.isEqual(
            expected.getBytes(StandardCharsets.US_ASCII), actual.getBytes(StandardCharsets.US_ASCII));
  }

  public static String digest(String input) {
    try {
      byte[] data = input.getBytes(StandardCharsets.UTF_8);
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException(impossible);
    }
  }
}
