package com.campus.studyroom.core;

import com.campus.studyroom.api.ApiResponse;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class RolePreviewController {
  private final AdminService admin;

  public RolePreviewController(AdminService admin) {
    this.admin = admin;
  }

  // The draft can contain many scopes. POST avoids encoding that data into a URL.
  @PostMapping("/users/{id}/role-preview")
  Object preview(
      Authentication auth, @PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return ApiResponse.of(admin.rolePreview(AuthController.principal(auth).userId(), id, body));
  }
}
