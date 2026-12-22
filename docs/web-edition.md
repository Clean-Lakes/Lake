# Lake Web 版（自托管）

Lake 的 React 工作台与 TypeScript 后端可以作为一个常驻 Web 服务运行，由浏览器直接访问。适用于**单管理员、单 Lake Home** 的自托管部署；macOS/Windows 桌面版以及 Lake Dev 的启动方式保持不变。

Web 版复用现有项目、会话、专员、任务、终端、资源、记忆和模型配置；浏览器里通过管理员密码登录，同一 Lake Home 的数据、权限和执行边界仍然由服务端持有。

## 默认与 Web 模式的区别

- 不加 Web 参数的 `lake web` 仍然只监听 `localhost`，使用每次启动随机生成的访问令牌；桌面客户端和本地 CLI 不受影响。
- 指定 `--host` 为非回环地址，或指定 `--public-origin` 时，必须同时提供服务端管理员密码文件。Web 模式会强制校验请求的 `Host` 与 `Origin`，并启用密码登录和可撤销会话。
- 密码登录成功后，服务端签发 `lake_web_session` Cookie：`HttpOnly`、`SameSite=Lax`、`Path=/`，默认有效期 7 天；`--public-origin` 为 `https://` 时自动附带 `Secure`。
- 会话保存在 `<home>/secrets/web-sessions.json`（权限 `0600`，只存会话 ID 的 SHA-256 摘要），服务重启后仍有效；退出登录会立即从服务端撤销当前会话。
- 修改密码文件并重启后，旧密码会话全部失效。删除 `<home>/secrets/web-sessions.json`（先停止服务）可以清除全部 Web 登录会话。
- 管理员密码至少 12 个字符；同一来源 IP 在 10 分钟内连续输错 5 次后会被暂时拒绝登录 60 秒（内存计数，重启清零）。
- 本服务只有一个管理员身份：**任何成功登录的浏览器都拥有该 Lake Home 的全部项目、资源和执行权限**，不提供多用户隔离。不要向不受信任的人共享密码；在公网使用时请置于 HTTPS 反向代理或内网/VPN 之后。

## 构建与准备密码

先在仓库根目录按 [贡献指南](../CONTRIBUTING.md) 准备工具链与依赖（macOS 首次构建还需要 `scripts/setup_lake_signing.sh`）。构建 TypeScript 运行时二进制：

```sh
pnpm --dir web-agent install --frozen-lockfile
scripts/build_lake.sh --typescript
```

准备独立的数据目录和私有密码文件（文件必须是当前用户所有、权限 `0600` 或 `0400` 的普通文件，不能是符号链接）：

```sh
install -d -m 700 "$HOME/.lake-web-data"
install -d -m 700 "$HOME/.lake-web-auth"
( umask 077; printf '%s\n' '请替换为至少12个字符的管理员密码' > "$HOME/.lake-web-auth/password" )
chmod 600 "$HOME/.lake-web-auth/password"
```

密码文件只放一行密码；不要把真实密码、密码文件或 `secrets/` 内容提交到仓库或写进日志。

## 启动方式

### 反向代理后的推荐形态

服务只监听回环地址，由 Caddy/Nginx 终止 HTTPS 并转发：

```sh
bin/lake web --home "$HOME/.lake-web-data" --host 127.0.0.1 --port 4182 \
  --public-origin https://lake.example.com \
  --web-password-file "$HOME/.lake-web-auth/password"
```

`--public-origin` 必须与浏览器地址栏中的协议、主机和端口完全一致；它决定 Cookie 的 `Secure` 属性、允许的 `Host`/`Origin` 以及生成给外部工具的地址。使用 `--home "$HOME/.lake"` 时按现有规范同时传入 `--production`；`~/.lake-dev` 需要 `--dev`。自建数据目录（如上面的 `~/.lake-web-data`）不需要额外运行身份参数。

### 内网直接访问

```sh
bin/lake web --home "$HOME/.lake-web-data" --host 0.0.0.0 --port 4182 \
  --public-origin http://192.168.1.20:4182 \
  --web-password-file "$HOME/.lake-web-auth/password"
```

把 `http://192.168.1.20:4182` 换成实际的内网地址。非回环监听必须同时提供密码文件和 `--public-origin`，且必须使用固定端口；否则服务会拒绝启动。内网 HTTP 的 Cookie 不带 `Secure`，只建议在可信局域网使用；跨网访问请走 HTTPS。

也可以用环境变量代替参数：`LAKE_WEB_HOST`、`LAKE_WEB_PUBLIC_ORIGIN`、`LAKE_WEB_PASSWORD_FILE`。

浏览器打开启动日志中的地址，输入管理员密码即可进入工作台。在侧栏打开「控制台」后，左侧导航底部有「退出登录」，点击会撤销当前浏览器会话。

### 验证服务状态

```sh
curl -fsS https://lake.example.com/api/auth/status
# {"mode":"password","authenticated":false}
```

未登录请求 `/api/bootstrap`、`/api/catalog` 等接口会返回 `401`；浏览器完成密码登录后由 Web 会话 Cookie 授权。

## 反向代理示例

### Caddy

```caddyfile
lake.example.com {
  reverse_proxy 127.0.0.1:4182 {
    flush_interval -1
  }
}
```

### Nginx

```nginx
server {
  listen 443 ssl;
  server_name lake.example.com;

  ssl_certificate     /etc/letsencrypt/live/lake.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/lake.example.com/privkey.pem;

  location / {
    proxy_pass http://127.0.0.1:4182;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 1h;
  }
}
```

代理必须保留与 `--public-origin` 一致的 `Host`；会话对话使用 SSE 流式响应，Lake 已为事件流发送 `X-Accel-Buffering: no`，代理侧仍需关闭缓冲（如上）。Lake 不信任 `X-Forwarded-*` 头，也不会根据它改变 Cookie 属性或来源校验。

## 常驻运行与备份

在 macOS 上可以用 `launchd`，Linux 上可用 systemd 等进程管理器；关键是：使用同一个专用 `--home`、把密码文件放在私有位置、失败时优雅退出后重启，并且只让一个后端打开该 Home。示例（Linux，二进制需在目标平台构建）：

```ini
[Unit]
Description=Lake Web
After=network-online.target

[Service]
Type=simple
User=lake
WorkingDirectory=/opt/lake
ExecStart=/opt/lake/bin/lake web --home /var/lib/lake --host 127.0.0.1 --port 4182 --public-origin https://lake.example.com --web-password-file /etc/lake/web-password
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

- 备份/迁移前停止后端（`SIGTERM`/`SIGINT` 会等待正在写入的状态正常关闭），备份整个 `--home`（包含默认 `<home>/web-agent` 下的 SQLite 数据）以及密码文件；恢复时保持目录 `0700`、私钥/凭据文件 `0600` 和原属主。不要把正式数据或 `secrets/` 复制到 Lake Dev/其他 Home。
- 需要运行中一致性快照时，可对 `<home>/web-agent/lake-typescript.sqlite` 使用 SQLite `VACUUM INTO`/备份接口并同时处理 `agent-sessions.sqlite`；最稳妥的方式仍是停服后整体复制。
- 本服务的数据目录只能由一个后端进程持有；启动前先确认旧进程已经退出，不要通过删除 `runtime.json` 或锁文件强行启动第二个后端。
- 重启后端会断开旧终端并将未决操作保留为未知，不自动重放历史操作；Web 浏览器会话在有效期内保留，SSE 会自动重连。

## 平台与功能范围

- 本轮在 macOS（Apple Silicon）上验证了构建、密码登录、会话持久化/撤销、Host/Origin 校验和浏览器页面。页面中所有能力仍遵循 Lake 当前权限、审批、凭据和资源边界，不因切换为浏览器而放宽。
- 本机可持续终端与 `sandbox-exec` 本机执行器目前只在 macOS 打包路径启用；Linux 等其他服务端平台需要另行构建并在目标平台验证，未作为本轮 Web 版的已验证环境。
- 桌面客户端专属窗口能力（如原生窗口外观/更新检查）在浏览器中不可用或不适用；核心工作台对话、项目/会话、任务、资源、终端和设置页由同一份 React 应用提供。
- 浏览器访问不改变现有外部接入（如 MCP 网关、群聊内网邀请链接）的入口与权限；那些入口仍有各自的令牌/邀请校验。

## 相关文档

- [Pilot 与专员](lake-pilot.md)
- [权限与操作确认](security/task-confirmation.md)
- [分支与发布规范](development-workflow.md)
- [贡献指南](../CONTRIBUTING.md)
