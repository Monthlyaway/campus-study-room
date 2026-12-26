package com.campus.studyroom.core;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.campus.studyroom.api.*;
import com.campus.studyroom.security.CourseDeviceCookie;
import com.campus.studyroom.security.SessionPrincipal;
import jakarta.servlet.http.Cookie;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.mock.web.*;
import org.springframework.security.authentication.*;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;

class CourseAuthTest {
  final AuthenticationManager manager = mock(AuthenticationManager.class);
  final AccessService access = mock(AccessService.class);
  final RateLimits limits = mock(RateLimits.class);
  final CourseState course = mock(CourseState.class);
  final CourseDevices devices = mock(CourseDevices.class);
  final Events events = mock(Events.class);
  final MockHttpServletRequest q = new MockHttpServletRequest();
  final MockHttpServletResponse r = new MockHttpServletResponse();
  final Clock clock = Clock.fixed(Instant.parse("2026-12-26T01:00:00Z"), ZoneOffset.UTC);
  final AuthController auth =
      new AuthController(
          manager, access, new HttpSessionSecurityContextRepository(), clock, limits,
          course, devices, events);
  final UUID round = UUID.randomUUID();
  final UUID first = UUID.randomUUID();
  final UUID second = UUID.randomUUID();
  final String device = UUID.randomUUID().toString();
  final Map<String, Object> login = Map.of("username", "first");
  final Map<String, Object> next = Map.of("roundId", round.toString(), "code", "SECOND");

  @BeforeEach
  void users() {
    when(course.enabled()).thenReturn(true);
    when(course.round()).thenReturn(round);
    when(course.people())
        .thenReturn(List.of(
            Map.of("id", first, "username", "first", "code", "FIRST"),
            Map.of("id", second, "username", "second", "code", "SECOND")));
    when(access.user(first)).thenReturn(Map.of("enabled", true, "authVersion", 1L));
    when(access.user(second)).thenReturn(Map.of("enabled", true, "authVersion", 7L));
    when(manager.authenticate(any())).thenReturn(
        UsernamePasswordAuthenticationToken.authenticated(first.toString(), null, List.of()));
  }

  @AfterEach
  void clear() {
    SecurityContextHolder.clearContext();
    org.slf4j.MDC.clear();
  }

  void approve() {
    String token = CourseDeviceCookie.digest(UUID.randomUUID().toString()).toUpperCase(Locale.ROOT);
    q.setCookies(new Cookie(CourseDeviceCookie.NAME, token));
    when(devices.authorized(q)).thenReturn(true);
    when(devices.deviceId(q)).thenReturn(device);
    when(devices.bound(q, round)).thenReturn(true);
  }

  Map<?, ?> bootstrap() {
    return (Map<?, ?>) ((ApiResponse<?>) auth.course(q)).data();
  }

  SessionPrincipal current() {
    return AuthController.principal(SecurityContextHolder.getContext().getAuthentication());
  }

  @Test
  void unapprovedBrowserCannotEnumerateAccountsOrTestPasswords() {
    var state = bootstrap();
    assertEquals(List.of(), state.get("people"));
    assertFalse(state.containsKey("roundId"));
    assertEquals(403, assertThrows(ApiException.class, () -> auth.login(login, q, r)).status);
    verify(course, never()).people();
    verify(manager, never()).authenticate(any());
  }

  @Test
  void ordinaryInstallationStillUsesNormalLoginAndHasNoSwitch() {
    when(course.enabled()).thenReturn(false);
    assertEquals(false, bootstrap().get("enabled"));
    auth.login(login, q, r);
    assertEquals(first, current().userId());
    assertNull(q.getSession().getAttribute(CourseDevices.DEVICE));
    assertEquals(404, assertThrows(ApiException.class, () -> auth.switchPerson(next, q, r)).status);
    assertEquals(404, assertThrows(ApiException.class, () -> auth.device(q, r)).status);
    verifyNoInteractions(devices, events);
  }

  @Test
  void approvedBrowserStillRequiresPasswordAndCurrentRoster() {
    approve();
    assertEquals(round, bootstrap().get("roundId"));
    assertEquals(401, assertThrows(ApiException.class, () -> auth.switchPerson(next, q, r)).status);
    var other = Map.<String, Object>of("username", "outsider");
    assertEquals(401, assertThrows(ApiException.class, () -> auth.login(other, q, r)).status);
    verify(manager, never()).authenticate(any());
    when(manager.authenticate(any())).thenThrow(new BadCredentialsException("Invalid credentials"));
    assertEquals(401, assertThrows(ApiException.class, () -> auth.login(login, q, r)).status);
    assertNull(SecurityContextHolder.getContext().getAuthentication());
    verifyNoInteractions(events);
  }

  @Test
  void switchRotatesSessionAndCsrfAndLoadsTargetVersionWithoutPassingOnAuthority() {
    approve();
    String anonymous = q.getSession().getId();
    auth.login(login, q, r);
    String initial = q.getSession().getId();
    assertNotEquals(anonymous, initial);
    assertEquals(first, current().userId());
    assertTrue(CourseDeviceCookie.bound(q));
    assertEquals(device, q.getSession().getAttribute(CourseDevices.DEVICE));
    assertEquals(round.toString(), q.getSession().getAttribute(CourseDevices.ROUND));
    var csrf = new HttpSessionCsrfTokenRepository();
    csrf.saveToken(csrf.generateToken(q), q, r);
    auth.switchPerson(next, q, r);
    assertNotEquals(initial, q.getSession().getId());
    assertNull(csrf.loadToken(q));
    assertEquals(new SessionPrincipal(second, 7L, clock.instant()), current());
    verify(events).audit(eq(first), eq("COURSE_SWITCH"), eq("USER"), eq(second),
        isNull(), isNull(), eq(Map.of("deviceId", device, "roundId", round,
            "wallTime", clock.instant().toString())));
    verify(manager).authenticate(any());
    auth.logout(q);
    assertNull(q.getSession(false));
    assertNull(SecurityContextHolder.getContext().getAuthentication());
  }

  @Test
  void unknownDisabledStaleAndRevokedTargetsLeaveOriginalPrincipalAlone() {
    approve();
    auth.login(login, q, r);
    assertEquals(409, assertThrows(ApiException.class, () ->
        auth.switchPerson(Map.of("roundId", UUID.randomUUID().toString(), "code", "SECOND"), q, r)).status);
    assertEquals(403, assertThrows(ApiException.class, () ->
        auth.switchPerson(Map.of("roundId", round.toString(), "code", "OTHER"), q, r)).status);
    when(access.user(second)).thenReturn(Map.of("enabled", false, "authVersion", 8L));
    assertEquals(403, assertThrows(ApiException.class, () -> auth.switchPerson(next, q, r)).status);
    when(devices.bound(q, round)).thenReturn(false);
    assertFalse(SecurityConfiguration.currentDevice(q, course, devices));
    assertEquals(403, assertThrows(ApiException.class, () -> auth.switchPerson(next, q, r)).status);
    assertEquals(first, current().userId());
  }

  @Test
  void newRoundRequiresExistingBoundDeviceAndFreshRoster() {
    approve();
    auth.login(login, q, r);
    var fresh = UUID.randomUUID();
    when(course.round()).thenReturn(fresh);
    when(course.people()).thenReturn(List.of(Map.of("id", second, "code", "SECOND")));
    assertThrows(ApiException.class, () -> auth.enter(first, q, r));
    auth.enter(second, q, r);
    assertEquals(second, current().userId());
    assertEquals(fresh.toString(), q.getSession().getAttribute(CourseDevices.ROUND));
    when(devices.deviceId(q)).thenReturn(UUID.randomUUID().toString());
    assertThrows(ApiException.class, () -> auth.enter(second, q, r));
  }

  @Test
  void prefixForCourseImportsDoesNotChangeNewPasswordEncoding() {
    var encoder = new SecurityConfiguration().passwordEncoder();
    String temporary = UUID.randomUUID().toString();
    String encoded = encoder.encode(temporary);
    assertTrue(encoded.startsWith("{bcrypt}"));
    assertTrue(encoder.matches(temporary, encoded.replace("{bcrypt}", "{course}")));
  }
}
