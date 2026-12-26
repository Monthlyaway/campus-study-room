// Serial localhost verification after the classroom business walkthrough.
// COURSE_TEST_PASSWORD_FILE points to a private file. Keep existing round data.
import { chromium, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { modal, enterPassword, noHorizontalOverflow, watchRuntime } from './helpers.mjs';

const origin = 'http://localhost:19388';
const desktop = { width: 1440, height: 960 };
const phone = { width: 375, height: 812 };
const test = expect.configure({ timeout: 15000 });
const authorized = [];
const pages = [];
let step = 'start';
let browser;
let lastStatus = 0;
let undoGrant;
const mark = (name) => {
  step = name;
  lastStatus = 0;
  console.log('Checking', name);
};
function verify(ok) {
  if (!ok) throw new Error('RBAC acceptance failed');
}

// Approve only the new localhost instance requested by this browser, then revoke it.
function authorize(code, revoke = false) {
  verify(/^[0-9A-F]{10}$/.test(code));
  const change = revoke
    ? 'revoked_at=statement_timestamp()'
    : "approved_at=statement_timestamp(), expires_at=statement_timestamp()+interval '20 minutes'";
  const filter = revoke
    ? 'approved_at is not null'
    : "approved_at is null and requested_at>statement_timestamp()-interval '10 minutes'";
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
      input:
        'UPDATE core.course_device SET ' +
        change +
        " WHERE request_code='" +
        code +
        "' AND revoked_at IS NULL AND " +
        filter +
        ' RETURNING 1;\n',
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 10000,
    }
  );
  verify(output.trim() === '1');
}

const button = (root, name) => root.getByRole('button', { name });
async function click(page, root, name, method, path, status = 200) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => {
      const url = new URL(r.url());
      return url.origin === origin && url.pathname === '/api/v1' + path && r.request().method() === method;
    }),
    button(root, name).click(),
  ]);
  lastStatus = response.status();
  verify(lastStatus === status);
  // The switch immediately navigates. Verify the live new session after navigation.
  if (path === '/auth/switch') return;
  return (await response.json()).data;
}

async function get(page, path, status = 200) {
  const response = await page.context().request.get('/api/v1' + path);
  lastStatus = response.status();
  verify(lastStatus === status && new URL(response.url()).origin === origin);
  if (status === 200) return (await response.json()).data;
}

async function mutate(page, method, path, data) {
  const csrf = await get(page, '/auth/csrf');
  const response = await page.context().request.fetch('/api/v1' + path, {
    method,
    data,
    headers: { 'Idempotency-Key': randomUUID(), 'X-CSRF-TOKEN': csrf.csrfToken },
  });
  verify(response.ok());
}

async function enroll() {
  const context = await browser.newContext({
    baseURL: origin,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    viewport: desktop,
  });
  const page = await context.newPage();
  pages.push(page);
  watchRuntime(page);
  page.setDefaultTimeout(20000);
  await page.goto('/');
  verify(new URL(page.url()).origin === origin);
  const before = await get(page, '/auth/course');
  verify(before.enabled && !before.authorized && !before.people.length);
  const registration = await click(page, page, '申请设备授权', 'POST', '/auth/device');
  authorize(registration.code);
  authorized.push(registration.code);
  await page.reload();
  const state = await get(page, '/auth/course');
  verify(state.authorized);
  const student = state.people.find((p) => p.code === 'STUDENT');
  const secret = readFileSync(process.env.COURSE_TEST_PASSWORD_FILE, 'utf8').trim();
  verify(secret && student);
  await enterPassword(page, secret);
  await click(page, page, '继续上次', 'POST', '/auth/login');
  await test(page.getByRole('link', { name: '查找空座' })).toBeVisible();
  verify((await get(page, '/auth/me')).userId === student.id);
  return { page, student };
}

async function sizes(page, stayMobile = false) {
  for (const viewport of [desktop, phone]) {
    await page.setViewportSize(viewport);
    await noHorizontalOverflow(page);
  }
  if (!stayMobile) await page.setViewportSize(desktop);
}

async function run() {
  verify(process.env.COURSE_TEST_PASSWORD_FILE && !process.env.DEBUG && !process.env.PWDEBUG);
  browser = await chromium.launch();
  mark('login on dedicated classroom');
  const { page, student } = await enroll();
  const before = await get(page, '/auth/me');
  verify(!before.permissions.includes('statistics:read'));
  mark('student to administrator, isolated user links');
  await click(page, page, '新建角色并授权', 'POST', '/auth/switch');
  await page.waitForURL('**/admin/roles?grant=STUDENT');
  const dialog = modal(page);
  await test(dialog).toContainText(student.name);
  const directory = await get(page, '/role-scope-rooms?size=100');
  const primary = directory.items.find((r) => r.code === '302');
  const outside = directory.items.find((r) => r.code === '303');
  verify(primary && outside);
  const readGrants = async () => {
    const users = await get(page, '/users?q=' + student.id);
    verify(users.items.length === 1 && users.items[0].id === student.id);
    return users.items[0].roleBindings;
  };
  const original = await readGrants();
  await page.goto('/admin/users?grant=STUDENT');
  await test(page.locator('.ant-table-row')).toHaveCount(1);
  await test(page.locator('.ant-table-row')).toContainText(student.name);
  await sizes(page, true);
  await button(page, '设置职责').click();
  await test(button(dialog, '保存授权')).toBeEnabled();
  await noHorizontalOverflow(page);
  await button(dialog, '返回账号列表').click();
  await test(dialog).toHaveCount(0);

  mark('draft statistics observer with one room, no authorization side effects');
  await page.goto('/admin/roles?grant=STUDENT');
  const name = '统计观察员 ' + randomUUID().slice(0, 6);
  await dialog.getByLabel('角色名称').fill(name);
  await test(button(dialog, '创建角色并授权')).toBeDisabled();
  await test(dialog.getByRole('checkbox', { name: '查看使用统计' })).toBeChecked();
  await dialog.getByLabel('选择教室', { exact: true }).click();
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: primary.name })
    .first()
    .click();
  await test(button(dialog, '创建角色并授权')).toBeEnabled();
  const checks = dialog.locator('.qx-room-check');
  await test(checks).toHaveCount(2);
  await test(checks.first()).toContainText(primary.name);
  await test(checks.first().locator('.qx-allow')).toHaveCount(1);
  await test(checks.first().locator('.qx-decision').filter({ hasText: '派发维修工单' })).toContainText(
    '拒绝'
  );
  await test(checks.last()).toContainText(outside.name);
  await test(checks.last().locator('.qx-allow')).toHaveCount(0);
  await sizes(page, true);
  verify((await readGrants()).length === original.length);
  mark('create and bind, check saved grants match preview');
  const role = await click(page, dialog, '创建角色并授权', 'POST', '/roles', 201);
  // A failed assertion must never leave this test's extra membership in the classroom.
  undoGrant = async () => {
    const current = await get(page, '/auth/me');
    if (!current.permissions.includes('role:manage')) {
      const round = await get(page, '/auth/course');
      await mutate(page, 'POST', '/auth/switch', { roundId: round.roundId, code: 'SYSTEM_ADMIN' });
    }
    const target = (await get(page, '/users?q=' + student.id)).items.find((u) => u.id === student.id);
    verify(target);
    if (target.roleBindings.some((b) => b.roleId === role.id)) {
      const bindings = target.roleBindings
        .filter((b) => b.roleId !== role.id)
        .map((b) => ({
          roleId: b.roleId,
          scopes: b.scopes.map(({ scopeType, roomId, departmentId }) => ({
            scopeType,
            roomId,
            departmentId,
          })),
        }));
      await mutate(page, 'PUT', '/users/' + student.id + '/role-bindings', {
        expectedVersion: target.version,
        bindings,
      });
    }
    const ours = (await get(page, '/roles')).items.find((r) => r.id === role.id);
    if (ours) await mutate(page, 'DELETE', '/roles/' + role.id, { expectedVersion: ours.version });
  };
  await page.waitForURL('**/admin/users?preview=' + student.id);
  await test(page.locator('.qx-bound')).toContainText(name);
  const changed = await readGrants();
  verify(changed.length === original.length + 1 && original.every((b) => changed.some((c) => b.id === c.id)));
  const addition = changed.find((g) => g.roleId === role.id);
  verify(addition.scopes.length === 1 && addition.scopes[0].roomId === primary.id);
  const actual = page.locator('.qx-room-check');
  await test(actual.first().locator('.qx-allow')).toHaveCount(1);
  await test(actual.last().locator('.qx-allow')).toHaveCount(0);
  await sizes(page);
  mark('test the actual student statistics request and repair dispatch boundary');
  const stats = '/statistics/usage';
  const statsResponse = (room) =>
    page.waitForResponse((r) => {
      const url = new URL(r.url());
      return url.pathname === '/api/v1' + stats && url.searchParams.get('roomId') === room.id;
    });
  const [allowed] = await Promise.all([
    statsResponse(primary),
    click(page, actual.first(), '查看' + primary.name + '统计', 'POST', '/auth/switch'),
  ]);
  verify(allowed.status() === 200 && Number.isFinite((await allowed.json()).data.reservationCount));
  const current = await get(page, '/auth/me');
  verify(current.userId === student.id && current.permissions.includes('statistics:read'));
  verify(before.permissions.every((p) => current.permissions.includes(p)));
  await get(page, '/repairs/assignable-workers?roomId=' + primary.id, 403);
  await test(page.locator('.metric-grid')).toBeVisible();
  await sizes(page, true);
  const [denied] = await Promise.all([statsResponse(outside), button(page, outside.name).click()]);
  verify(denied.status() === 403 && !(await denied.json()).data);
  await test(page.getByText('无权查看' + outside.name + '的使用统计')).toBeVisible();
  await test(page.locator('.metric-grid')).toHaveCount(0);
  await noHorizontalOverflow(page);
  await click(page, page, '返回管理员检查授权', 'POST', '/auth/switch');
  await page.waitForURL('**/admin/users?preview=' + student.id);
  mark('revoke grant with another student session still open');
  const { page: witness } = await enroll();
  verify((await get(witness, '/auth/me')).permissions.includes('statistics:read'));
  await button(page, '调整或撤销授权').click();
  const grant = dialog.locator('.qx-grant').filter({ hasText: name });
  await test(grant).toHaveCount(1);
  await grant.getByRole('button', { name: /移除第/ }).click();
  await test(button(dialog, '保存授权')).toBeEnabled();
  await test(dialog.locator('.qx-room-check .qx-allow')).toHaveCount(0);
  await sizes(page, true);
  await click(page, dialog, '保存授权', 'PUT', '/users/' + student.id + '/role-bindings');
  await test(dialog).toHaveCount(0);
  await get(witness, '/auth/me', 401);
  const after = await readGrants();
  verify(after.length === original.length && original.every((o) => after.some((a) => a.roleId === o.roleId)));
  await test(page.locator('.qx-bound')).not.toContainText(name);
  await test(page.locator('.qx-room-check .qx-allow')).toHaveCount(0);
  mark('disable detached role, return to student and confirm fresh denial');
  await page.goto('/admin/roles');
  const row = page.locator('.ant-table-row').filter({ hasText: name });
  await test(row).toContainText('0 人');
  await button(row, /^停\s*用$/).click();
  await click(page, dialog, '停用角色', 'DELETE', '/roles/' + role.id);
  undoGrant = undefined;
  await test(row).toHaveCount(0);
  await mutate(page, 'POST', '/auth/switch', {
    roundId: (await get(page, '/auth/course')).roundId,
    code: 'STUDENT',
  });
  verify(!(await get(page, '/auth/me')).permissions.includes('statistics:read'));
  await get(
    page,
    new URL(allowed.url()).pathname.replace('/api/v1', '') + new URL(allowed.url()).search,
    403
  );
  verify(pages.every((p) => !p.runtimeFailures.length));
}

try {
  await run();
} catch (error) {
  // Never emit Playwright's raw diagnostics or any application state.
  const lines = error?.stack?.match(/classroom-rbac\.mjs:\d+:\d+/g)?.join(' ') || '';
  console.error('FAILED:', step, lines, 'last HTTP status', lastStatus);
  process.exitCode = 1;
} finally {
  if (undoGrant)
    try {
      await undoGrant();
    } catch {
      console.error('Isolated grant cleanup failed');
      process.exitCode = 1;
    }
  if (browser)
    try {
      await browser.close();
    } catch {
      process.exitCode = 1;
    }
  for (const code of authorized) {
    try {
      authorize(code, true);
    } catch {
      console.error('Test device revocation failed');
      process.exitCode = 1;
    }
  }
}
if (!process.exitCode)
  console.log(
    'PASS classroom RBAC desktop and 375 px, 302 allowed, 303 and dispatch denied, revoked session rejected'
  );
