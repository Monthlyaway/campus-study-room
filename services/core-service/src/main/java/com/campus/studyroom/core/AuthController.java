package com.campus.studyroom.core;

import com.campus.studyroom.api.*;
import com.campus.studyroom.security.BusinessClock;
import com.campus.studyroom.security.CourseDeviceCookie;
import com.campus.studyroom.security.SessionPrincipal;
import jakarta.servlet.http.*;
import java.time.*;
import java.util.*;
import org.springframework.security.authentication.*;
import org.springframework.security.core.*;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.*;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {
  final AuthenticationManager manager;
  final AccessService access;
  final SecurityContextRepository repo;
  final Clock clock;
  final RateLimits limits;
  final CourseState course;
  final CourseDevices devices;
  final Events events;

  public AuthController(
      AuthenticationManager m,
      AccessService a,
      SecurityContextRepository r,
      Clock c,
      RateLimits l,
      CourseState course,
      CourseDevices devices,
      Events events) {
    manager = m;
    access = a;
    repo = r;
    clock = c;
    limits = l;
    this.course = course;
    this.devices = devices;
    this.events = events;
  }

  @GetMapping("/csrf")
  Object csrf(CsrfToken token) {
    return ApiResponse.of(
        Map.of("csrfToken", token.getToken(), "headerName", token.getHeaderName()));
  }

  @GetMapping("/course")
  Object course(HttpServletRequest q) {
    boolean enabled = course.enabled();
    boolean authorized = enabled && devices.authorized(q);
    Map<String, Object> state = new LinkedHashMap<>();
    state.put("enabled", enabled);
    state.put("authorized", authorized);
    state.put("time", clock.instant().toString());
    state.put("people", authorized ? course.people() : List.of());
    if (authorized) state.put("roundId", course.round());
    return ApiResponse.of(state);
  }

  @PostMapping("/device")
  Object device(HttpServletRequest q, HttpServletResponse r) {
    if (!course.enabled()) throw ApiException.notFound();
    return ApiResponse.of(Map.of("code", devices.request(q, r)));
  }

  @PostMapping("/login")
  Object login(@RequestBody Map<String, Object> b, HttpServletRequest q, HttpServletResponse r) {
    boolean classroom = course.enabled();
    if (classroom && !devices.authorized(q)) throw deviceRequired();
    String username = DomainPolicy.text(b.get("username"), 64).toLowerCase(Locale.ROOT);
    String bucket = "login:" + username + ":" + q.getRemoteAddr();
    limits.checkLogin(bucket);
    try {
      if (classroom
          && course.people().stream()
              .noneMatch(p -> username.equalsIgnoreCase(Store.str(p, "username"))))
        throw new BadCredentialsException("Invalid credentials");
      Authentication a =
          manager.authenticate(
              UsernamePasswordAuthenticationToken.unauthenticated(
                  username, Objects.toString(b.get("password"), "")));
      UUID id = UUID.fromString(a.getName());
      org.slf4j.MDC.put("actorId", id.toString());
      if (classroom) {
        courseSession(null, id, q, r);
      } else {
        if (course.enabled()) throw deviceRequired();
        establish(id, access.user(id), null, null, BusinessClock.wall(clock), q, r);
      }
      limits.clear(bucket);
      return ApiResponse.of(access.me(id));
    } catch (AuthenticationException e) {
      limits.loginFailure(bucket);
      throw new ApiException(401, "INVALID_CREDENTIALS", "账号或密码错误");
    }
  }

  @PostMapping("/switch")
  Object switchPerson(
      @RequestBody Map<String, Object> b, HttpServletRequest q, HttpServletResponse r) {
    var p = principal(SecurityContextHolder.getContext().getAuthentication());
    if (!course.enabled()) throw ApiException.notFound();
    UUID round = course.round();
    if (!devices.bound(q, round)) throw deviceRequired();
    if (!round.toString().equals(b.get("roundId")))
      throw ApiException.conflict("ROUND_CHANGED", "本轮演示已结束，请刷新页面");
    String code = DomainPolicy.text(b.get("code"), 64);
    UUID target =
        course.people().stream()
            .filter(person -> code.equals(person.get("code")))
            .map(person -> Store.id(person.get("id")))
            .findFirst()
            .orElseThrow(ApiException::forbidden);
    courseSession(p, target, q, r);
    return ApiResponse.of(access.me(target));
  }

  // Called only by the authenticated round transition, after the new roster is active.
  void enter(UUID target, HttpServletRequest q, HttpServletResponse r) {
    var p = principal(SecurityContextHolder.getContext().getAuthentication());
    if (!course.enabled()) throw ApiException.notFound();
    courseSession(p, target, q, r);
  }

  private void courseSession(
      SessionPrincipal previous, UUID target, HttpServletRequest q, HttpServletResponse r) {
    String device = devices.deviceId(q);
    if (device == null
        || (previous != null
            && (q.getSession(false) == null
                || !device.equals(q.getSession(false).getAttribute(CourseDevices.DEVICE)))))
      throw deviceRequired();
    if (course.people().stream().noneMatch(p -> target.equals(Store.id(p.get("id")))))
      throw ApiException.forbidden();
    var user = access.user(target);
    if (!Boolean.TRUE.equals(user.get("enabled"))) throw ApiException.forbidden();
    UUID round = course.round();
    Instant now = BusinessClock.wall(clock);
    events.audit(
        previous == null ? target : previous.userId(),
        previous == null ? "COURSE_LOGIN" : "COURSE_SWITCH",
        "USER",
        target,
        null,
        null,
        Map.of("deviceId", device, "roundId", round, "wallTime", now.toString()));
    // Switching accounts does not extend the absolute login lifetime.
    establish(target, user, device, round, previous == null ? now : previous.authenticatedAt(), q, r);
  }

  private void establish(
      UUID id,
      Map<String, Object> user,
      String device,
      UUID round,
      Instant authenticatedAt,
      HttpServletRequest q,
      HttpServletResponse r) {
    var p = new SessionPrincipal(id, Store.number(user, "authVersion"), authenticatedAt);
    var context = SecurityContextHolder.createEmptyContext();
    context.setAuthentication(
        UsernamePasswordAuthenticationToken.authenticated(
            p, null, List.of(new SimpleGrantedAuthority("USER"))));
    var session = q.getSession();
    q.changeSessionId();
    if (device != null) {
      session.setAttribute(CourseDeviceCookie.SESSION_PROOF, CourseDeviceCookie.fingerprint(q));
      session.setAttribute(CourseDevices.DEVICE, device);
      session.setAttribute(CourseDevices.ROUND, round.toString());
    }
    SecurityContextHolder.setContext(context);
    repo.saveContext(context, q, r);
    new HttpSessionCsrfTokenRepository().saveToken(null, q, r);
  }

  private static ApiException deviceRequired() {
    return new ApiException(403, "DEVICE_REQUIRED", "请先为此设备申请授权");
  }

  @GetMapping("/me")
  Object me(Authentication a) {
    return ApiResponse.of(access.me(principal(a).userId()));
  }

  @PostMapping("/logout")
  @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
  void logout(HttpServletRequest q) {
    if (q.getSession(false) != null) q.getSession(false).invalidate();
    SecurityContextHolder.clearContext();
  }

  static SessionPrincipal principal(Authentication a) {
    if (a == null || !(a.getPrincipal() instanceof SessionPrincipal p))
      throw new ApiException(401, "UNAUTHENTICATED", "请先登录");
    return p;
  }
}
