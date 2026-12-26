// Manual, serial acceptance for the dedicated localhost classroom installation.
// Run with COURSE_TEST_PASSWORD_FILE set to a private file. This script creates a
// new round. It is deliberately outside the *.spec.mjs release suite.
import { chromium, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { drawer, modal, enterPassword, selectFirst, noHorizontalOverflow } from './helpers.mjs';

const origin = 'http://localhost:19388';
const desktop = { width: 1440, height: 960 };
const phone = { width: 375, height: 812 };
const test = expect.configure({ timeout: 15000 });
let step = 'preflight';
let approved;
let browser;
let runtimeErrors = 0;
let httpFailure = 0;
function mark(name) {
  step = name;
  httpFailure = 0;
  console.log('Checking', name);
}
function verify(condition) {
  if (!condition) throw new Error('Acceptance check failed');
}

// Approve only the fresh enrollment from this browser. The application has no
// approval privilege, and there is no direct access to business records here.
function device(code, revoke = false) {
  verify(/^[0-9A-F]{10}$/.test(code));
  const update = revoke
    ? 'revoked_at=statement_timestamp()'
    : "approved_at=statement_timestamp(), expires_at=statement_timestamp()+interval '20 minutes'";
  const filter = revoke
    ? 'approved_at is not null'
    : "approved_at is null and requested_at > statement_timestamp()-interval '10 minutes'";
  const output = execFileSync(
    'docker',
    [
      'exec',
      '-i',
      'studyroom-local-postgres-1',
      'psql',
      '-U',
      'studyroom_bootstrap',
      '-d',
      'studyroom_qixue_01',
      '-XAtqv',
      'ON_ERROR_STOP=1',
    ],
    {
      input: `UPDATE core.course_device SET ${update}
             WHERE request_code='${code}' AND revoked_at IS NULL AND ${filter} RETURNING 1;\n`,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 10000,
    }
  );
  verify(output.trim() === '1');
}

async function run() {
  const file = process.env.COURSE_TEST_PASSWORD_FILE;
  verify(file && !process.env.DEBUG && !process.env.PWDEBUG);
  browser = await chromium.launch();
  const context = await browser.newContext({
    baseURL: origin,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    viewport: desktop,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', () => runtimeErrors++);
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy|Refused to|unsafe-eval/i.test(message.text()))
      runtimeErrors++;
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && r.request().method() !== 'GET') httpFailure = r.status();
  });

  const button = (name, root = page) => root.getByRole('button', { name });
  const field = (name) => modal(page).getByLabel(name, { exact: true });
  const card = (id) => page.locator(`[data-reservation-id="${id}"]`);
  const bothSizes = async (stayMobile = false) => {
    for (const viewport of [desktop, phone]) {
      await page.setViewportSize(viewport);
      await noHorizontalOverflow(page);
    }
    if (!stayMobile) await page.setViewportSize(desktop);
  };
  const get = async (path) => {
    const res = await context.request.get('/api/v1' + path);
    verify(res.ok() && new URL(res.url()).origin === origin);
    return (await res.json()).data;
  };
  const submit = async (path, click, statuses = [200], method = 'POST') => {
    const navigates = ['/auth/switch', '/auth/round', '/auth/time', '/auth/login'].includes(path);
    const [response] = await Promise.all([
      page.waitForResponse((r) => {
        const url = new URL(r.url());
        return url.origin === origin && url.pathname === '/api/v1' + path && r.request().method() === method;
      }),
      click.click(),
      navigates && page.waitForEvent('framenavigated', { predicate: (frame) => frame === page.mainFrame() }),
    ]);
    verify(statuses.includes(response.status()));
    // A full navigation invalidates Chromium's response-body handle. Read back the new session instead.
    if (navigates)
      return get(path === '/auth/switch' || path === '/auth/login' ? '/auth/me' : '/auth/course');
    const json = response.status() === 204 ? {} : await response.json();
    return json.data;
  };
  const confirm = async (path, statuses) => {
    const record = await submit(path, modal(page).locator('.ant-modal-footer button[aria-busy]'), statuses);
    await test(modal(page)).toHaveCount(0);
    return record;
  };
  const change = async (label, role, scope = drawer(page)) => {
    const target = roster.find((p) => p.code === role);
    verify(target);
    const next = await submit('/auth/switch', button(label, scope));
    verify(next.userId === target.id);
    await test.poll(async () => (await get('/auth/me')).userId === target.id).toBe(true);
  };

  mark('enrollment on localhost');
  await page.goto('/');
  verify(new URL(page.url()).origin === origin);
  const before = await get('/auth/course');
  verify(before.enabled && !before.authorized && !before.people.length);
  const enrollment = await submit('/auth/device', button('申请设备授权'), [200, 201]);
  device(enrollment.code);
  approved = enrollment.code;
  await page.reload();
  const course = await get('/auth/course');
  verify(course.authorized && course.people.some((p) => p.code === 'STUDENT'));
  mark('resume as the student');
  await bothSizes();
  const secret = readFileSync(file, 'utf8').trim();
  verify(secret.length > 0);
  await enterPassword(page, secret);
  const session = await submit('/auth/login', button('继续上次'));
  verify(session.userId === course.people.find((p) => p.code === 'STUDENT').id);
  await test(page.getByRole('link', { name: '查找空座' })).toBeVisible();
  await bothSizes();

  mark('start a new round and verify the session');
  await button('开始新一轮').click();
  const fresh = await submit('/auth/round', button('确认开始'));
  verify(fresh.roundId && fresh.roundId !== course.roundId);
  const roster = (await get('/auth/course')).people;
  const student = roster.find((p) => p.code === 'STUDENT');
  verify((await get('/auth/me')).userId === student.id);
  await page.getByRole('link', { name: '查找空座' }).click();

  mark('M1 / 24 real seats, power filter and booking');
  await test(page.locator('button.seat')).toHaveCount(24);
  await bothSizes(true);
  const power = page.getByRole('switch', { name: '仅显示带插座的座位' });
  await power.click();
  await test(page.locator('button.seat:enabled')).toHaveCount(16);
  await button(/^预约 .* A01 号座位/).click();
  await noHorizontalOverflow(page);
  const reservation = await confirm('/reservations', [201]);
  verify(reservation.status === 'RESERVED' && reservation.seatCode === 'A01' && reservation.roomId);
  const booking = card(reservation.id);
  await test(booking.getByText('待签到', { exact: true })).toBeVisible();
  await test(button('立即签到', booking)).toHaveCount(0);
  const restricted = await context.request.get('/api/v1/rooms/' + reservation.roomId + '/display-code');
  verify(restricted.status() === 403);
  await restricted.dispose();
  await bothSizes();
  mark('M1 / clock and protected display');
  const advanced = await submit('/auth/time', button('推进到', booking));
  verify(Date.parse(advanced.time) === Date.parse(reservation.startAt));
  await test(button('立即签到', booking)).toBeVisible();
  await change('查看签到屏', 'ROOM_ADMIN', booking);
  await test(page.locator('.display-code')).toBeVisible();
  await bothSizes(true);
  // No screenshots, reports, traces, URL parameters or assertion arguments contain this value.
  let code = await page.locator('.display-code').evaluate((el) => el.textContent.trim());
  verify(/^[A-Z0-9]{8,32}$/.test(code));
  await change('切回学生签到', 'STUDENT', page);
  await test(button('立即签到', drawer(page))).toBeVisible();
  await test(page.locator('.display-code')).toHaveCount(0);
  await button('立即签到', drawer(page)).click();
  await field('教室当日签到码').evaluate((el, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, code);
  code = undefined;
  const checked = await confirm('/reservations/' + reservation.id + '/check-in');
  verify(checked.status === 'CHECKED_IN');
  await test(drawer(page).getByText('使用中', { exact: true })).toBeVisible();
  await noHorizontalOverflow(page);
  await button('去申请整间教室', drawer(page)).click();

  mark('RBAC / student lacks application rights, administrator grants them');
  await test(button('切换到管理员开通资格')).toBeVisible();
  verify(!(await get('/auth/me')).permissions.includes('room_application:create'));
  await test(button('申请教室')).toHaveCount(0);
  const refusal = page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/availability/rooms');
  await button('查询整室空闲').click();
  verify((await refusal).status() === 403);
  await test(page.getByText('当前身份无权查询整室，未创建申请')).toBeVisible();
  await change('切换到管理员开通资格', 'SYSTEM_ADMIN', page);
  await button('开通整室申请资格').click();
  await test(button('保存授权', modal(page))).toBeEnabled();
  await bothSizes();
  await submit('/users/' + student.id + '/role-bindings', button('保存授权', modal(page)), [200], 'PUT');
  await change('切回学生申请教室', 'STUDENT', page);
  verify((await get('/auth/me')).permissions.includes('room_application:create'));
  await button('申请教室').click();
  await button('查询可申请教室', drawer(page)).click();
  await button('选择教室', drawer(page)).first().click();
  await field('用途标题').fill('读书会交流');
  await field('用途说明').fill('十人读书会，分组交流读书笔记。');
  await bothSizes();
  const app = await confirm('/room-applications', [201]);
  verify(app.status === 'PENDING' && app.currentStep === 1 && app.roomId === reservation.roomId);
  const appPath = '/room-applications/' + app.id;
  const studentView = '/applications?id=' + app.id;
  const gridPath =
    '/rooms/' +
    app.roomId +
    '/availability?' +
    new URLSearchParams({ startAt: app.startAt, endAt: app.endAt });
  const freeSeats = async () => (await get(gridPath)).seats.filter((s) => s.available).length;
  verify((await freeSeats()) === 24);
  await test(drawer(page).getByRole('heading', { name: '读书会交流' })).toBeVisible();
  await test(button('通过院系审批', drawer(page))).toHaveCount(0);

  mark('M2 / two distinct reviewers and atomic whole-room occupation');
  await change('切换到院系审批员', 'DEPT_APPROVER');
  await button('通过院系审批', drawer(page)).click();
  await field('审批意见（选填）').fill('同意开展活动');
  const first = await confirm(appPath + '/decisions');
  verify(first.status === 'PENDING' && first.currentStep === 2 && !first.allowedActions.includes('approve'));
  await test(button('切换到教室审批员', drawer(page))).toBeVisible();
  await test(button('通过教室审批', drawer(page))).toHaveCount(0);
  await change('切换到教室审批员', 'SPACE_APPROVER');
  await button('通过教室审批', drawer(page)).click();
  await field('审批意见（选填）').fill('请按时归还教室');
  const second = await confirm(appPath + '/decisions');
  verify(
    second.status === 'APPROVED' &&
      second.actions.length === 2 &&
      second.actions[0].actorId !== second.actions[1].actorId
  );
  await change('切回申请人查看结果', 'STUDENT');
  await test(drawer(page).getByText('已批准', { exact: true })).toBeVisible();
  verify((await freeSeats()) === 0);
  await bothSizes(true);
  await button('查看座位占用', drawer(page)).click();
  await test(page.locator('button.seat:disabled')).toHaveCount(24);
  await noHorizontalOverflow(page);
  await page.goto(studentView);
  await button('前往报修', drawer(page)).click();

  mark('M3 / report and dispatch');
  await button('上报故障').click();
  await field('哪里出了问题').fill('靠窗插座故障');
  await field('问题描述').fill('第一排靠窗插座无法供电。');
  await noHorizontalOverflow(page);
  const ticket = await confirm('/repairs', [201]);
  verify(ticket.status === 'SUBMITTED' && ticket.roomId === app.roomId);
  const repair = '/repairs/' + ticket.id;
  await change('切换到物业调度员', 'PROPERTY_DISPATCHER');
  await button('分配维修人员', drawer(page)).click();
  await selectFirst(page, '维修人员');
  const assignment = await confirm(repair + '/assign');
  verify(
    assignment.status === 'ASSIGNED' && assignment.assignedTo === roster.find((p) => p.code === 'REPAIRER').id
  );
  await change('切换到维修人员', 'REPAIRER');
  await button('开始维修', drawer(page)).click();
  const blocking = await confirm(repair + '/start', [202]);
  verify(blocking.status === 'BLOCK_PENDING');
  await test(button('提交完工', drawer(page))).toBeVisible({ timeout: 60000 });
  await bothSizes();

  mark('M3 / repair, independent acceptance, release and rating');
  await button('提交完工', drawer(page)).click();
  await field('维修处理情况').fill('已修复并完成通电测试。');
  const done = await confirm(repair + '/complete');
  verify(done.status === 'AWAITING_ACCEPTANCE' && !done.allowedActions.includes('accept'));
  await change('切回报修人验收', 'STUDENT');
  await test(button('验收通过', drawer(page))).toBeVisible();
  verify((await freeSeats()) === 0);
  const affectedBooking = await get('/reservations/' + reservation.id);
  const affectedRoom = await get(appPath);
  verify(
    affectedBooking.status === 'INTERRUPTED' &&
      affectedRoom.status === 'CANCELLED' &&
      affectedRoom.cancelReason === 'MAINTENANCE'
  );
  await button('验收通过', drawer(page)).click();
  const releasing = await confirm(repair + '/acceptance', [202]);
  verify(releasing.status === 'RELEASE_PENDING');
  await test(button('评价维修', drawer(page))).toBeVisible({ timeout: 60000 });
  verify((await freeSeats()) === 24);
  await button('评价维修', drawer(page)).click();
  await field('满意度').click();
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: '5 分' })
    .click();
  const rated = await confirm(repair + '/rating', [201]);
  verify(rated.status === 'CLOSED' && rated.rating.score === 5 && !rated.allowedActions.includes('rate'));
  await test(drawer(page).getByText('★★★★★', { exact: true })).toBeVisible();
  await bothSizes();
  verify(
    (await get(appPath)).status === 'CANCELLED' &&
      (await get('/reservations/' + reservation.id)).status === 'INTERRUPTED'
  );
  verify((await get('/violations')).total === 0);
  await change('前往人员与权限', 'SYSTEM_ADMIN');
  await test(page.getByRole('heading', { name: '账号与授权' })).toBeVisible();
  verify(!runtimeErrors);
}

try {
  await run();
} catch (error) {
  // Playwright diagnostics may contain page text, inputs and cookies. Never dump them.
  const lines = error?.stack?.match(/classroom\.mjs:\d+:\d+/g)?.join(' ') || '';
  console.error(
    'FAILED:',
    step,
    lines,
    httpFailure ? 'HTTP ' + httpFailure : '',
    runtimeErrors ? 'browser errors ' + runtimeErrors : ''
  );
  process.exitCode = 1;
} finally {
  if (browser)
    try {
      await browser.close();
    } catch {
      console.error('Browser cleanup failed');
      process.exitCode = 1;
    }
  if (approved) {
    try {
      device(approved, true);
    } catch {
      console.error('Device revocation failed');
      process.exitCode = 1;
    }
  }
}
if (!process.exitCode)
  console.log('PASS classroom desktop + 375 px: M1, RBAC, M2, M3 and cross-module state');
