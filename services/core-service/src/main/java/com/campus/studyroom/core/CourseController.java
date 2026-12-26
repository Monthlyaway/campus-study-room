package com.campus.studyroom.core;

import com.campus.studyroom.api.*;
import jakarta.servlet.http.*;
import java.time.Clock;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
public class CourseController {
  private final CourseState course;
  private final CourseDevices devices;
  private final AuthController auth;
  private final Clock clock;
  public CourseController(CourseState course, CourseDevices devices, AuthController auth, Clock clock) {
    this.course=course;
    this.devices=devices;
    this.auth=auth;
    this.clock=clock;
  }

  @PostMapping("/api/v1/auth/round")
  Object fresh(@RequestBody Map<String,Object> body, Authentication a, HttpServletRequest q, HttpServletResponse r) {
    UUID student=course.fresh(Store.id(body.get("roundId")),AuthController.principal(a).userId(),q);
    auth.enter(student,q,r);
    return state();
  }

  @PostMapping("/api/v1/auth/time")
  Object advance(@RequestBody Map<String,Object> body, Authentication a, HttpServletRequest q) {
    course.advance(Store.id(body.get("roundId")),AuthController.principal(a).userId(),
        DomainPolicy.time(body.get("from")),DomainPolicy.time(body.get("to")),q);
    return state();
  }

  Object state() {
    return ApiResponse.of(Map.of("roundId",course.round(),"time",clock.instant().toString()));
  }

  @PostMapping("/internal/v1/course/check")
  Object verify(@RequestBody Map<String,Object> body) {
    boolean valid=course.enabled() && course.round().equals(Store.id(body.get("roundId"))) &&
        devices.valid(Store.id(body.get("deviceId"))) &&
        clock.instant().equals(DomainPolicy.time(body.get("time")));
    return ApiResponse.of(Map.of("allowed",valid));
  }
}
