Lake v0.3.35 · macOS Apple Silicon

## 专员值守与通知

- 用自然语言告诉专员要关注什么，核对触发条件后开始本机值守。支持 Grafana 告警，以及通过 SSH 直连的 Linux 服务器的 CPU、内存和根分区使用率。
- 可指定群聊接收告警、排查报告和恢复提醒。值守卡片保留专员头衔，可以直接追问。专员头像显示执行进度和未读报告。
- 在应用菜单中打开「群聊通知 → 显示告警指标」，SSH 通知会显示触发读数和阈值，恢复时显示恢复读数。此选项默认关闭。Grafana 通知显示告警状态。点击值守通知可直接定位群里的对应卡片。

值守需要本机内核运行、网络可用。休眠或断网期间可能漏报。使用 Grafana 前，请确认告警接收地址可达。详见 [Grafana 接入](https://github.com/Clean-Lakes/Lake/blob/master/docs/grafana-event-receiver.md) 和 [SSH 值守](https://github.com/Clean-Lakes/Lake/blob/master/docs/ssh-duty.md)。

## 对话与资源

- 主对话和群聊可按目标分派任务，同一专员可并行处理多个任务。改进群聊切换、长对话滚动、执行进度和多专员总结，支持在简洁和详细报告之间切换。
- 可通过邀请链接让内网访客在浏览器中加入群聊。访客可通过专员使用项目已开放的资源，也可按项目权限管理资源目录。需审批的操作仍在 Lake 客户端确认。同一链接下，共用出口 IP 的访客共享会话，请只向可信人员分享链接。
- 在消息中引用已保存的 PostgreSQL 资源，可按权限查看表结构、数据和运行状态。新增、更新和删除数据需先确认。

## 兼容性变化

专员的局域网 HTTP MCP 服务已下线，原邀请链接及其兑换凭据失效。本机 MCP 客户端可改用 [stdio 接入](https://github.com/Clean-Lakes/Lake/blob/master/docs/lake-pilot.md)。本次仅发布 macOS 安装包。

## 已知范围

本版并非旧版功能完整替代：附件/图片、上下文压缩/回退、文件恢复、Kubernetes Agent 查询/操作工具、工作流运行与日程、完整安全管理/恢复、部分 Agent 的同轮补充消费确认及其他平台仍有未完成项。Kubernetes 连接配置和版本测试不代表 Agent 操作工具已经迁移。准确能力及分阶段证据见 [TypeScript 说明](https://github.com/Clean-Lakes/Lake/blob/master/runtime/typescript/README.md) 和 [等价矩阵](https://github.com/Clean-Lakes/Lake/blob/master/runtime/typescript/parity.json)。

经核实由 Lake 自动生成的旧资源清单会跟随当前项目目录更新。手动限定的资源范围、拒绝规则和操作确认要求继续生效。新版记忆积累和使用默认关闭，旧 Go Memory 不自动导入。失败和结果未知的历史操作不会自动重放。

## 升级与回退

要求 macOS 13.5+ 与 Apple Silicon（M 系列）。沿用 Lake Local Development Code Signing 持久证书；尚未使用 Apple Developer ID 公证。

升级前结束当前操作并备份自己的 Lake Home。安装器正常退出旧后端，在准确生产 Home/data 以不启动任务的模式准备独立 TS 数据库；准备失败或新 UI 未在限定时间就绪时恢复旧应用。原 Go 数据库不改写，未知操作不重放。正式版与 Dev 的 Home、凭据和运行内核继续隔离。

需要回退时先正常停止当前内核，再使用备份的兼容旧应用；保留安全与历史操作记录，不混用 Dev 数据。TS 新会话不会反向同步到 Go；存在分支历史时应先核对，不能直接覆盖或盲目重迁。安全迁移已收尾的数据不能降到不支持该记录的版本。
