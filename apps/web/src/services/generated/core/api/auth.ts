// @ts-ignore
/* eslint-disable */
import { request } from "../../../api";

/** 查看设备状态和本轮人员 GET /api/v1/auth/course */
export async function getApiV1AuthCourse(options?: { [key: string]: any }) {
  return request<CoreAPI.CourseInfo>("/api/v1/auth/course", {
    method: "GET",
    ...(options || {}),
  });
}

/** Auth GET /api/v1/auth/csrf GET /api/v1/auth/csrf */
export async function getApiV1AuthCsrf(options?: { [key: string]: any }) {
  return request<CoreAPI.Csrf>("/api/v1/auth/csrf", {
    method: "GET",
    ...(options || {}),
  });
}

/** 申请当前浏览器授权 POST /api/v1/auth/device */
export async function postApiV1AuthDevice(options?: { [key: string]: any }) {
  return request<CoreAPI.DeviceCode>("/api/v1/auth/device", {
    method: "POST",
    ...(options || {}),
  });
}

/** Auth POST /api/v1/auth/login POST /api/v1/auth/login */
export async function postApiV1AuthLogin(
  body: CoreAPI.Login,
  options?: { [key: string]: any }
) {
  return request<CoreAPI.CurrentUser>("/api/v1/auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    data: body,
    ...(options || {}),
  });
}

/** Auth POST /api/v1/auth/logout POST /api/v1/auth/logout */
export async function postApiV1AuthLogout(options?: { [key: string]: any }) {
  return request<any>("/api/v1/auth/logout", {
    method: "POST",
    ...(options || {}),
  });
}

/** Auth GET /api/v1/auth/me GET /api/v1/auth/me */
export async function getApiV1AuthMe(options?: { [key: string]: any }) {
  return request<CoreAPI.CurrentUser>("/api/v1/auth/me", {
    method: "GET",
    ...(options || {}),
  });
}

/** 在指定轮次的基础上开始新一轮 POST /api/v1/auth/round */
export async function postApiV1AuthRound(
  body: CoreAPI.RoundRequest,
  options?: { [key: string]: any }
) {
  return request<CoreAPI.CourseState>("/api/v1/auth/round", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    data: body,
    ...(options || {}),
  });
}

/** 切换至本轮启用的人员 POST /api/v1/auth/switch */
export async function postApiV1AuthSwitch(
  body: CoreAPI.SwitchRequest,
  options?: { [key: string]: any }
) {
  return request<CoreAPI.CurrentUser>("/api/v1/auth/switch", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    data: body,
    ...(options || {}),
  });
}

/** 推进指定轮次的业务时间 POST /api/v1/auth/time */
export async function postApiV1AuthTime(
  body: CoreAPI.TimeRequest,
  options?: { [key: string]: any }
) {
  return request<CoreAPI.CourseState>("/api/v1/auth/time", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    data: body,
    ...(options || {}),
  });
}

/** Auth GET /api/v1/version GET /api/v1/version */
export async function getApiV1Version(options?: { [key: string]: any }) {
  return request<CoreAPI.ServiceVersion>("/api/v1/version", {
    method: "GET",
    ...(options || {}),
  });
}
