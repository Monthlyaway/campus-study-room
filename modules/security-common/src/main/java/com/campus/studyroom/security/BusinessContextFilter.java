package com.campus.studyroom.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.time.Clock;
import org.springframework.core.Ordered;
import org.springframework.web.filter.OncePerRequestFilter;

/** Prevent a request authenticated before a reset from writing into the next round. */
public final class BusinessContextFilter extends OncePerRequestFilter implements Ordered {
  private final Clock clock;
  public BusinessContextFilter(Clock clock) { this.clock = clock; }
  public int getOrder() { return -110; }
  protected boolean shouldNotFilter(HttpServletRequest req) {
    String path = req.getRequestURI();
    return !path.startsWith("/api/") || path.equals("/api/v1/auth/round") ||
           path.equals("/api/v1/auth/time") || path.endsWith("/version");
  }
  protected void doFilterInternal(HttpServletRequest q,HttpServletResponse r,FilterChain chain)
      throws IOException,ServletException {
    try (var held = BusinessClock.hold(clock)) { chain.doFilter(q,r); }
  }
}
