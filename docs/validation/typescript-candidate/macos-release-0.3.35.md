# macOS 0.3.35 发布验收

本次只发布 macOS 13.5 及以上 Apple Silicon 的 DMG、ZIP 和两份 SHA-256。正式版基线为 7f2f156c，集成基线为 0916caf1，包含 [#364](https://github.com/Clean-Lakes/Lake/pull/364) 的通知改动。未经合并的日常 Dev 代码和 Windows 安装包不在发布范围内。

## 候选验证

在 macOS arm64 上，从干净的 `d4e558b5104830d77dafc5ef2cec11ddc7a62f22` 构建 0.3.35。后续说明和验证记录通过同一准备 PR 提交。最终集成提交的精确 SHA、签名包复验和 GitHub 检查结果以本次 develop 到 master 的发布 PR 为准。

| 检查 | 结果 |
| --- | --- |
| 前端 | 类型检查、构建和 1,196 项测试通过 |
| TypeScript | 类型检查、打包通过，源码测试 414 项通过，4 项条件跳过 |
| 原生客户端 | LakeUpdateTests、LakeWindowTests、10 项安装器测试和 8 项发布脚本测试通过 |
| 工程约束 | ADK 边界、分支规则、Dev 隔离和记忆兼容工具测试通过 |
| 生成的 Dev 包 | `scripts/build_lake_desktop.sh --dev` 通过，深度签名和 ZIP、DMG 摘要核验通过。内核 SHA-256 为 `b0d0bd831da2737ec0e65693a5722db1b9e338ae9bb66dbae5b0961a1aef208c` |
| 隔离启动 | 使用独立临时用户目录的 .lake-dev 和动态回环端口，核对 TypeScript 内核、进程、数据路径、启动接口、工作台首页和通知初始游标。正常排空退出，未接触用户正在使用的应用数据 |

通知的展示逻辑及同群、跨群、历史卡片跳转见 [#364](https://github.com/Clean-Lakes/Lake/pull/364)。真实生产告警、第三方账号与用户业务环境不在自动测试范围。此前本机通知已交付通知中心，屏幕共享期间横幅被系统静默。

## 发布与回退

升级前备份原应用与用户数据，停止进行中的任务。内网群聊访问沿用项目权限，同一邀请链接下的同一来源 IP 共享访客会话。旧专员 HTTP MCP 邀请已失效。旧 Go 数据库保留，历史未知操作不重放。需要回退时正常停止新内核，保留新产生的数据和操作记录，核对数据库与权限记录兼容性后恢复匹配的应用和备份。不要用 Dev 数据覆盖正式环境。

生产合并必须保留 develop 祖先和候选文件树。使用干净的 master、原持久签名证书和正式发布脚本。核对稳定标签指向原生产合并提交，Release 目标为 master，上传文件与本地摘要一致。

## 2026-12-14 发布结果

- [#367](https://github.com/Clean-Lakes/Lake/pull/367) 修复分支来源检查触发方式。[分支来源校验](https://github.com/Clean-Lakes/Lake/actions/runs/49189146691) 与 [workbench](https://github.com/Clean-Lakes/Lake/actions/runs/49189146465) 在候选 `58684077fa0fac2180292f88ec6f332789de5d86` 上通过。此提交的签名 Dev 包还通过独立临时 Home 验证，内核 SHA-256 为 `a9b05deb29ea03d2a3a70b0a5a15c4e319a44889c89347545d64f1a49db4c019`。
- [#366](https://github.com/Clean-Lakes/Lake/pull/366) 的生产合并提交为 `9bbf0ba5f3e04d27a10ce266b78618f78f0b6cd4`，第二父提交为上述候选，文件树完全相同。干净的 master 上运行 `scripts/verify_lake_release.sh` 通过。TypeScript 源码 414 项通过、4 项跳过，运行时集成 426 项通过、9 项跳过，前端 1,196 项通过。Go 测试和 vet、Swift 更新及窗口测试、安装器 10 项测试均通过。
- [v0.3.35](https://github.com/Clean-Lakes/Lake/releases/tag/v0.3.35) 指向生产合并提交，发布目标为 master。正式 ZIP 内的应用通过深度签名校验，证书与公开的 v0.3.34 一致。DMG 验证通过。发布后重新下载 macOS arm64 的全部四个文件，SHA-256 及逐字节比对一致。此次没有安装或重启本机正式版。
- 非发布平台保留两项失败记录。[Windows ADK](https://github.com/Clean-Lakes/Lake/actions/runs/49189146471/job/151319918391) 的旧 Go 代码缺少 Chmod，[Windows 桌面测试](https://github.com/Clean-Lakes/Lake/actions/runs/49189146498/job/151319918610) 在 45 秒内未检测到可见的 WebView2 窗口。未分发 Windows 资产。
