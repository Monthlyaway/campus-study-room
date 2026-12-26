# 课程专用实例运维

[交付实例](current-instance.md) · [单人演示](../user-guide/classroom.md) · [决策](../adr/0006-classroom.md)

## 给演示者授权

浏览器打开 HTTPS 入口，点「申请设备授权」。维护者核对该浏览器显示的申请码，在已部署版本的源码根目录执行以下命令。将 CODE 换成当前的 10 位申请码，申请十分钟后失效。

```sh
python3 scripts/course-device.py approve CODE --hours 8
python3 scripts/course-device.py list
```

授权最长 720 小时。页面自动刷新为身份选择。要取消某台设备的授权，使用列表里的设备 UUID。

```sh
python3 scripts/course-device.py revoke UUID
```

登录过期后选择同一个人并「继续上次」。浏览器无痕窗口、清理 Cookie 或换机器需要重新授权。若列表显示有效但页面仍要求授权，请确认地址、浏览器配置文件、Cookie 及安全连接。禁止把设备 Cookie、共用密码或签到码写入聊天记录、仓库或报告。

## 首次激活与回退

只用于已明确转为专用教学用途的本站。前置条件为已有 11 个课程账号、已完成备份与版本迁移、运行环境可用 Python 3 和 bcrypt、访问限制已在隔离环境验证。首次激活前核验三版本一致，暂停外部写入并确认没有未确认的维修投递。先预检，确认人员数量后在受控终端执行第二条，密码由交互输入。

```sh
python3 scripts/course-enroll.py --container studyroom-prod-postgres-1 --database studyroom
python3 scripts/course-enroll.py --container studyroom-prod-postgres-1 --database studyroom --activate
```

单独使用服务端部署锁，避免迁移、激活和备份并发。普通安装没有激活步骤。新课程身份共用指定课堂密码，凭据只在受控终端输入，逐账号独立编码。重复激活会中止。设备未批准时不返回人员列表，登录被拒绝。若申请页显示原账号表单，先核查版本和激活是否成功。

需要停止使用课程站点时先进入维护模式，暂停任务、排空在途请求、备份，撤销所有设备。由数据库维护者在单事务内独占本项目 advisory lock 80722026，将 session.business_context 的 round_id 切回全零 UUID、business_time 置空、revision 加一，清除失效的共享会话。确认原维护身份和旧系统访问策略后恢复入口。保留工作区与所有历史，不降级迁移。已激活后再次打开原轮必须由维护者核实并在维护窗口恢复对应轮次与时间，不重复执行首次激活。
