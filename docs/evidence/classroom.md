# 课程专用版定点实测

2026-12-26，codex-lb 独立开发数据库，非生产。使用 PostgreSQL、真实 core 与 repair 服务，浏览器通过本机回环访问打包的页面。测试人员为自动化代理，以下结果不代表独立人工签署。新提交的集成、发布和生产结果另查对应 GitHub Actions。

| 需求 | 路径或命令 | 观察 |
| --- | --- | --- |
| REQ-D-01、REQ-D-07 | CourseAuthTest、CourseDevicesTest | 11 项通过。设备未核准时无法登录，撤销后两端均拒绝旧会话。 |
| REQ-M1-01～07、REQ-M2-01～05、REQ-M3-01～08、REQ-X-01～04 | [课堂主线](../../tests/browser/classroom.mjs) | 实际切换学生和授权屏幕，签到成功。先授权再申请，两人分级审批。复审后同一时段可选座位从 24 变成 0。维修验收后恢复为 24，已中断的预约没有违约，已取消申请没有复活。 |
| REQ-D-02～05、REQ-M1-07 | [权限回归](../../tests/browser/classroom-rbac.mjs) | 302 统计成功，303 与派单候选被拒。旧会话撤权后返回 401。 |
| REQ-D-06、REQ-M1-02～05、REQ-ENG-04 | [跨轮回归](../../tests/integration/classroom_rounds.py) | 重试不重复扣位，推进到开始前 15 分钟、开始后 10 分钟与 15 分钟，提醒和唯一违约符合预期。第二轮看不到旧单，能订同一教室、同一时段的同名座位。 |
| REQ-ENG-03、REQ-ENG-08 | 前端 typecheck、test、build，run_core_acceptance.py，run_core_contract.py | 前端 6 项通过，核心业务矩阵 16 项、HTTP 契约 5 项通过。旧初始化语句的唯一冲突目标已随轮次更新。 |

独立代理在 1366 宽桌面实际完成设备审批、预约和签到，375 像素下复核权限卡与人员切换。第一次试用在详情打开时误点背景的列表按钮，改用抽屉内的同名动作后通过。另一轮 1440 和 375 像素 Chromium 实测无横向溢出。未声称真实外部邮箱送达。

独立课堂脚本只接受专用测试安装。入口为 http://localhost:19388，数据库为本机 local PostgreSQL 里的 studyroom_qixue_01。先迁移、准备隔离名单并用运维工具激活，将 COURSE_TEST_PASSWORD_FILE 指向隔离测试密码文件，依次运行，不并发。请勿改为生产地址。

```sh
python3 tests/integration/classroom_rounds.py
node tests/browser/classroom.mjs
node tests/browser/classroom-rbac.mjs
```
