# 本机智能体执行

2026-11-16 按用户要求采用 Tutti 的调用分层，将当前 Codex 外部执行从第三方 ACP 包装器迁移为官方 App Server。Lake 使用 TypeScript 独立实现该设计；没有移植 Tutti 的 Go 业务代码。2026-11-28 增加 Claude Code 的官方流式 CLI 和 Google Antigravity 的 ACP 连接。

```mermaid
flowchart TD
    Host[Lake Task / Worker / 专员对话] --> Service[LakeExternalAgents]
    Service --> Contract[AgentConnection / AgentActivity]
    Contract --> Codex[CodexAppServer]
    Contract --> Claude[Claude Code CLI]
    Contract --> Antigravity[Antigravity ACP]
    Codex --> Transport[JsonRpcProcess]
    Transport <-->|stdio NDJSON| Provider[codex app-server 0.170.0]
    Provider --> Bridge[本次执行的私有 MCP 桥]
    Claude --> Bridge
    Antigravity --> Bridge
    Bridge --> Executor[原 ToolExecutor / Pilot 权限 / 操作账本]
```

## 职责

| 层 | 实现 | 责任 |
| --- | --- | --- |
| 进程传输 | `runtime/typescript/acp/process.ts` | 无 Shell 的 argv 启动、cwd/env、按行 RPC、应答关联、有界消息与 stderr、请求取消/超时、进程组退出 |
| 协议适配 | `runtime/typescript/acp/codex-app-server.ts` | 初始化、线程创建/恢复、异步轮次、事件归一、停止和当前私有工具桥的传输批准 |
| 公共执行合同 | `runtime/typescript/acp/client.ts` | 提供商中立的生命周期与文本/工具/用量事件，不泄漏 Codex 协议帧给任务运行层 |
| Lake 宿主 | `runtime/typescript/acp/service.ts` | Task/Worker/对话身份、当前权限、配置 revision、幂等、持久运行、工具桥和真实业务报告 |
| 运行准备 | `registry.ts`、`codex-local.ts`、`codex-profile.ts` | 固定官方引擎、既有登录来源、模型覆盖、启动与线程配置 |

`acp/` 路径、`acpProfiles/acpProbes/acpRuns`、`kind: acp` 和 `codex-acp` 子类型保留为兼容标识；它们不表示当前 Codex 使用 ACP 协议。已移除 ACP SDK 依赖、第三方 codex-acp 安装、Shell 启动脚本以及适配器专用环境变量。

任务详情按运行来源显示执行器。新记录在官方 App Server 完成初始化后写入运行类型。对于旧 Codex 记录，Lake 只读核对项目 CLI 线程索引中的线程 ID、启动方和执行目录。三者匹配时显示“CLI”，无法确认来源时只显示 Agent 名称。

任务上下文使用 Worker 主执行的最近用量。升级后可从本机 Codex 原线程恢复旧任务的实际输入、窗口和时间。Lake 按项目线程索引核对会话身份、工作目录和执行时段内唯一的轮次，只保存用量元数据。旧原生 Worker 使用 SDK 归档中该独立会话最后的主轮输入量，窗口和时间随原记录可用性展示。

## 模型切换与任务上下文

排队任务开始和暂停任务恢复时，根据专员当前设置与项目有效的模型配置绑定一次执行。一次性任务明确指定的执行器和模型仍作为该任务的偏好。运行中的任务与当轮子任务使用已绑定的配置和模型，等待本轮确认也属于这次执行。登录、凭据、运行路径或启用状态变化仍按连接版本撤销执行资格。

刷新模型设置不改写运行记录。新一轮使用独立的模型会话和实测用量，之前的上下文用量可在任务详情展开查看。任务目标、已记录的操作和报告继续使用原任务身份。协作对话的收件人与模型在邀请时绑定。

## Codex 会话与轮次

每个运行独占一个进程。先发送 `initialize`，收到应答后发送 `initialized`；以 `thread/start` 创建任务线程，只有同一冻结执行身份下明确完成的运行才能使用 `thread/resume`。已有线程编号在持久运行中保存，不从模型参数接收。

`turn/start` 应答只确认本次 provider turn ID，随后等待对应 `turn/completed`。应答前到达的通知先有界缓存，确认后只处理同 thread/turn 的内容。外来线程、旧轮次、重复终态和终态之后的输出不进入新报告。恢复时的消息回放不重新投影，也不重放工具。只有具备准确累计用量基线时才发布本轮 token 差值，缺基线保留未知。

停止先撤销原工具执行资格，再请求 `turn/interrupt`；未确认轮次或停止无响应时仍有有界的进程树清理。RPC 或进程退出后不盲目创建新轮次；已派发且未收到明确终态的原运行继续为 unknown，不自动重放。

## Codex 工具和凭据

沿 Lake 已确认的本机登录合同，Codex 直接读取源 `CODEX_HOME`（默认 `~/.codex`）；Lake 不复制 auth.json，不更改用户 config.toml。SQLite、日志、模型目录和本次执行目录保留在当前 Lake Home 下。该准备策略与 Tutti 的私有 Home/凭据投影不同；本轮采用其调用分层，不改变已确认的凭据约定。

连接测试读取登录、配置和 App Server 返回的模型列表。右键项目侧栏中的专员头像，选择「模型配置」。弹窗左侧显示本机 Codex 的可选模型，右侧显示所选模型支持的思考强度。弹窗标明配置为项目共享，并提供连接刷新和运行路径设置。两项默认跟随本机 Codex。刷新或重新连接可再次读取目录。只配置了默认模型的服务也可使用该模型。任务开始时优先选用项目指定的模型，设为跟随时使用专员已有绑定或本机默认。连接测试不创建模型轮次，旧版失败记录会在读取就绪状态时自动重新验证。

执行进程使用与选中模型对应的静态目录。Lake 使用固定引擎的模型元数据或生成保守的元数据，结合启动和线程覆盖关闭原生业务工具、继承 MCP、hooks、notify 和递归。仅本次运行的 `lake` MCP 服务连接私有 Unix socket。App Server 的 MCP 工具批准使用 `mcpServer/elicitation/request`；form 请求可能不携带 MCP 调用 ID，因此适配器在准确 thread/turn/server 下消费一条已观察、在本次允许目录内且尚未消费的工具调用。通用表单、URL 请求、原生工具、未知服务器、外来轮次、重复申请和失效宿主均不获准。该批准只允许进入私有桥，真实 I/O 仍经过同一个 ToolExecutor；没有持久批准或全局自动批准。

## Claude Code 和 Google Antigravity

Claude Code 专员在普通任务中正常结束、有公开正文却没有调用 `work_finish` 时，Lake 允许自动补交一次。宿主先关闭原工具连接，再用原会话和 `--max-turns 1` 续接，新的 MCP 连接只提供 `work_finish`。这会额外使用一轮模型，耗时和用量计入原执行。无论完整报告或部分报告，都以宿主保存的提交回执为准。只有文字或进度勾选不算提交，补交失败时保留原文和暂停原因。

补交沿用当前专员、任务代次、授权及截止时间。等待补充、审批、未汇合的子任务、停止、超时和已提交的报告不触发补交。已有历史任务不补跑。

两者自动识别已安装的 CLI。Claude Code 默认让官方 CLI 复用用户登录，Lake 通过 `claude auth status` 核对登录，通过流式初始化读取模型。CLI 自己管理用户登录凭据，Lake 保存登录状态及账户标识的摘要。Google Antigravity 默认通过 `agy acp --login` 打开 Google 授权，授权码交回 agy，凭据由 agy 写入项目在 Lake Home 下的私有目录。随后使用同一凭据建立 ACP 探测会话，检测通过后一起更新连接版本和模型目录。授权取消或探测失败保留先前验证过的连接。

已有项目可继续使用保存在 Lake 私有目录中的 API Key。用 Anthropic API Key 时，Lake 从 Anthropic Models API 读取模型及支持的思考档位。Claude Code 本机登录由 CLI 初始化返回这些信息。Antigravity 在独立探测会话中读取模型和每个模型的思考选项。配置支持选择模型、思考档位或跟随默认值，Claude Code 也支持手动填写模型 ID。执行时将选定档位传给 Claude Code 的 `--effort`，或由 Antigravity ACP 在发送任务前确认会话配置。连接变更会使已冻结的项目执行版本失效。运行工作目录、工具连接和会话标识按执行上下文隔离。

Claude Code 的「自定义 API」支持兼容 Anthropic Messages 的第三方网关。Lake 按项目、规范化的基础地址和认证请求头保存独立凭据。启用后读取该地址的 `/v1/models`，再由用户选定默认模型或保存手填的模型 ID。模型列表不可用时，点击「检测连接」向 `/v1/messages` 发送一条短测试请求，验证通过后可以使用该模型。执行进程在 Bare 模式下使用指定地址和 Bearer Token 或 `x-api-key`，业务工具仍通过本轮的 Lake MCP。

| 执行器 | 支持版本及接口 | 本机执行约束 |
| --- | --- | --- |
| Claude Code | 2.1.286 或更新版本，`-p` 的 stream JSON | 本机登录和 API Key 都使用受限模式，关闭原生工具、通用配置和 hooks，显式传入本次 Lake MCP。API Key 路径额外启用 Bare 模式 |
| Google Antigravity | 1.5.18 或更新版本，`agy acp` | 使用 Google 授权或 Gemini API Key。独立主 Agent 配置排除原生命令、文件、网页和后台调度工具。使用本轮独立的 loopback MCP 端口和短时凭据，针对已观察且匹配的调用发放单次传输许可 |

两者复用 Task/Worker 身份、审批、终止和操作账本。模型选用、CLI 连接及传输许可各自校验。需要延续时使用相同执行上下文的会话标识，Antigravity 的续接依赖本机 CLI 声明 `session/resume`。无法实时确认消费的补充沿 Lake 的既有排队机制处理。

Claude Code 和 Antigravity 的专员任务在群聊、Pilot 对话和专员频道展示已公开的阶段说明与实际 Lake 工具调用。Lake 根据本轮 `TodoWrite` 成功返回的写入前后清单展示逐条待办变化。调用按原 Worker 和执行轮次更新，命令、待办和简短输出沿用脱敏规则，过程随报告保存。历史 Antigravity 报告可从属于同一轮的已存记录显示工具标题与状态。

Antigravity 的无编号文本流沿用同一条消息。Lake 接收正式报告后，将此前的阶段说明保留在执行过程中，结论随报告显示一次。历史报告读取时根据本轮提交前的说明识别重复追加的结论，保留原始执行记录。

支持待办的 Antigravity 任务会收到多步骤工作的 `TodoWrite` 调用示例，指引模型在主要检查前创建待办、在阶段变化时更新。单项查询可直接执行。当前轮收到的 ACP `plan` 清单按变化展示，公开阶段说明沿公开消息流进入执行过程。计划通知只投影进度，工具授权及任务完成仍沿原 Worker 流程。[ACP Agent Plan](https://agentclientprotocol.com/protocol/v1/agent-plan)

## 迁移与交付边界

profile 升级为 schema3，记录 `runtimeKind: codex-app-server`。schema1/schema2 迁移增加 revision，旧 Worker/run 和来源记录保持原样；新的配置不能静默续接旧执行。官方引擎 0.170.0 安装在现有 Lake Home 的运行时目录。固定引擎和模型目录纳入连接版本。

本机外部执行适配器的验证平台为 macOS。

## 参考

- [Tutti 固定版本](https://github.com/tutti-os/tutti/tree/207beeea554435618dffd3b579d0ffe112b065c4)：提供商定义、受管理进程、App Server 会话和活动归一分层。
- [Codex 0.170.0](https://github.com/openai/codex/tree/rust-v0.170.0) 提供固定 App Server 引擎及随附的模型元数据。
- [Claude Code Headless CLI](https://code.claude.com/docs/en/headless)、[Google Antigravity ACP](https://antigravity.google/docs/ide/extensions/acp/)、[Google Antigravity 自定义 Agent](https://antigravity.google/docs/subagents?tab=cli)。
- [当前任务报告合同](../security/task-confirmation.md)、[本机登录合同](../../plan/refactor-codex-local-login-1.md)、[迁移实施计划](../../plan/refactor-codex-app-server-1.md)。
