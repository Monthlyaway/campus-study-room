import { useEffect, useState } from "react";
import { Alert, Button, Form, Input, Select } from "antd";
import {
  ArrowRightOutlined,
  LockOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { clearCsrf, csrf } from "../services/api";
import {
  postApiV1AuthLogin,
  postApiV1AuthDevice,
} from "../services/generated/core/api/auth";
import { useCourse, roleTitle } from "../course";

export default function Login({ onLogin }: { onLogin: () => void }) {
  const c = useCourse();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [form] = Form.useForm();
  const request = async () => {
    setBusy(true);
    try {
      setCode((await postApiV1AuthDevice()).code);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!code || c.authorized) return;
    const timer = window.setInterval(c.refresh, 3500);
    return () => window.clearInterval(timer);
  }, [code, c.authorized]);
  const login = async (fresh: boolean) => {
    if (busy) return;
    const fields = await form.validateFields().catch(() => null);
    if (!fields) return;
    setBusy(true);
    setError("");
    try {
      await postApiV1AuthLogin(fields);
      clearCsrf();
      await csrf();
      if (c.active) {
        if (fresh) await c.start();
        else window.location.replace("/");
      } else onLogin();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="qx-entry">
      <section className="qx-cover">
        <div className="qx-wordmark">
          <img src="/favicon.svg" alt="" width="42" height="42" />
          栖学
        </div>
        <h1>
          留一方空间，
          <br />
          给专注的你。
        </h1>
      </section>
      <section className="qx-login">
        <div>
          <h2>
            {c.enabled && !c.authorized ? "授权这台设备" : "欢迎回到栖学"}
          </h2>
          {error && (
            <Alert className="error-box" title={error} type="error" showIcon />
          )}
          {c.enabled && !c.authorized ? (
            <div className="qx-approval">
              {code ? (
                <>
                  <p>请在 10 分钟内通过服务器核准申请码</p>
                  <output>{code}</output>
                  <Button block size="large" onClick={c.refresh}>
                    检查授权状态
                  </Button>
                  <Button type="link" onClick={request} loading={busy}>
                    重新申请
                  </Button>
                </>
              ) : (
                <>
                  <p>首次使用需授权浏览器。授权后即可选择身份登录。</p>
                  <Button
                    block
                    size="large"
                    type="primary"
                    loading={busy}
                    onClick={request}
                  >
                    申请设备授权
                  </Button>
                </>
              )}
            </div>
          ) : (
            <Form
              form={form}
              layout="vertical"
              requiredMark={false}
              onFinish={() => login(false)}
              disabled={busy || c.busy}
              initialValues={{ username: c.people[0]?.username }}
            >
              <Form.Item
                name="username"
                label={c.enabled ? "登录身份" : "账号"}
                rules={[{ required: true, message: "请选择或输入账号" }]}
              >
                {c.enabled ? (
                  <Select
                    size="large"
                    options={c.people.map((p) => ({
                      value: p.username,
                      label: p.name + "　" + roleTitle(p.code),
                    }))}
                  />
                ) : (
                  <Input
                    size="large"
                    prefix={<UserOutlined />}
                    autoComplete="username"
                    autoCapitalize="none"
                    maxLength={64}
                  />
                )}
              </Form.Item>
              <Form.Item
                name="password"
                label="密码"
                rules={[{ required: true, message: "请输入密码" }]}
              >
                <Input.Password
                  size="large"
                  prefix={<LockOutlined />}
                  autoComplete="current-password"
                />
              </Form.Item>
              <Button
                block
                htmlType="submit"
                size="large"
                type="primary"
                loading={busy}
              >
                {c.enabled ? "继续上次" : "登录"} <ArrowRightOutlined />
              </Button>
              {c.enabled && (
                <Button
                  className="qx-new"
                  block
                  size="large"
                  onClick={() => login(true)}
                >
                  开始新一轮
                </Button>
              )}
            </Form>
          )}
        </div>
      </section>
    </main>
  );
}
