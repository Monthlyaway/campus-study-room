package com.campus.studyroom.core;

import static org.junit.jupiter.api.Assertions.*;

import com.campus.studyroom.api.ApiException;
import com.campus.studyroom.security.CourseDeviceCookie;
import jakarta.servlet.http.Cookie;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.*;

class CourseDevicesTest {
  static class DeviceStore extends Store {
    final String device = UUID.randomUUID().toString();
    String digest;
    String code;
    boolean active;
    int requests;
    int total;

    @Override
    public void advisory(String key) {}

    @Override
    public Map<String, Object> need(String sql, Object... p) {
      return Map.of("recent", requests, "total", total);
    }

    @Override
    public int update(String sql, Object... p) {
      requests++;
      digest = (String) p[1];
      code = (String) p[2];
      return 1;
    }

    @Override
    public Map<String, Object> one(String sql, Object... p) {
      if (!p[0].equals(digest)) return null;
      if (sql.contains("request_code")) return Map.of("requestCode", code, "active", active);
      return active ? Map.of("id", device) : null;
    }

    @Override
    public long count(String sql, Object... p) {
      return active && device.equals(p[0].toString()) ? 1 : 0;
    }
  }

  final DeviceStore db = new DeviceStore();
  final CourseDevices devices = new CourseDevices(db, false);
  final MockHttpServletRequest q = new MockHttpServletRequest();
  final MockHttpServletResponse r = new MockHttpServletResponse();

  @Test
  void pendingRequestHasOnlyAnOpaqueSecureCookieAndNonAuthorizingShortCode() {
    String code = devices.request(q, r);
    assertTrue(code.matches("[0-9A-F]{10}"));
    Cookie cookie = r.getCookie(CourseDevices.COOKIE);
    assertNotNull(cookie);
    assertTrue(cookie.getSecure());
    assertTrue(cookie.isHttpOnly());
    assertEquals("/", cookie.getPath());
    assertNull(cookie.getDomain());
    assertEquals("Strict", cookie.getAttribute("SameSite"));
    assertTrue(cookie.getMaxAge() >= 720 * 3600);
    assertNotEquals(cookie.getValue(), db.digest);
    assertNotEquals(code, cookie.getValue());
    q.setCookies(cookie);
    assertFalse(devices.authorized(q));
    assertEquals(code, devices.request(q, r));
    assertEquals(1, db.requests);
    db.active = true;
    assertEquals(409, assertThrows(ApiException.class, () -> devices.request(q, r)).status);
    assertEquals(db.device, devices.deviceId(q));
    q.setCookies(new Cookie(CourseDevices.COOKIE, code));
    assertFalse(devices.authorized(q));
  }

  @Test
  void removingGrantOrChangingRoundImmediatelyInvalidatesBinding() {
    devices.request(q, r);
    var round = UUID.randomUUID();
    q.setCookies(r.getCookie(CourseDevices.COOKIE));
    db.active = true;
    assertTrue(devices.valid(UUID.fromString(db.device)));
    assertFalse(devices.bound(q, round));
    q.getSession().setAttribute(CourseDeviceCookie.SESSION_PROOF, db.digest);
    q.getSession().setAttribute(CourseDevices.ROUND, round.toString());
    q.getSession().setAttribute(CourseDevices.DEVICE, db.device);
    assertTrue(devices.bound(q, round));
    assertFalse(devices.bound(q, UUID.randomUUID()));
    db.active = false;
    assertFalse(devices.bound(q, round));
    assertFalse(devices.valid(UUID.fromString(db.device)));
    db.active = true;
    q.setCookies();
    assertFalse(devices.bound(q, round));
  }

  @Test
  void sessionAloneOrAmbiguousCookiesCannotAuthorizeEitherService() {
    devices.request(q, r);
    var cookie = r.getCookie(CourseDevices.COOKIE);
    q.getSession().setAttribute(CourseDeviceCookie.SESSION_PROOF, db.digest);
    assertFalse(CourseDeviceCookie.bound(q));
    q.setCookies(cookie);
    assertTrue(CourseDeviceCookie.bound(q));
    q.setCookies(cookie, cookie);
    assertFalse(CourseDeviceCookie.bound(q));
    q.setCookies(new Cookie(CourseDevices.COOKIE, db.digest.toUpperCase(Locale.ROOT)));
    assertFalse(CourseDeviceCookie.bound(q));
  }

  @Test
  void insecurePublicHostAndExcessiveRequestsDoNotReceiveCookies() {
    q.setServerName("campus.example");
    assertEquals(403, assertThrows(ApiException.class, () -> devices.request(q, r)).status);
    q.setServerName("localhost");
    db.requests = 12;
    assertEquals(429, assertThrows(ApiException.class, () -> devices.request(q, r)).status);
    db.requests = 0;
    db.total = 120;
    assertEquals(429, assertThrows(ApiException.class, () -> devices.request(q, r)).status);
    assertNull(r.getCookie(CourseDevices.COOKIE));
  }
}
