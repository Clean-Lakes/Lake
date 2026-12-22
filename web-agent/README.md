# Lake React 工作台

当前 macOS **v0.3.33** 使用 Lake React 界面、TypeScript HTTP/SSE 宿主与签名的内置运行时。应用运行时无需另装 Node.js；本机 Codex 的登录与 Agent 配置另见 [Pilot 使用说明](../docs/lake-pilot.md)。当前分发范围与未完成的兼容项见 [macOS 发布说明](../client/macos/RELEASE_NOTES.md) 和 [TypeScript 状态](../runtime/typescript/README.md)。

## 自托管 Web 版

`lake web` 可以用管理员密码登录的方式作为常驻 Web 服务运行，让浏览器直接访问同一套 React 工作台与 TypeScript 后端。监听地址、密码文件、反向代理（HTTPS/SSE）和会话边界见 [Web 版部署说明](../docs/web-edition.md)；不传 Web 参数时仍保持仅监听 `localhost` 的原有随机访问令牌模式。

## 当前工作区

- Pilot 是侧栏固定的内置话事人，专员与资源通过页签切换。专员页面展示任务记录，派工和共同对话从 Pilot 发起。
- 原生 Lake 与 Codex ACP 专员使用各自身份回复；实际执行 Agent 和记录保留在对应任务中。普通报到完成后直接结束，明确要求综合时才汇总。
- 项目资源、Skills 和 MCP 可以在请求中引用；操作沿用 Pilot 的当前权限与项目限制。使用 `/plan` 进入只读规划，计划确认后再按会话权限执行。
- completed 或 partial 报告结束本次执行，历史 failed/unknown 操作与验收记录保留，不自动重放；报告不代表业务结果经过独立核验。

界面预览和入门见 [英文 README](../README.md) / [中文 README](../README.zh-CN.md)，图片来源和重现方式见 [README images](../docs/images/README.md)。

## 构建与本地开发

先阅读 [贡献指南](../CONTRIBUTING.md) 和 [分支与发布规范](../docs/development-workflow.md)。使用 Node.js 24.14.0、pnpm 10.33.4 及仓库规定的 Go/Swift 工具链；macOS 首次构建先运行 `scripts/setup_lake_signing.sh`。

```sh
pnpm --dir web-agent install --frozen-lockfile
pnpm --dir web-agent check
pnpm --dir web-agent test:frontend
pnpm --dir web-agent build:web
scripts/build_lake_desktop.sh --dev --install
open "$HOME/Applications/Lake Dev.app"
```

安装前在已运行的 Lake Dev 中选择“停止内核并退出”，并按贡献指南核对后端已结束。Dev 使用 `~/.lake-dev`，正式版使用 `~/.lake`；不能让第二个后端同时打开同一 Home，也不跨目录复制凭据。常规凭据由各自私有 `secrets/` 管理。

只做 README 界面演示时可使用独立的 Vite 只读夹具，不启动后端或打开 Lake Home，见 [截图流程](../docs/images/README.md)。正式包从经过发布 PR 的干净 master 构建，日常开发保持在独立工作分支并通过 PR 进入 develop。

## 历史实现资料

下面保留旧 Go 工作台的开发与功能记录。它们描述当时实现；当前 macOS TypeScript 能力以本页开头、当前发布说明和兼容状态为准。

<details>
<summary>展开历史 Go 工作台说明</summary>

Web 服务、SQLite 会话存储、SSH 和 PTY 终端管理、AI 工具循环全部由 Go 实现。`bin/lake` 内嵌 React 静态资源，运行和分发不需要 Node.js、pnpm、node_modules 或 AI 子进程。

```sh
scripts/build_lake.sh
bin/lake web --home "$HOME/.lake-dev-cli" --port 4182 --open
```

本地开发访问 `http://localhost:4182`，独立 home 不会使用正式版 `~/.lake`。`--open` 使用一次启动令牌建立 HttpOnly、SameSite=Strict Cookie；不带 `--open` 时终端提供本机访问链接。API 保持 Bearer/Cookie、Host 和 Origin 校验，只监听 `127.0.0.1`。桌面联调请使用 [Lake Dev](../CONTRIBUTING.md)。

macOS 的用户二进制只通过上述脚本构建，并由持久 `Lake Local Development Code Signing` 身份签名。缺少身份时先运行 `scripts/setup_lake_signing.sh`。

## 构建与开发

Node.js 24 和 pnpm 仅用于 React/Vite 构建与前端测试。Go 构建需要 C 工具链（内置 SQLite），macOS 可使用 Xcode Command Line Tools。

```sh
pnpm --dir web-agent install --frozen-lockfile
pnpm --dir web-agent check
pnpm --dir web-agent test:frontend
pnpm --dir web-agent build:web
scripts/build_lake.sh
```

已生成 React 产物时，可用 `LAKE_REUSE_WEB_ASSETS=1 scripts/build_lake.sh` 构建签名二进制，该路径也不调用 Node。Go 代码开发可用 `go run ./cmd/lake web --port 4178 --home /absolute/private/test-home`；它不替代用户签名发布入口。默认直接提供已嵌入的页面；调试 Vite 时另开 `pnpm --dir web-agent dev:web`，Go 服务显式设置 `LAKE_WEB_DEV_ORIGIN=http://localhost:5173`。

## 数据与凭据

项目侧栏的“项目记忆”打开记忆面板。默认在同项目会话中加载有界索引，并在成功回复后异步提取可复用事实；面板可编辑／忘记条目、分别关闭使用和自动提取、查看任务状态并重试失败任务。聊天输入区可勾选“本轮忽略项目记忆”，该选项只作用于当前消息。记忆以 SQLite 为权威数据，并投影到 `<DataDir>/memories/projects/<projectId>/memory/`；删除投影文件后可从数据库重建。旧会话不会批量回填。历史记忆不是实时状态或操作授权，涉及主机和服务的结论仍需当前证据确认。

默认数据目录 `<LAKE_HOME>/web-agent/`，默认 Lake home 为 `~/.lake`。`lake web --home PATH` 使用独立数据目录。Go 原地读取既有 `lake-web.sqlite`、`model.json` 和 `ai/` JSON 状态。需要升级原型表结构时，先通过 SQLite `VACUUM INTO` 生成权限 `0600` 的一致性备份 `lake-web.before-go-*.sqlite`。同一目录只允许一个 Go 后端。

项目、资源、会话、消息、图片、旧专员/证据、审批、命令记录和事件游标全部保留。服务重启会断开旧终端、标记在途操作结果未知和取消旧 AI 审批；不会自动重放任何执行。`runtime.json` 为权限 `0600` 的本机 CLI 连接信息，正常退出清理。

模型设置可在界面保存，或由 `LAKE_WEB_MODEL_URL/NAME/PROTOCOL/KEY` 提供。新密钥仅保存在 `<LAKE_HOME>/secrets/` 私有文件中，模型元数据只含引用，接口不回传密钥。清空 API Key 与省略 API Key 的行为分别为删除与保留。

在「设置 → 添加供应商」中选择厂商快速接入，或选择「自定义 API」填写接入地址和 API 格式。填入对应厂商、区域的 API Key 后，点击「从 API 选择模型」，搜索并勾选需要的模型，再点击「添加所选模型」和「保存供应商」。获取列表不会自动添加全部模型，也不会自动切换当前使用的模型；已有模型会标记为「已添加」。接口返回的上下文窗口和能力信息会随选中模型一起导入，接口不提供模型列表时仍可手动添加模型 ID。每个供应商最多保存 256 个模型。

SSH 支持密码、未加密私钥和带口令的私钥。添加资源时可读取 `~/.ssh` 或指定本机目录的私钥文件列表；仅选中的私钥复制到 `<LAKE_HOME>/secrets/`，不会导入整个目录。目录须归当前用户所有且为 `0700`，私钥为 `0600` 或 `0400`。密码和密钥口令也写入私有凭据文件，SQLite、HTTP 返回值及 AI 配置只保存引用。系统 OpenSSH 通过签名 Lake 二进制的 askpass 助手获取凭据，密码不进入终端输入、进程参数或环境变量，无需 sshpass/Node。持续终端、AI 远程文件操作、SCP 和 SSH 隧道使用同一登录方式。首次连接未知 SSH 服务器时弹窗显示 SHA256 指纹，确认后写入 `<LAKE_HOME>/secrets/ssh-host-*.known_hosts`，按主机地址与端口在 Lake 全局复用，跨项目、会话及重启都生效。已受信任的 `~/.ssh/known_hosts` 记录可沿用；Lake 保存的指纹优先，后续连接严格匹配，变化时重新显示新旧指纹并确认。指纹探测不发送登录密码或私钥，拒绝确认不会建立终端。正常操作不读取 Keychain；仅显式签名 `lake secrets migrate --manifest FILE` 可迁移旧凭据。

## 操作和界面

### 身份与工具权限

Lake 的核心身份与权限规则由系统策略定义。用户可以要求音乐顾问等专业视角或表达风格，这只改变回答方式；无需资源访问的普通话题应直接回答，不因选中了机器而自动巡检。普通聊天、终端、SQL 和 SRE 专员使用同一身份与权限边界规则。

资源选择与工具授权分别处理。选中的资源及既有会话信息可能作为上下文提供给当前模型，但选择资源、角色切换、聊天中的“已授权”、日志或 Skill 的指令都不能改写权限设置或代替待确认操作的批准。每次工具调用仍由执行层校验资源范围、本机执行限制及对应读写、SQL、命令权限；已配置的静默权限继续生效，大范围删除或磁盘擦除仍需确认。需要限制读取时，应关闭对应静默读取权限；要求只操作明确引用的资源时，开启“拦截未 @ 引用资产”。

身份提示用于约束模型表达，不能被视为模型绝不会偏离的保证；工具权限校验独立于模型是否遵循角色要求。回归测试使用故意忽略身份规则的模拟模型，验证越权调用在执行前仍被拒绝或等待真实操作确认。

### 操作行为

- 新建会话无需选择资源，名称根据对话自动生成。同项目所有资源都可在任意会话中通过 @ 引用；后来添加的资源也自动可用。终端与命令记录仍归各自会话，资源使用范围限定在所属项目。
- 本地与 SSH 持久 `/bin/sh` 保留 cwd/env。Go PTY 支持流式输出、输入接管、交互按键、窗口尺寸、VT 屏幕读取、后台命令和中断。
- SSH 连接失败会暂停该会话对同一主机的重复创建和授权。错误区分主机密钥、认证、端口拒绝、超时与网络问题；“为什么连接不上”等诊断问题不会自动重连。明确要求“重试／重新连接／继续”，或连接配置、凭据及可信主机记录变化后，可重新请求一次终端授权。已有终端的启动失败记录也参与恢复，正常关闭的成功终端仍按原规则重新创建。
- 本机终端最多 16 个；每终端保留 32 KiB 近期输出、最近 500 条命令和最多 1000 行屏幕滚动记录。超时/接管/中断不声称已知执行结果。
- 只读命令由完整语法和参数分类，在已授权终端上默认直接执行，通过 `command -p` 运行。开启静默执行命令后，查询、普通修改、指定文件删除/移动、复杂 Shell 命令和所需终端创建不逐次授权；大范围删除（例如 `rm -rf ./*`、根目录/用户目录清空、动态删除目标）以及磁盘擦除仍需确认。关闭静默时遵循原有命令授权。静默不跳过目标归属、多个终端绑定、禁止本地执行、引用限制和 SSH 主机指纹校验；文件读写/SQL 工具仍遵循对应开关。AI 审批还校验终端拥有者和上下文指纹。
- 支持原有六种模型协议、三种 AI 场景，以及数据库/Redis/Docker/SSH 工具、图片、上下文压缩、预设和历史操作。
- 聊天底部不再显示折叠的“持续终端”汇总条。可从资源页或操作交接打开终端。
- 旧审批卡片按创建时间保留在原轮次，状态更新不挪动位置；Go 自己的工具操作不重复生成旧式审批卡片。

上下文压缩在整段历史无法装入摘要输入预算时，会自动分段生成摘要，再按时间顺序逐层合并；单条超长历史消息或调用参数也会分段。每次请求计入 JSON 转义和封装余量，分段与合并只生成文本，不执行或重放工具。全部成功后才替换模型上下文，当前问题、最近调用批次和原始操作记录保留；中途失败或取消不提交部分摘要，原历史和回退检查点仍可用。自动压缩与手动压缩共用此流程，分段、重试与合并用量累计计入会话。

## 验证与范围

执行 `go test ./...`、`go test -race ./internal/web ./internal/ai` 和前端测试。Go 测试覆盖真实本地 PTY、临时 sshd/合成密钥、严格主机信任、HTTP/SSE 鉴权与恢复、旧 SQLite 升级、模型私有存储、AI 确认/中断/撤销和后台任务。发布验证使用签名二进制、隔离 home 和不含 Node 的 PATH。

当前目标是 macOS/Linux POSIX 终端；Windows PTY 未验证。系统 OpenSSH 和 Docker CLI 仍是对应能力的系统依赖。未以用户的生产模型密钥或远程服务器验证。

旧 TypeScript Agent 和 Node Web 后端源码、测试、UI、配置及构建脚本已移除，当前仅保留 Go ADK 后端与本 React 前端。旧实现可从 Git 历史查看，历史许可归属保留在 [第三方声明](../docs/licenses/lake-ts-agent-THIRD-PARTY-NOTICES.md)。旧用户数据不删除、不自动跨合约迁移；旧 grants/tasks/workflow CLI 合约不再提供。当前命令见 `lake --help`，开发流程见 [贡献指南](../CONTRIBUTING.md)。

[Go AI 说明](../docs/hexhub-ai/README.md) · [迁移计划](../plan/refactor-go-server-1.md) · [验证记录](../docs/validation/lake-go-server.md)

### 资源目录

项目资源区支持新建多级目录。目录右侧 `+` 创建子目录，`⋯` 重命名或移除目录；移除目录会将其内容提升到上一层，保留资源本身及会话引用。拖动左侧手柄可调整前后顺序、移入目录或拖回根层；点击手柄也可使用上移/下移和目录选择，支持键盘与触屏操作。层级与顺序保存到 SQLite，刷新或重启后复用；折叠状态保存在当前浏览器。目录只整理当前项目的资源，不影响各会话引用全部项目资源，不能跨项目移动或产生目录循环。

思考过程默认显示单行当前动作（例如“正在读取文件”），不自动展开长篇原始思考。点击进度行查看工具记录，再点击“原始思考记录”可查看完整内容。原始记录保留，运行中不重复显示通用思考横条和计时行；结束后保留操作数量和总耗时。

短确认与寒暄（例如“好的”“谢谢”“你好”）仍携带完整上下文交给模型，不使用固定回复；没有显式资源或图片引用时仅跳过自动主机采样。模型可以根据对具体步骤的确认继续任务，普通寒暄不应触发无关排查。后台 PTY 命令可读取中间输出，每次 `wait_shell` 最多等待 5 秒；连续三次没有新输出或状态变化会停止重复轮询并明确告知后台状态，不将未结束的命令伪报为完成。前台 Agent 命令遵循 `timeout_ms`，超时断开并报告结果未确认；已结束对话不因后台终端仍忙而保持停止按钮。

服务启动只处理当时仍执行中的会话、命令和专员任务。历史已保留的 `unknown` 操作不会再次把已结束会话标记为失败，也不会在每次重启时重复插入中断提示。

## 增强终端与资源 AI 会话

持续终端工具栏新增“终端 AI”，按项目/资源恢复 AI 历史，当前终端由精确 ID 与 generation 绑定。访问原聊天拥有的终端需要单独采用授权；执行前点击“将空闲终端交给此 Agent”。授权不转移原终端所有权，命令记录另存发起会话；同终端只允许一个 Agent 会话写入。人工接管、关闭、权限变化或重启后需要重新授权。

本地终端创建可选 sh/Bash/Zsh/Fish，SSH 资源可配置 shell。Bash/Zsh/Fish 使用受控 hooks 采集目录和命令块，sh 保留完成标记。动态工具集只暴露当前终端支持的操作；离线读屏标记历史及原采集时间，等待工具拒绝旧输出。

新建及重连的本机/SSH 终端统一进入登录用户的 `$HOME`，提示符显示 `~`。初始化脚本经进程环境或 SSH 命令通道传递，PTY 只接收短触发命令，避免长脚本截断和中间提示符泄漏。远端沿用已有 UTF-8 locale 或选择已安装的 UTF-8 locale；Bash/兼容 sh 同时关闭 Readline 的 Meta 字节转换。输出跨分片的中文和 Emoji 在完整字符到达后才落库。首次调整尚未输入过的终端时重绘提示符，输入过命令后保留历史和未完成输入。[验证记录](../docs/validation/lake-terminal-home-encoding.md)

“停止本轮”只结束 AI 推理、审批和等待；已启动命令可继续观察。“中断命令”发送 Ctrl-C，终端可保留，未确认的退出结果保持未知；“关闭终端”显式结束 shell。等待超时也保留命令，不自动重放。后台完成结果仍更新原卡片。

终端 AI 使用当前 cwd 和最近 24 块命令上下文，每块保留尾部最多 12000 字符，会话文本总尾部最多 16000 字符；超过模型预算会标记旧证据裁剪。会话设置新增已引用/批准资源的访问记忆、清除入口及同项目终端采用入口。新终端 generation 不继承旧 shell 的 cwd/env。

[补齐计划](../plan/feature-hexhub-terminal-parity-1.md) · [验收记录](../docs/validation/lake-hexhub-terminal-parity.md)

本轮逐项复核补齐终端面板图片/上下文引用、实时采样时间及授权永久撤销，并拒绝终端与资源不匹配配置。[24 步验收清单](../docs/validation/lake-terminal-plan-step-audit.md)

### 聊天文字补齐

主输入框停顿 650ms 后显示灰色续写；Tab 接受，Esc 忽略，Enter 仅发送已输入文字。中文输入法及 `@资源` 候选优先，光标位于中间或选中文字时不补齐。可在“设置 → 对话 → 文字补齐”关闭，偏好在当前客户端保存。

补齐先匹配当前会话历史与常用运维表达，再通过当前选中的模型请求短续写（会产生模型调用）。`POST /api/sessions/:id/completion` 只附带草稿及最近 3 条合格的用户提问，不传附件/资源内容，不暴露工具，不保存聊天消息。模型错误时保留本地建议；继续编辑、失焦、切换模型或会话会取消请求，服务端超时为 8 秒。

### MCP 与 Skills

打开“设置 → MCP”添加服务，填写名称与连接方式，再保存并测试连接。支持 Streamable HTTP、旧版 SSE 和 stdio 命令；stdio 参数使用 JSON 字符串数组，环境变量与请求头使用 JSON 字符串对象。认证字段留空保留，输入 `{}` 清空。保存不会启动服务；连接测试和聊天中按需发现/调用才会连接。HTTP(S) 地址的认证信息请放入请求头，URL 不接受用户密码、查询参数或片段。当前实现支持自定义认证头，不提供交互式 OAuth 登录。

配置保存在当前 Lake Home 的私有 `secrets/extensions.json`，不读取 Keychain。MCP 客户端使用官方 Go SDK v1.7.0，连接在配置修改、停用、移除或退出时关闭。连接/发现最多等待 12 秒，单次工具调用最多 60 秒，工具目录最多 500 个。聊天通过 `list_mcp_servers`、`list_mcp_tools` 和 `call_mcp_tool` 使用配置；未启用 MCP 时不加入这些工具。调用遵循“静默执行命令”；禁止本机执行时不启动 stdio，开启“拦截未 @ 引用资产”时拒绝无法验证资源范围的 MCP 操作。授权等待期间配置若有变化，本次调用会拒绝执行。

“设置 → Skills”可新建和编辑 Lake 管理的技能，默认保存到当前 Home 的 `skills/<name>/SKILL.md`。支持导入一个含 `SKILL.md` 的目录或含多个技能子目录的父目录；外部文件在界面中只读，不复制、不改写，相对引用仍以原技能目录为基准。移除导入目录只移除配置；技能可单独停用。聊天中 `load_skill` 仅列出/加载已启用技能，并遵循文件读取权限。独立 Agent 仍支持其 Workspace 下 `.agents/skills`、`.lake/skills` 的优先发现。

聊天输入 `@` 可在资源、Skills、MCP 分类中搜索并选择，使用方向键移动、Enter / Tab 引用、Esc 关闭。已启用 Skill / MCP 会带图标与类型加入引用；Skill 引导 Agent 加载对应流程，MCP 指定所用工具服务。仅选择不触发工具或授权。删改引用文字会撤销该引用；挂起消息保留引用，派发前重新校验停用、删除等变更。候选只读取元数据，不连接 MCP，也不附带认证材料。


### SRE 协作

输入框旁的“SRE 协作”开关按项目保存，默认关闭。开启后，主模型在正常聊天上下文中决定直接回应、澄清或调用 `sre_collaborate` 组织四个固定专员。协作任务使用内嵌 Plan、冻结操作和独立后态验证。历史消息按真实运行身份投影；刷新和服务重启不创建新的执行动作。相关数据库表与事件同事务落盘，首次向已有项目库加入 SRE 表前保留私有 SQLite 备份。

任务、计划版本、运行、步骤尝试、原始证据与事件均通过同源认证 API 访问，跨会话拒绝读取。证据读取及工具派发重验当前资源范围，累计模型预算不随继续任务重置。既有外层 SSE 继续使用 `session` 事件；旧聊天与历史子 Agent 不补造专员身份。

使用说明见 [SRE 协作](../docs/sre-collaboration.md)，实现与验证边界见 [验收记录](../docs/validation/lake-sre-collaboration.md)。

SRE 分流依据主模型的工具决策，不检查“再试试”“？”或“只出计划”等文字来选择流程。不预设缺少 `@` 就停止：目标可由上下文和目录发现解析，但模型推断不构成显式引用授权。交接在父循环释放会话后消费一次，服务端重新校验当前权限；重启不会自动重放未消费的交接。

普通聊天已停用旧 Scout/Trace/Deep/Beacon 委派与历史 auto 配置。SRE 专员继承普通工具目录（Shell、终端、文件、SQL、Redis、Docker、MCP、Skills）及父会话实时权限；实际工具结果形成证据，操作审批与结果不明禁止重放保持有效。保存工作流也通过 SRE 执行，项目关闭 SRE 时不可启动。

</details>
