---
goal: Lake 全盘采用 affectUI 的界面改造方案
version: "1.1"
date_created: 2026-12-05
last_updated: 2026-12-05
status: Planned
tags: [design, affectui, agent, chat, desktop]
---

# Lake 全盘采用 affectUI 的界面改造方案

![Status: Planned](https://img.shields.io/badge/status-Planned-blue)

**先改群组回答。** 一条群消息发出后，Agent Router 显示 Super-agent 把它交给了谁，Agent Tree 从同一节点逐层展开实际参与的专员。读者可以沿树看分工，也可以直接读随后到达的回答。第一期随后在执行详情接入免费的 Tool Call Card。后续再扩展到待办和诊断。

本方案以 `develop@83e4bfacb94f055b371153e5fad6a15b496f55c8` 为代码基线。2026-12-05 的官网分类与已配置 MCP 均列出 **93 个 Agents 组件，1 个免费、92 个 Pro**。逐项核对了 MCP 文档中的用途、输入及交互，classic 与 clean 计作同一个组件。本机 skill 的目录有 87 项，另 6 项以在线文档补齐。聊天、反馈和整屏模板列在页面方案中，独立于这个计数。[官方 Agents 目录](https://www.affectui.com/category/agents) · [组件接入文档](https://www.affectui.com/docs/ai)

**从一个例子看最终体验。** 用户在运维群问「帮我查订单服务为什么变慢」。Super-agent 派给指标专员时，路由光点抵达第一个分支。如果指标专员又委派数据库专员，下一层才从指标专员下面展开。若两人由 Super-agent 分别派发，两人显示为同级。结论到达时，回复正文立即可读。点「执行过程」才看到「已读取指标」「日志查询失败」等可展开记录。若下一步需要用户选择资源，状态岛提示「需要你选择」并定位原问题；若下一步需要批准一条操作，原任务展示确切目标、命令和本次授权范围。用户离开后再打开历史任务，能看到当时收到的回执，失败的读取和后来成功的重试各有一行。这个例子描述目标交互，界面中的文字、数据和可执行动作都以该任务实际收到的事件为准。

## 1. Requirements & Constraints

### 每一块界面怎样变

| Lake 入口和用户问题 | 首选呈现 | 现有接线处与取舍 |
| --- | --- | --- |
| 主聊天、Pilot、专员频道和群聊：回复说了什么？ | 正文保持流式 Markdown。回复操作可试 **Message Actions**（Chat，免费）。有真实对象引用时沿用 **AI Answer**（Chat，Pro） | 从 `ReplyActions`、`AssistantMarkdown` 和 `SpecialistReplyFlow` 接。保留纯文本/Markdown 复制、按消息保存的反馈、真实朗读与时间。对象卡可打开对应资源；逐句引文需要可核验的原文片段才用 **Cited Answer**。 |
| 回复的「执行过程」：它到底查了什么？ | **Tool Call Card** 一行显示工具、动作、结果；展开看可复制的授权摘要。连续调用才分组，正文和报告保留原时间顺序 | 从 `ThinkingTimeline.ToolStep` 及其在 `SpecialistStepRecords` 的调用切入；保留打开检查器的入口、工具图标、目标与恢复说明。Mini Box、原始终端和终端会话有独立能力。 |
| 专员任务详情：现在到哪一步？ | 单专员用 **Agent Trail**；确有子专员时才在同一详情切到 **Agent Tree**。单根单步骤不额外画树 | 从 `TaskExecutionRecords`、`WorkerExecutionTree` 复用现有身份校验和按需加载。点节点看该步证据；模型返回的正文仅进入其所属消息。 |
| Lake Island、任务目录：哪件事需要我？ | 岛维持一个主状态，展开后列需答复和执行中的任务。**Running Now** 是展开列表的候选；**Agent Inbox** 是目录的候选。优先验证这两处的动作能否完全受宿主控制 | `WorkbenchIsland` 管位置、收展和焦点，`LakeIslandDrawer` 管入口，`PilotTaskDirectory` 管搜索、定位、归档语义和续问。已有入口继续打开原任务。较窄窗口切到单栏列表。 |
| 用户提问与危险操作：我这次同意的是什么？ | 一般单选可用 **Decision Card**；二选一待答可评估 **Decision Inbox**（Feedback，免费）；执行授权才用 **Approval Card**，资源权限申请另评 **Permission Request** | `LakeIslandQuestionCard` 与 `AgentQuestion` 提交原答复；多选、多题、跳过及 Pilot 选项预览继续走原表单。`OperationApproval` 保留风险、完整命令/SQL、目标复输与指纹。列表只定位原审批，历史回放只读。 |
| Pilot 派发与多专员协作：谁接手了什么？ | 群聊首轮试点把 **Agent Router + Agent Tree** 合成一个随回执展开的回答区域。单任务协作详情再考虑 **Collaboration Stream** 和 **Agent Handoff** | `AIPanel` 按群会话与原消息整理已确认的分派和专员答复，`ChatGroup` 管导航，`PilotSpecialistConversation` 保留对话归属。工作台的群聊、浏览器群聊及本地专员能力分别遵守自己的访问边界。 |
| 输入框、首次使用和设置：怎么开始下一步？ | 首次体验、动物思考动效、资源引用输入框和模型选择保留 Lake 的交互。**Chat Composer** 与 **Model Picker** 用作布局对照；普通无品牌等待位可单独比较免费的 **Thinking Loader** | `ComposerTextInput`、`ComposerSurface`、`ComposerModelSelect`、`AppSelect`、`ProviderIcon`、`AnimalThinkingBubble`。原生模型菜单和窗口框架由各平台负责。没有真实反馈改善的入口无需换件。 |
| Items、Memory、Security：它访问了哪里，记住了什么？ | 资产树打开真实资源；自然记忆可试 **Memory Panel** 并展示来源及可见范围；权限界面保留逐项策略。跨任务审阅可试 **Review Center**，先定位、后决定 | `ResourceTree`、`NaturalMemoryPreferences`、`ProjectMemoryGate`、`PermissionSettings` 和原操作审批。记忆自动形成与允许召回是两个开关。只有相应接口支持的变更才显示入口。 |
| 任务检查器、SRE 和工作流：谁最慢、哪次失败？ | 先按真实时序做 **Trace Waterfall**，明细量大再加 **Tool Calls Network**。有完整用量才加 **Token Budget**，有逐调用价格才评估 **Cost Waterfall** | 在 `SessionInspector`、`SREReport`、`Workflows` 按需加载。计划、实际尝试、报告和操作回执分别读取。排程组件留在候选表，现有手动工作流照常使用。 |

**已合入和在途的实现。** 状态岛第一响应、问题卡、专员思考动效和回复操作已在工作台使用。群组动效以 `develop@3588f17` 为集成基线，AI Answer Clean 也已合入，继续承载 Markdown、显式资源引用与消息操作。Router 与 Tree 共用群组执行提示的位置，回答正文随原消息立即呈现。实施第二期收件箱时应复核另一路在途的派发回执与待办抽屉。专员 Web 接入已移除，本方案的任务与协作读取当前宿主。[群组状态岛](https://github.com/Clean-Lakes/Lake/pull/340) · [已合入的 AI Answer](https://github.com/Clean-Lakes/Lake/pull/343) · [专员 Web 接入移除](https://github.com/Clean-Lakes/Lake/pull/341)

- **REQ-001**：每个操作只从所属项目、会话、任务和调用的既有记录派生；一次展开、刷新、断线重连或重复回执都保持稳定身份。同一身份下的阅读、详情和审阅共享事实来源。
- **SEC-001**：仅向卡片传入可在该身份下显示及复制的字段。折叠、CSS 隐藏和前端遮罩均无法替代宿主裁剪。特别核对浏览器群组访客的摘要投影与桌面专员的详情权限。
- **CON-001**：React 19.1、TypeScript 和 Vite 7 已满足组件运行条件。接入位置为 `web-agent` 的共享 React 工作台。macOS AppKit/WKWebView、Windows .NET/WebView2 的原生菜单、终端和窗口能力继续由平台宿主提供。
- **GUD-001**：全局优先 Clean。桌面窄至现有断点时，详情回到单栏；可折叠区域交还键盘焦点。一个区域只保留一个实时动效。繁忙、空、失败、离线、只读、已归档均有文字状态。
- **PAT-001**：组件仅负责呈现。数据由 `web-agent/shared` 的稳定契约进入现有展示层，回调沿当前任务路径交给宿主。库中演示数据、本地自动批准、自动重试、自动播放或乐观收起全部按下面的验收条件处理。

## 2. Implementation Steps

### 第一期 · 群组回答先展示路由，再逐层展开

群聊消息下方共用一个回答区域，直接呈现官网默认的 Clean 版 Agent Router 和 Agent Tree。保留示例里的请求卡、白底卡片、像素图标、蓝色连线、渐变接收光和分支展开，使用同一 Inter 字体。路由光抵达后，由 Agent Tree 从 Super-agent 根节点接着展开。派发和树共享受派者 ID，卡片内容随 Lake 本轮记录更新。[Agent Router 示例](https://www.affectui.com/components/agent-router) · [Agent Tree 示例](https://www.affectui.com/components/agent-tree)

| 何时 | 同一个回答区域怎样变 | 证据与边界 |
| --- | --- | --- |
| 宿主接纳这条群消息 | Agent Router 将请求卡放在 Super-agent 上方。进入路由态时，官方光点沿连线流入 Super-agent。 | 按项目、群会话及原消息标识本轮。路由图按已确认的派发展示专员。 |
| 宿主确认派发 | 光点从 Super-agent 抵达对应专员，专员卡亮起，任务落入队列。此时将对应分支交给 Agent Tree，由组件绘出连线并展开。 | 用该轮的持久派发回执与转发或接手记录关联受派者。Router 的每个 `to` 对应一次实际派发，缺失的置信度和候选分数留空。 |
| 确有后续委派 | 从已出现的父节点连向新子节点，随后显出专员名和这次任务的状态。新节点用稳定 ID 就地更新，保留用户手动折叠的分支。 | 只连同一任务内可见的 `SuperWorker.parentWorkerId`，或同一运行内可见的 `AgentRun.parentRunId`。缺少父记录时仍可阅读原回复，待来源和父节点核实后再连线。各派发根独立呈现；同时到达的同级可错峰入场。 |
| 首段公开回答、部分报告、失败或最终总结到达 | 正文立刻按原消息顺序呈现，已报告专员停止动效，其余专员保持各自真实状态。结束后自动收成可回看的摘要。用户已手动展开、折叠或正在树内用键盘阅读时，保留其选择和焦点。 | 不能为等动效而推迟首字。等待外部、待用户回答、失败和已停止分别呈现；授权操作仍定位原任务的审批。直接群回复没有分派回执时直接显示正文。 |

**替换位置。** 群聊的当前回答使用这一处派发/接手动效，同一事件不再另起会话等待气泡或在岛内重复播放派发动画。Lake Island 继续提供任务定位和待处理入口；用户消息、Markdown 正文、附件、真实工具结果及审批各自保有可达位置。普通主聊天、单人专员频道和旁边的群导航使用原来的展示规则。

**历史与可访问性。** 默认只为当前正在看的群聊中、新收到的事实做一次入场。初次打开历史、刷新、切群再返回或重连补帧时直接呈现已知结构；后续新节点可继续展开。减少动态效果时直接呈现相同层级、状态和正文；窄窗使用纵向缩进。键盘可收展已有分支，更新保留焦点和用户阅读位置。读屏仅播报实际的派发、状态或新回答，连接线和光点属于装饰。

**访客展示。** `BrowserGroupWorker` 当前未提供父关系。浏览器群聊只按该轮的公开成员、轮次和回复展示参与者，能核实的派发才连线。不可见的父子关系、内部会话 ID、路由理由和私有工具参数均不进入访客数据。断线时保留最后已知事实并停止动效。

- **GOAL-004**：用户看同一条群消息时能说出「派给了谁、谁又委派了谁、谁已经答复」，并能在第一段回答到达时立刻阅读。

| Task | Description | Completed | Date |
| --- | --- | --- | --- |
| TASK-012 | [群组归属投影](../web-agent/web/src/groupRoutingModel.ts) 归集当前群、原消息、已确认派发、真实专员轮次与子运行。[共同回答位置](../web-agent/web/src/GroupRoutingReply.tsx) 接入 [Agent Router Clean](../web-agent/web/src/components/ui/agent-router-clean.tsx) 与 [Agent Tree Clean](../web-agent/web/src/components/ui/agent-tree-clean.tsx)，由路由抵达事件接续树的原版动画。 | 已实现，待合入 | 2026-12-05 |
| TASK-013 | 分别核对 `browserGroupSnapshot.ts` 的公开字段和桌面授权视图。对当前、历史、断线、减少动态效果及群切换走同一份投影。通过 TEST-007 后，再把相同树的表达用于专员任务详情。 | 已验证共享 Web 界面，待合入 | 2026-12-05 |

### 第一期 · 执行详情中的工具调用

- **GOAL-001**：在群组回答试点后，另批交付「打开回复 → 展开一条工具调用 → 查看或复制安全摘要」，可独立验证与回退。

| Task | Description | Completed | Date |
| --- | --- | --- | --- |
| TASK-001 | 在 `web-agent/components.json` 合并已验证的 `@affectui` registry。基线缺少该配置和 `@/` 别名；规划让 `@/` 指向 `web-agent/web/src/`，同步 `web/tsconfig.json` 与 `web/vite.config.ts`，并用 CLI 预览目标落到 `web/src/components/ui`。用已忽略的本地环境或进程环境提供 registry token，先检查忽略规则。群组试点已从两份 Clean 源码提取路由光点与分支展开部件，并保留 Pro 声明；工具详情依照现有 pnpm 版本接入 `@affectui/tool-call-card-clean`，分别记录来源与许可证。 | 待实施 | — |
| TASK-002 | 在 `web/src/theme.css` 将 `--aui-ink/surface/border/primary/focus` 分别映射至 Lake 的 `--foreground/surface/border/primary/focus`，字体使用 `--font-ui`、`--font-mono`。保留 22/14/10px 的设置弹窗、面板、控件层级，按宿主设置卡片与嵌套弹层的半径；检查 clean 源文件实际读取的 token。可读性不达标时改用同主题合格前景。 | 待实施 | — |
| TASK-003 | 在 `web/src/ThinkingTimeline.tsx` 的 `ToolStep` 旁接小型展示适配，第一刀限定在一处专员执行详情。只将宿主确认的执行中、成功、失败投影为库支持的三种状态。待批准、待外部、未执行、撤销、结果未知、重试后恢复及缺字段旧记录显示原 Lake 行。首次接入隐藏重试。展开和剪贴板使用同一份脱敏摘要，保留原检查器入口。 | 待实施 | — |
| TASK-004 | 以真实调用 ID 对齐更新。组合连续工具调用时保留中间的文字和证据位置，同时核对主会话、Pilot、专员、SRE 及 `group-chat.html` 是否共享这段代码。按第 6 节完成验收后再扩大覆盖面。 | 待实施 | — |

### 第二期 · 步骤、任务和需要人处理的事

- **GOAL-002**：用户从状态岛进入一项任务，在同一份记录上看到当前步骤、分工和需要回答的问题。依赖第一期的样式和运行状态验收。

| Task | Description | Completed | Date |
| --- | --- | --- | --- |
| TASK-005 | 先把 `SpecialistStepRecords` 的公开步骤接到 Agent Trail。第二个独立 PR 再把 `WorkerExecutionTree` 中真实父子关系接到 Agent Tree；同一任务缺步骤或缺父节点时仍能阅读。保留查询来源任务的校验及读取失败重试。 | 待实施 | — |
| TASK-006 | 先复核在途收件箱，再对 `LakeIslandDrawer`、`LakeIslandQuestionCard`、`PilotTaskDirectory` 分别试 Running Now、Decision Card、Agent Inbox。一个位置只保留一个任务清单。待外部与需处理分开；两端同时回答、过期、失联、切换项目均按宿主回执更新。简单二选一可先试免费 Decision Inbox；它会自行显示确认并折叠，无法等回执时保留原交互。 | 待实施 | — |
| TASK-007 | 在 `OperationApproval` 对单笔授权做兼容验证。Approval Card 的默认长期允许、倒计时、卡片获得焦点时的快捷键均需核对；隐藏快捷键提示并不等于禁用响应。若现有组件接口无法保留完整命令、确认词、Esc、忙态和后端拒绝反馈，则继续使用 Lake 审批控件。Permission Request 只适用于宿主已支持的授权范围。 | 待实施 | — |
| TASK-008 | 将已确认且可见的 `SRETranscriptEntry` 按 `sequence` 投影到单任务 Collaboration Stream，可选的 Away Summary 读取同一会话已读游标。沿用已合入的 AI Answer；若做回复操作试点，显式列出可用动作、复用朗读和复制失败反馈，先验中文文案和历史反馈。 | 待实施 | — |

### 第三期 · 诊断、记忆和跨任务复盘

- **GOAL-003**：值班人员能从一项耗时、失败、记忆或派发结论回到其证据。该期按数据就绪程度分开实施，可独立停止在只读视图。

| Task | Description | Completed | Date |
| --- | --- | --- | --- |
| TASK-009 | 首选 `SessionInspector` 的单任务 Trace Waterfall，起止时间、跨度归属和毫秒换算经样本核对后再展示。工具调用表、按日工具活动和任务配额各用独立数据集；真实流转两端齐全时才启用交接、泳道和路由解释。 | 待实施 | — |
| TASK-010 | 在 `NaturalMemoryPreferences` 以现有作用域、来源可见性和 revision 试点 Memory Panel。用 `naturalMemoryApi.ts` 的已有遗忘/撤销接口做回写；无对应能力的编辑、全局切换和新增不露出。按 `ProjectMemoryGate` 的当前 schema 和启用状态降级。 | 待实施 | — |
| TASK-011 | 项目级 Agent Recap、Review Center 和安全统计按各自契约单独排期。先有已读游标、项目可见队列、审计计数和权限过滤，再做聚合。组件要求置信度/风险分级但宿主没有时，继续显示原列表。每次进详情重新验证当前权限。 | 待实施 | — |

### 几个容易接错的数据字段

| Lake 的事实 | 转成界面时怎样处理 |
| --- | --- |
| `AIView.cards`、`AICard`、`SREOperation` | 卡片 ID 和实际 call ID 分开保存并按已知关联去重。`SREOperation.preparedAt/dispatchedAt/finishedAt` 是不同事件。运行中有可用起点才显示准确计时；历史记录只有一个时间就显示该时刻。组件会从挂载时开始计时，历史行不能因此显示假时长。 |
| `SuperWorker.parentWorkerId`、`AgentRun.parentRunId`、`SuperTask.reportedOutcome` | 各自在自己的 ID 域连边，先限定项目、任务和轮次。多个顶层执行当作多个根。「部分完成的报告」保留原词；不能将其或历史未知状态映成一次成功执行。 |
| `AIQuestionRequest`、`AIApproval` | 回答问题按原请求和题目 ID 提交；批准操作带原审批 ID、指纹以及当前宿主要求的确认值。由宿主返回实际结果后刷新，拒绝不能解释成调用失败，授权通过也不能解释成操作已执行。 |
| `AIUsage.known/inputKnown/outputKnown`、`AIContextUsage`、`SRETask.tokenBudget` | 分开显示已知、估算与未知；任务预算与模型窗口是两个分母。父节点合计不能当独占开销再次相加。金额需同一价格版本和单位。 |
| `AgentEvidence`、自然记忆来源、Items 引用 | 打开的是原始证据、相应版本及当前可见范围。报告声称、观察所得和已验证结果分开。文件名、资源提及或消息链接可以做入口，逐句引文还需要原文位置和摘录。 |
| 已停止或只读的能力 | 项目定时任务已经退役；报告提交后不另设人工验收关卡。旧任务、旧审批和执行回执保持历史状态，恢复 UI 或重跑新请求都不能覆盖原调用。 |

## 3. Alternatives

- **ALT-001**：整页 `agent-chat`、`agent-run`、`app-shell` 可供比较区域布局。一次更换整屏会同时影响专员连续会话、终端、资源引用和原生桥接，试点成本集中在一个叶子组件更容易核对。
- **ALT-002**：纯免费路径先采用 Tool Call Card；Chat 分类的 Message Actions、Thinking Loader 和 Feedback 分类的 Decision Inbox 均可独立评估。现有执行树、状态岛和原审批足以完成核心流程，Pro 可按具体页面逐一决定。
- **ALT-003**：附录标为「储备」的效果只在相应证据或业务场景出现后重评；「暂缓」对应已退役功能、产品方向未覆盖或缺少必要运行模型。两类均不进入前三期承诺。

## 4. Dependencies

- **DEP-001**：将已配置的 `@affectui` 命名空间合并进项目配置，registry 地址为 `https://registry.collectui.pro/api/r/affectui/{name}.json`，请求头使用 `Bearer ${AFFECTUI_TOKEN}` 占位。密钥仅参与开发时取件；打包后的 Lake 直接使用随应用交付的组件源码。
- **DEP-002**：Lake 是公开源码仓库。免费项随源保留 MIT 声明；Pro 按所用席位和产品内分发条款保留原 Pro notice，并登记到第三方声明。本次查阅组件文档未验证团队 Pro 席位。官方更新记录已说明开源产品内使用 Pro 项的 notice 要求。[授权条款](https://www.affectui.com/license) · [官方更新记录](https://www.affectui.com/changelog)
- **DEP-003**：每项的状态、默认行为、中文文案、快捷键及可访问性均以实际安装的 clean 源文件复核，记录取件版本或内容摘要。若库不支持必需的受控行为，当前入口继续用 Lake 实现，再独立决定是否维护带声明的适配版本。

## 5. Files

以下路径均相对仓库根目录。执行按页面分 PR。群组首轮试点位于[共享会话记录](../web-agent/web/src/AIPanel.tsx)，引用[派发回执展示](../web-agent/web/src/routeDispatchPresentation.ts)和[访客群聊投影](../web-agent/web/src/browserGroupSnapshot.ts)。

- **FILE-001**：接入与主题从 [web-agent/package.json](../web-agent/package.json)、[TypeScript 配置](../web-agent/web/tsconfig.json)、[Vite 双入口](../web-agent/web/vite.config.ts)、[主题变量](../web-agent/web/src/theme.css) 开始；新增配置的计划路径为 `web-agent/components.json`。
- **FILE-002**：首期用 [ThinkingTimeline](../web-agent/web/src/ThinkingTimeline.tsx)、[专员步骤](../web-agent/web/src/SpecialistStepRecords.tsx)、[任务执行记录](../web-agent/web/src/TaskExecutionRecords.tsx) 核对共享调用点。
- **FILE-003**：协作与待办使用 [Lake Island](../web-agent/web/src/WorkbenchIsland.tsx)、[岛内问题卡](../web-agent/web/src/LakeIslandQuestionCard.tsx)、[Pilot 任务目录](../web-agent/web/src/PilotTaskDirectory.tsx)、[现有审批](../web-agent/web/src/OperationApproval.tsx)、[原始任务动作](../web-agent/web/src/SpecialistTaskControls.tsx)。
- **FILE-004**：数据以 [共享运行契约](../web-agent/shared/contracts.ts)、[专员步骤契约](../web-agent/shared/specialist-steps.ts)、[自然记忆接口](../web-agent/web/src/naturalMemoryApi.ts)、[浏览器群聊视图](../web-agent/web/src/browserGroupSnapshot.ts) 为准。跨界面复用已能表达事实的字段即可。

## 6. Testing

以下是实施时的验收条件。本方案交付时的实测范围是组件目录、组件文档与代码基线的交叉核对。

| 检查 | 通过条件 |
| --- | --- |
| TEST-001 · 一条真实执行 | 在隔离 Lake Dev 运行一次含工具的真实任务。点开一条记录能对应同一个调用和同一个结果；脱敏后的可见文字与复制内容一致。旧快照、重复事件、断线和重连不重复出行。 |
| TEST-002 · 操作与授权 | 覆盖同一审批重复点击、过期、另一窗口先作答、权限收回、后端拒绝和切换任务。Esc 关闭可关闭层，受保护操作仍需宿主规定的确认。历史页只读；浏览器群组访客拿不到桌面专用参数。 |
| TEST-003 · 聊天与键盘 | 中文输入法组字时 Enter 不误发；插入/删除 @引用后有可见光标并可续写。发送、粘贴、复制均不含 DOM 锚点；滚动阅读历史期间不被新输出拉到底。验证焦点返回、读屏名称与实际中文结果提示。 |
| TEST-004 · 视觉与负载 | Lake Dev 实看明暗主题、窄窗、宽窗、减少动态效果、长命令和长中文标签。焦点对比至少 3:1、正文至少 4.5:1。用同一历史样本比较改造前后的首次展开及重绘；折叠时不持续拉取明细，历史卡不运行计时器。 |
| TEST-005 · 工具链与双平台 | 在 `web-agent` 运行 `pnpm run check`、`pnpm run test:frontend`、`pnpm run build:web`。在受影响共享入口分别验证工作台和浏览器群聊。macOS 使用签名的 `scripts/build_lake_desktop.sh --dev --install` 与独立 Dev Home；Windows 使用共享 TS 与 WebView2 做实机冒烟。各 PR 记录平台、被测提交 SHA 和未覆盖项。 |
| TEST-006 · 诊断可信度 | 选含缺值、父子调用、重复回执和失败重试的样本，核对任务、资源、时间单位、归属与总数。总量可对账才展示拆分或金额；权限与来源变化后无法通过旧链接读到私有内容。 |
| TEST-007 · 群组路由与回答 | 对照官网 Clean 示例验证卡片尺寸、连线、渐变光和树的逐层展开。覆盖直接回答、单人派发、多人同时派发、真实两级委派、缺父或补父、回复先于派发记录及独立多根。重复事件不重复入场，快速结论不等动效。切群、断线恢复、历史、窄屏、键盘与减少动态效果均可读。桌面和旁听者分开检查，访客只显示可见参与者。 |

## 7. Risks & Assumptions

- **RISK-001**：部分组件会自行推进状态，例如 Agent Inbox 缺少动作处理时会本地变更任务，Decision Inbox 回答后会折叠。适配器必须能展示失败、冲突和忙态；做不到就回到已有控件。展示历史任务也要关闭默认的实时播放。
- **RISK-002**：项目部分前景色、嵌套圆角、浏览器与原生快捷键和组件默认值不同。以 Lake 的实际可读性和交互为验收；复制、菜单和审批热键无法准确本地化或隔离时，保留该项原控件。
- **RISK-003**：工具卡可成为日志、命令和参数的新显示面。验证前端收到的数据范围、复制结果、无障碍标签，不只看折叠截图。每批回退切回原渲染入口即可，原回执、记忆版本、审批及任务身份使用原存储。
- **ASSUMPTION-001**：这是一份规划。优先级依据现有数据是否足够、普通用户能否少做一次查找、问题是否可在一个独立 PR 中验证。没有实测使用频率或团队工期，阶段顺序不代表上线日期。

## 8. Related Specifications / Further Reading

- Lake 的 [UI 准则](../docs/ui-guidelines.md)、[架构所有权](../agent.md)、[Items / Security / Memory 协作](../docs/design/items-security-memory-integration.md)、[当前任务确认合同](../docs/security/task-confirmation.md) 和[历史调度说明](../docs/security/schedule-authority.md)。
- 平台验收遵循 [贡献指南](../CONTRIBUTING.md) 和[开发与发布流程](../docs/development-workflow.md)。每批针对 `develop`；验收与合并分别记录。
- affectUI 的 [Agents 分类](https://www.affectui.com/category/agents)、[Tool Call Card](https://www.affectui.com/components/tool-call-card)、[Agent Trail](https://www.affectui.com/components/agent-trail)、[Approval Card](https://www.affectui.com/components/approval-card)、[Trace Waterfall](https://www.affectui.com/components/trace-waterfall)。

### 附录 · 93 个 Agent 组件逐项取舍

每项按主用途列一次。第一期 3 项，第二期 8 项，第三期 10 项，储备 45 项，暂缓 27 项。第二、三期的条目是通过该阶段数据及交互验收后可选用的候选，表内写明各项门槛。

| 官方组件 | 权益 | 建议 | 在 Lake 的落点与采用条件 |
| --- | --- | --- | --- |
| [Agent Branches](https://www.affectui.com/components/agent-branches) | Pro | 储备 | 并行协作任务复盘可看谁从主任务分出、何时返回、主任务等待多久。需有分支和汇合事件、任务区间；运行时未报告的上下文容量不能用组件默认值填充。 |
| [Agent Checkpoints](https://www.affectui.com/components/agent-checkpoints) | Pro | 暂缓 | 任务复盘可展示从哪次尝试分支。交互回退须有检查点、父子尝试、幂等恢复与副作用核对。安全模块的停服备份不能充当聊天回退。 |
| [Agent Crew](https://www.affectui.com/components/agent-crew) | Pro | 储备 | 多专员长任务可用一组卡看当前工作、上下文和交接。只在同一任务已有上下级、交接回执和各专员可公开的活动时采用，避免与执行树并列。 |
| [Agent Cursors](https://www.affectui.com/components/agent-cursors) | Pro | 暂缓 | 多人或多专员共同编辑同一文档时，光标、建议和评论才有意义。先具备文档块、位置同步、建议版本与冲突处理。 |
| [Agent Finder](https://www.affectui.com/components/agent-finder) | Pro | 暂缓 | 把多层调用当作文件夹浏览。Lake 已有执行记录与工具详情，这种交互只留给明确需要逐层浏览的运行记录，并限制参数预览范围。 |
| [Agent Findings](https://www.affectui.com/components/agent-findings) | Pro | 储备 | 并行巡检可逐条展示发现并打开证据。需有稳定的发现 ID、来源专员、严重度和证据引用，报告正文只保留为正文。 |
| [Agent Flame Graph](https://www.affectui.com/components/agent-flame-graph) | Pro | 储备 | 性能诊断里定位耗时的嵌套调用。需补齐父子 span 及起止时间，各节点有同口径用量或费用后才能切换指标。 |
| [Agent Fleet](https://www.affectui.com/components/agent-fleet) | Pro | 储备 | 项目工作区有多个独立、同时进行的任务时，可用卡片打开各自运行树。按任务根去重，并保留专员目录的搜索、归档和续接。 |
| [Agent Graph](https://www.affectui.com/components/agent-graph) | Pro | 储备 | 诊断页可显示专员实际调用过哪些工具。用同一调用 ID 关联请求和回执，历史回放时抑制实时动画，权限范围单独读取。 |
| [Agent Handoff](https://www.affectui.com/components/agent-handoff) | Pro | 第三期 | 从 Pilot 派发或群组任务回执查看谁交给谁、传了哪些引用。由实际发送与接收记录配对，只有后端明确记录丢失原因时才标缺项。 |
| [Agent Inbox](https://www.affectui.com/components/agent-inbox) | Pro | 第二期 | 专员任务目录可试清爽列表。保留搜索、归档、续接和精确任务状态。等待外部与待人确认分开展示，逐项验证受控动作；无法避免本地模拟批准、拒绝、重试时沿用原列表。 |
| [Agent Issue Stack](https://www.affectui.com/components/agent-issue-stack) | Pro | 暂缓 | 自动轮播问题卡适合少量问题浏览。Lake 值班视图需要同时定位所有待处理任务，涉及处置的条目留在可检索的目录。 |
| [Agent Lanes](https://www.affectui.com/components/agent-lanes) | Pro | 储备 | 协作任务详情可按专员画并行时间线。确有起止时间才画持续区间，明确有交接回执才连线，审批跳回原任务。 |
| [Agent Ledger](https://www.affectui.com/components/agent-ledger) | Pro | 储备 | 资源变更记录可展示已脱敏的前后差异与原始回执。默认只读，逐类验证补偿操作、依赖和权限后开放撤销，未知结果保持待核实。 |
| [Agent Loop](https://www.affectui.com/components/agent-loop) | Pro | 储备 | 在固定顺序且会退回前一步的流程中展示返工原因、次数和产物。需要运行时显式记录回跳边，普通重试不足以证明流程回退。 |
| [Agent Metro Map](https://www.affectui.com/components/agent-metro-map) | Pro | 暂缓 | 多专员路线交汇图依赖稳定站点和可核验的交接。日常任务以步骤或树表达，避免在窄窗口再增加一套运行导航。 |
| [Agent Monitor](https://www.affectui.com/components/agent-monitor) | Pro | 储备 | 单专员详情可呈现当前行动、耗时、最近步骤。与步骤轨迹择一；暂停、恢复、费用和命令只在当前任务能提供对应能力或数据时显示。 |
| [Agent Org Chart](https://www.affectui.com/components/agent-org-chart) | Pro | 暂缓 | 团队管理可展示人的负责关系与升级路径。当前角色、群组参与者和运行时父子 worker 不能据此推定团队汇报关系。 |
| [Agent Overlap Map](https://www.affectui.com/components/agent-overlap-map) | Pro | 暂缓 | 跨人跨专员的工作冲突图需要多人身份、同一对象的并发写入与后端冲突判定；资源被共同读取不构成冲突。 |
| [Agent Plan](https://www.affectui.com/components/agent-plan) | Pro | 储备 | 任务计划可沿用稳定步骤 ID 和计划版本显示。可编辑草案、排序、运行与从某步重试要逐项绑定现有控制接口、revision 和依赖校验。 |
| [Agent Queue](https://www.affectui.com/components/agent-queue) | Pro | 储备 | 调度诊断里查看队列积压和工作槽。需真实排队、开始、结束和并发上限数据，聊天的待发送消息有独立语义。 |
| [Agent Recap](https://www.affectui.com/components/agent-recap) | Pro | 第三期 | 回到项目时汇总离开期间待响应、失败和完成的事件。先建立按用户与项目的查看游标、去重和历史读取；点击直达原任务。 |
| [Agent Router](https://www.affectui.com/components/agent-router) | Pro | 第一期 | 在群组回答区域与 Agent Tree 共用派发起点和受派节点，光点抵达后从同一处展开。用已确认的路由回执关联原消息、任务和接收者，置信度、备选得分、改派均需各自有真实来源。 |
| [Agent Sequence](https://www.affectui.com/components/agent-sequence) | Pro | 储备 | 调试一次运行中谁发起哪次工具调用、谁回复，用关联 ID 和顺序号对齐。并行框和重试框只从有依据的因果记录生成。 |
| [Agent State Machine](https://www.affectui.com/components/agent-state-machine) | Pro | 储备 | 任务诊断页可解释状态怎样转移和重复了几次。需带时间的转移历史；只有当前状态的旧任务继续显示普通状态标签。 |
| [Agent Steering](https://www.affectui.com/components/agent-steering) | Pro | 储备 | 执行中补充说明可在任务详情显示排队和被采纳的时点。需有指令、目标尝试、接收确认和取消语义；普通续聊另起回合。 |
| [Agent Time Split](https://www.affectui.com/components/agent-time-split) | Pro | 储备 | 统计单专员花在工作、工具和等待上的时长。约定互斥区间与统计窗口，重叠并行时间分别计量，缺报区间标未知。 |
| [Agent Timing](https://www.affectui.com/components/agent-timing) | Pro | 储备 | 调试多个专员谁先动、谁在等。每阶段需要开始、结束与参与者，组件单位为相对本轮开始的秒，需明确转换 Lake 时间戳。 |
| [Agent Trail](https://www.affectui.com/components/agent-trail) | Pro | 第二期 | 接专员详情“执行过程”及已公开的步骤、工具回执；按 taskId、rootTurnId 和 stepId 对齐。续接、断线及已归档的“上次运行中”要显示历史状态。 |
| [Agent Tree](https://www.affectui.com/components/agent-tree) | Pro | 第一期 | 紧接群组 Router 的派发，按真实父子关系逐层展开；同一运行内用稳定 ID 更新。独立根分开展示，等待外部不提示人工审批，缺失父节点与成本各自标未知或省略。 |
| [Agent Workbench](https://www.affectui.com/components/agent-workbench) | Pro | 暂缓 | 单请求全景能展示发起人、已附文件、获准工具和执行步骤。作为深度操作页的候选，等已有请求能关联到实际读到哪个文件再引入。 |
| [Approval Card](https://www.affectui.com/components/approval-card) | Pro | 第二期 | 在聊天中展示单笔操作的目标、风险和命令。复用原审批 ID、指纹和确认文字；关闭默认「总是允许」，处理快捷键，收到宿主回执后才收起。 |
| [Approval Gates](https://www.affectui.com/components/approval-gates) | Pro | 储备 | 同一运行有多笔审批时，在任务详情按发生顺序列出。需保存已决记录、关联阻塞步骤；编辑参数须重新产生提案和指纹。 |
| [Autonomy Dial](https://www.affectui.com/components/autonomy-dial) | Pro | 暂缓 | Lake 的文件、SQL、MCP、命令及资源范围可独立配置。三档滑杆会丢失组合，维持 PermissionSettings 的逐项设置。 |
| [Away Summary](https://www.affectui.com/components/away-summary) | Pro | 第二期 | 回到专员会话时，可显示上次已读之后的待答、失败和报告，用已读游标定位；有真实离开时间才显示时长，打开条目后再按既有规则标记。 |
| [Case Model](https://www.affectui.com/components/case-model) | Pro | 暂缓 | CMMN 个案图依赖入场条件、可选任务和里程碑。Lake 当前任务用计划、尝试和报告；组件还默认自动批准、循环演示。 |
| [Collaboration Stream](https://www.affectui.com/components/collaboration-stream) | Pro | 第二期 | 在 Pilot 协作详情呈现真实的角色发言与交接。用 transcript 的 id、sequence、roleId、toRoleId 与证据，不重复群聊输入框；仅可见参与者可读。 |
| [Commit Trail](https://www.affectui.com/components/commit-trail) | Pro | 储备 | 将来在代码仓库资源里查看单分支提交，需真实 SHA、作者、合并父子关系和可读仓库授权；工作文件变更记录无法直接提供这些字段。 |
| [Conflict Radar](https://www.affectui.com/components/conflict-radar) | Pro | 暂缓 | 需要存储每个专员的分支、文件级冲突和经授权的合并动作。现有共同任务的成员关系不足以确认 Git 冲突或执行合并。 |
| [Context Compaction](https://www.affectui.com/components/context-compaction) | Pro | 储备 | 上下文详情可呈现压缩前后；需运行时给出原条目 ID、token 数、摘要替换列表和状态。只有配额或历史摘要时继续显示当前摘要。 |
| [Context Map](https://www.affectui.com/components/context-map) | Pro | 储备 | 专员上下文诊断页可用面积展示系统、工具、文件和消息占用；上线条件是同一请求、同一模型的分项 token 及来源。 |
| [Context Window](https://www.affectui.com/components/context-window) | Pro | 储备 | 输入框保留现有容量环，详情获得分项后才用。明确容量来源、估算与未知，锁定不可删项，避免组件本地移除或模拟压缩。 |
| [Cost Waterfall](https://www.affectui.com/components/cost-waterfall) | Pro | 储备 | 在任务诊断里看哪次模型调用最贵。需要每次调用自身用量、模型和准确价格或账单；父节点会自行累加，只有整轮合计时仅显示合计。 |
| [Critical Path](https://www.affectui.com/components/critical-path) | Pro | 储备 | 针对 SRE 耗时分析，把真实的步骤依赖、开始时间和持续时长连起来。须区分计划依赖和实际等待，拖动假设不得修改真实任务。 |
| [Decision Card](https://www.affectui.com/components/decision-card) | Pro | 第二期 | 在聊天输入框上方承接简单单选或自行填写；经原会话并携原问题与题目 ID 回答，收到回执后收起。多选、多题、跳过和 Pilot 操作预览走既有问答。 |
| [Decision Loop](https://www.affectui.com/components/decision-loop) | Pro | 暂缓 | 诊断模型判断如何触发处置，需要每个候选评分、明确规则、已知结果和人工复核记录。前端阈值不能影响 Pilot 派单或 Security 决策。 |
| [Decision Pipeline](https://www.affectui.com/components/decision-pipeline) | Pro | 储备 | 对确实经过提取、检查、推断等模型调用的请求，诊断页可逐段查看输入输出。需逐段回执、耗时、费用与公开字段；关闭演示自动播放。 |
| [Decision Table](https://www.affectui.com/components/decision-table) | Pro | 暂缓 | 组件会在浏览器按 DMN 执行规则。若未来有规则解释页，只展示带版本的宿主决策；Lake Security 继续负责真实许可。 |
| [Decision Tree](https://www.affectui.com/components/decision-tree) | Pro | 储备 | Pilot 分支选项明确有后续问题、条件或影响时展示。选项须绑定 planRevisionId、stepId、attemptId 等原标识；选方向后仍走原操作审批。 |
| [Deep Research Progress](https://www.affectui.com/components/deep-research-progress) | Pro | 储备 | 专项调查报告若能实时提供来源 ID、章节 ID、二者关联和阅读状态，可展示证据如何进入章节。只有最终报告及证据编号时保留现有报告。 |
| [Delegate Board](https://www.affectui.com/components/delegate-board) | Pro | 暂缓 | 拖拽分派板依赖权限校验、幂等分派、排队时长和可验证估时。专员由 Pilot 或任务宿主分派，前端不可根据空闲时间自行改派。 |
| [Diff Timeline](https://www.affectui.com/components/diff-timeline) | Pro | 储备 | 在文件变更详情重看按时间发生的编辑。每次编辑需有时间、路径、行增删及可读差异；仅有聚合快照或部分记录时继续用 FileChanges。 |
| [Extraction Review](https://www.affectui.com/components/extraction-review) | Pro | 储备 | 资源导入或证据抽取可让用户逐字段核对原文、外部查询来源和纠错记录。需字段级来源和修正保存接口；写入记忆走 Lake Memory 已核准的流程。 |
| [Fallback Chain](https://www.affectui.com/components/fallback-chain) | Pro | 储备 | 模型诊断页可解释单次请求依次尝试了哪些模型；需实际尝试顺序、结果和原因，切换设置的历史无法充当回退链。 |
| [Fan-out Grid](https://www.affectui.com/components/fan-out-grid) | Pro | 储备 | 批量巡检有大量同类子任务时显示网格；按稳定子任务 ID 归集尝试，使用相对开始毫秒。暂停、待人工或部分完成要保留原语义，重试须后端允许。 |
| [Flow Builder](https://www.affectui.com/components/flow-builder) | Pro | 暂缓 | 仅适合未来可编辑的正式自动化流程。须先有条件分支协议、保存版本和经授权的测试运行；当前计划确认和已有工作流模板沿用原入口。 |
| [Guardrail Funnel](https://www.affectui.com/components/guardrail-funnel) | Pro | 第三期 | 安全审计视图可呈现同一时窗内各检查阶段的流入、拦截和脱敏样例。须先有可核对的计数，客户端只读，不传原始匹配文本。 |
| [Handoff Relay](https://www.affectui.com/components/handoff-relay) | Pro | 储备 | 顺序交接很多时可在运行详情回放。有明确发送方、接收方与相对时间才播放；并行事例看角色消息或泳道。 |
| [Handoff Swimlanes](https://www.affectui.com/components/handoff-swimlanes) | Pro | 第三期 | SRE 复盘按人、角色与工具展示真实交接。以任务/尝试和依赖 ID 连线，并行根明确给空依赖，防止组件按列表顺序补出不存在的因果关系。 |
| [Inline Diff](https://www.affectui.com/components/inline-diff) | Pro | 储备 | 用户审阅报告文稿的小幅文字改写时逐条接受；中文建议使用预分段差异，最终文本进入原保存流程。命令、配置及代码继续显示原行级差异。 |
| [Judge Bracket](https://www.affectui.com/components/judge-bracket) | Pro | 暂缓 | 对比实验需要成对候选、裁判、理由和胜者记录。普通重试、专员报告及部分完成结果均不具备竞赛语义。 |
| [Latency Range](https://www.affectui.com/components/latency-range) | Pro | 储备 | 在诊断页看同一指标按小时的 p50/p95 毫秒分布；需要足够样本、统一口径和真实目标，区分首字等待与整次回复耗时。 |
| [Memory Graph](https://www.affectui.com/components/memory-graph) | Pro | 储备 | 在 Memory 详情按已授权来源关联记忆与工具，需真实来源、作用域和稳定 ID；遗忘、停用和工具授权各走原所有者，按当前架构处理旧数据。 |
| [Memory Panel](https://www.affectui.com/components/memory-panel) | Pro | 第三期 | 在设置的自然记忆页按用户或项目分组。用自然记忆接口的来源可见性、版本号和变更 ID 处理遗忘与撤销。分别保留「自动形成」「允许召回」的开关语义，对无对应接口的新增、暂停或编辑裁掉控件。 |
| [Model Router](https://www.affectui.com/components/model-router) | Pro | 暂缓 | 网关策略需要按模型分流份额、实测 P95、价格和可部署的版本。Lake 的项目模型选择器只承诺选择现有模型，尚不足以支持这张策略卡。 |
| [Parallel Attempts](https://www.affectui.com/components/parallel-attempts) | Pro | 暂缓 | 适合同一目标并行竞赛、统一评分及择优。SRE 连续重试和专员分工保留各自的历史；等运行时记录独立候选、可比得分及采纳者再引入。 |
| [Permission Request](https://www.affectui.com/components/permission-request) | Pro | 第二期 | 用于单次资源访问申请。由 Lake Security 提供目标、范围和风险；仅提交现有接口可执行的决定，保留目标复输与指纹校验。后端只支持单次时，仅开放单次，已执行记录隐藏续期与撤销。 |
| [Petri Net](https://www.affectui.com/components/petri-net) | Pro | 暂缓 | 工作流需要显式库所、令牌和变迁条件才可用此图。当前计划已有步骤依赖关系，保持按步骤查看，避免模拟动画冒充真实执行。 |
| [Plan vs Actual](https://www.affectui.com/components/plan-vs-actual) | Pro | 储备 | SRE 复盘可用步骤 ID 关联计划版本与执行尝试；还需计划发布时冻结的预估时长及依赖，才可展示超时和预计完成。线上 MCP 已列出 Clean 变体。 |
| [Prompt History](https://www.affectui.com/components/prompt-history) | Pro | 暂缓 | 为有版本的对话展示改写提示后分出的回答。需要 turn 的父子关系、活动分支和持久化编辑语义，普通续聊与重复发送不能推断为新分支。 |
| [Rate Limit Planner](https://www.affectui.com/components/rate-limit-planner) | Pro | 暂缓 | 需要可调整的日调度、授权额度以及经实测校准的负载曲线。项目定时任务已经退役，保留历史记录，不添加拖拽排程。 |
| [Reasoning Summary](https://www.affectui.com/components/reasoning-summary) | Pro | 储备 | 在已完成的回复详情汇总可公开的执行阶段、模型与来源。各段需有真实起止和确切来源记录，仅有整轮起止时显示总耗时，省略分类占比。 |
| [Repo Map](https://www.affectui.com/components/repo-map) | Pro | 暂缓 | 面向代码仓的文件树面积与多代理编辑位置。Lake Items 资源类型多样，现有资源目录没有面向版本库的行数和实时编辑事件。 |
| [Rerank List](https://www.affectui.com/components/rerank-list) | Pro | 储备 | Memory 检索诊断可解释哪些候选进入上下文。只有真实产生候选相似度、重排分数和入选边界的检索器才接入，正文片段依可见范围截取。 |
| [Response Stream](https://www.affectui.com/components/response-stream) | Pro | 储备 | 可在纯文本回答试点，将同一消息的流式文本和终态作为受控输入；已有 Markdown、引用、附件与历史消息继续交给现有渲染。精确断点续写需运行时提供保证。 |
| [Review Center](https://www.affectui.com/components/review-center) | Pro | 第三期 | 适合跨任务集中审阅。只列当前项目可见的待办，每次决定回到来源会话验证原审批 ID 与指纹。危险目标复输、已过期申请、并发处理及决议后的可撤销性均沿用现有规则。 |
| [Rewind Branches](https://www.affectui.com/components/rewind-branches) | Pro | 暂缓 | 运行结束后复盘回退点和被放弃的后续尝试。需运行时保留原分支、父检查点、重试分支和时间线，不能用重发消息或恢复安全备份拼出轨迹。 |
| [Root Cause Tree](https://www.affectui.com/components/root-cause-tree) | Pro | 储备 | SRE 排障详情已有报告假设、事实及证据 ID。待记录显式父子因果关系和逐项验证结果后再画树，给用户区分「待验证」与「已证实」。 |
| [Run Controls](https://www.affectui.com/components/run-controls) | Pro | 储备 | 对照现有聊天输入区的发送、停止、队列及修订号。各执行器分别声明中断、重试或续写能力，保留资源引用、中文输入法、排队快捷键与草稿恢复。 |
| [Run Transit](https://www.affectui.com/components/run-transit) | Pro | 暂缓 | 需真实的进度、终点和预计到达时间。专员派发、等待外部结果或人工确认时通常只有状态，显示当前阶段即可。 |
| [Run Window](https://www.affectui.com/components/run-window) | Pro | 暂缓 | 拖动起止时刻表示执行窗口，需要调度写接口与资源时区。Lake 项目调度已退役，历史记录继续只读。 |
| [Running Now](https://www.affectui.com/components/running-now) | Pro | 第二期 | 用于现有工作台状态岛展开层，复用任务 ID、当前步骤和待人处理状态，点击回原任务。已有明确分母才展示进度，暂停或恢复若只能在组件内模拟，则保留原岛内行。 |
| [Scheduled Runs](https://www.affectui.com/components/scheduled-runs) | Pro | 暂缓 | 周视图以时段配额拆分及放置任务；项目调度、领取和投递均已退役。历史调度留作核对，保持手动工作流入口。 |
| [Source Map](https://www.affectui.com/components/source-map) | Pro | 储备 | 适合 Items 文档抽取复核。每个字段需绑定可见文档版本、原文片段及准确位置；无匹配明确标记，限制重复引文歧义。 |
| [Threat Model](https://www.affectui.com/components/threat-model) | Pro | 储备 | Security 的诊断视图可解释数据流、信任边界与脱敏位置。边与风险需来自经审查的实际数据流，「已修复」需由安全模块验证并写回。 |
| [Token Budget](https://www.affectui.com/components/token-budget) | Pro | 第三期 | 相同任务类型的历史运行对照真实固定配额。按已知用量口径取数，多个配额拆组、未知运行单列；上下文窗口容量、整项任务预算分别展示。 |
| [Token Flow](https://www.affectui.com/components/token-flow) | Pro | 储备 | 需要能对账的「输入来源 → 模型 → 结果」用量，金额还需价格版本。会话总量、缓存及委派汇总不足以拆出这些流向。 |
| [Tool Access Map](https://www.affectui.com/components/tool-access-map) | Pro | 储备 | 在专员能力详情对照有效授权工具和实际调用。目录可发现性与有效权限分开取数；初版只读，重放操作需作为新的受控调用。 |
| [Tool Activity](https://www.affectui.com/components/tool-activity) | Pro | 第三期 | 从项目可见事件按工具、日期与统一时区去重统计，显示采集覆盖范围。历史缺档单独标注，避免被读成当日零次。 |
| [Tool Call Card](https://www.affectui.com/components/tool-call-card) | 免费 | 第一期 | 先在专员或 SRE 执行详情用真实调用 ID、终态和已脱敏的目标摘要。参数、结果和复制共用安全投影；未知状态保留 Lake 原行。连续调用可折叠，首期关闭重试；后续若支持，另起新调用并重新校验权限。 |
| [Tool Calls Network](https://www.affectui.com/components/tool-calls-network) | Pro | 第三期 | 面向任务检查器的调用表，提供服务端裁剪、脱敏的请求和响应摘要。以独立调用 ID 关联重试，缺少分阶段耗时则省略细分。 |
| [Trace Waterfall](https://www.affectui.com/components/trace-waterfall) | Pro | 第三期 | 从真实 `AgentRun` 父子关系和操作起止构建检查器；换算成相对运行开始的毫秒。重试留独立条目，金额与令牌仅计节点独占值；缺失明细从图中省略。 |
| [Voice Session](https://www.affectui.com/components/voice-session) | Pro | 暂缓 | 实时双向通话需要麦克风与合成音轨、转写和说完到回应的时间戳。现有回复朗读只覆盖播放环节。 |
