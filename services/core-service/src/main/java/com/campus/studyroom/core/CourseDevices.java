package com.campus.studyroom.core;

import com.campus.studyroom.api.ApiException;
import com.campus.studyroom.security.CourseDeviceCookie;
import jakarta.servlet.http.*;
import java.security.SecureRandom;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CourseDevices {
  static final String COOKIE = CourseDeviceCookie.NAME;
  static final String DEVICE = "courseDeviceId";
  static final String ROUND = "courseRoundId";
  private static final SecureRandom RANDOM = new SecureRandom();
  private static final String ACTIVE =
      "approved_at is not null and revoked_at is null and expires_at > statement_timestamp()";
  private final Store db;

  // The deployment's HTTPS gateway terminates TLS before the application proxy.
  private final boolean secureGateway;

  public CourseDevices(Store db, @Value("${server.servlet.session.cookie.secure}") boolean secure) {
    this.db = db;
    this.secureGateway = secure;
  }

  // Enrollment is intentionally independent of the simulated business clock.
  // A request code only identifies a pending device for the SSH operator.
  @Transactional
  public String request(HttpServletRequest q, HttpServletResponse r) {
    if (!secureTransport(q))
      throw new ApiException(403, "HTTPS_REQUIRED", "请通过 HTTPS 申请设备授权");
    db.advisory("course:device:request");
    String hash = CourseDeviceCookie.fingerprint(q);
    if (hash != null) {
      var known =
          db.one(
              "select request_code, (" + ACTIVE + ") as active from core.course_device "
                  + "where token_hash=?1 and revoked_at is null and "
                  + "((approved_at is null and requested_at > statement_timestamp() - interval '10 minutes') "
                  + "or (" + ACTIVE + "))",
              hash);
      if (known != null) {
        if (Boolean.TRUE.equals(known.get("active")))
          throw ApiException.conflict("DEVICE_ALREADY_AUTHORIZED", "此设备已获授权，请刷新页面");
        return Store.str(known, "requestCode");
      }
    }
    String source = CourseDeviceCookie.digest(q.getRemoteAddr());
    var counts =
        db.need(
            "select count(*) as total, count(*) filter(where source_hash=?1) as recent "
                + "from core.course_device where requested_at > statement_timestamp() - interval '5 minutes'",
            source);
    if (Store.number(counts, "recent") >= 12 || Store.number(counts, "total") >= 120)
      throw new ApiException(
          429, "RATE_LIMITED", "设备申请过于频繁，请稍后重试", Map.of("retryAfter", 300));

    String token = randomHex(32);
    String code;
    do {
      code = randomHex(5);
    } while (db.update(
            "insert into core.course_device(id,token_hash,request_code,source_hash) "
                + "values(?1,?2,?3,?4) on conflict(request_code) do nothing",
            UUID.randomUUID(), CourseDeviceCookie.digest(token), code, source)
        == 0);
    var cookie = new Cookie(COOKIE, token);
    cookie.setSecure(true);
    cookie.setHttpOnly(true);
    cookie.setPath("/");
    cookie.setAttribute("SameSite", "Strict");
    cookie.setMaxAge(720 * 3600 + 600);
    r.addCookie(cookie);
    return code;
  }

  public boolean authorized(HttpServletRequest q) {
    return deviceId(q) != null;
  }

  private boolean secureTransport(HttpServletRequest q) {
    return secureGateway || "localhost".equalsIgnoreCase(q.getServerName());
  }

  public String deviceId(HttpServletRequest q) {
    if (!secureTransport(q)) return null;
    String hash = CourseDeviceCookie.fingerprint(q);
    if (hash == null) return null;
    var row = db.one("select id from core.course_device where token_hash=?1 and " + ACTIVE, hash);
    return row == null ? null : Store.str(row, "id");
  }

  public boolean valid(UUID deviceId) {
    return deviceId != null
        && db.count("select count(*) from core.course_device where id=?1 and " + ACTIVE, deviceId)
            == 1;
  }

  boolean bound(HttpServletRequest q, UUID round) {
    var session = q.getSession(false);
    return session != null
        && CourseDeviceCookie.bound(q)
        && round.toString().equals(session.getAttribute(ROUND))
        && session.getAttribute(DEVICE) instanceof String id
        && id.equals(deviceId(q));
  }

  private static String randomHex(int bytes) {
    byte[] data = new byte[bytes];
    RANDOM.nextBytes(data);
    return HexFormat.of().withUpperCase().formatHex(data);
  }
}
