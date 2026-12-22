<div align="center">

# Lake

**AI 协作工作台**

把任务交给专员，随时查看进展与结果。

[下载 macOS 版](https://github.com/Clean-Lakes/Lake/releases/latest) · [开始使用](#开始使用) · [English](README.md)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/lake-specialists-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/lake-specialists-light.webp">
  <img alt="Lake 的三位专员核对发布状态，展示任务分派、文件读取和各自的报告" src="docs/images/lake-specialists-light.webp" width="1200">
</picture>

<p align="center"><sub>Lake v0.3.34 macOS 实录 · 本地演示数据 · <a href="docs/images/lake-specialists-light.mp4?raw=true">浅色 MP4</a> · <a href="docs/images/lake-specialists-dark.mp4?raw=true">深色 MP4</a></sub></p>

## 开始使用

1. 在 Apple Silicon Mac 上安装 Lake，系统要求 macOS 13.5 或更新版本。[下载正式版](https://github.com/Clean-Lakes/Lake/releases/latest)
2. 在设置中连接模型，或通过 Magpie Agent 接入。使用 Codex 专员时，先在本机登录 Codex。[Magpie Agent](https://github.com/Clean-Lakes/magpie-agent-lake) · [Pilot 配置指南](docs/lake-pilot.md)
3. 创建项目，添加需要用到的资源，然后向 Pilot 描述任务。

**Lake Dev 的首次引导**支持一并创建项目和首位专员。填写项目名称，并设置专员的头像、名称和职责。保存后直接打开项目的 Lake 对话。你也可以先连接模型，或稍后添加专员。

## 工作方式

- **协调专员。** Pilot 根据任务召集专员，每位专员以自己的身份回复。需要总结时，Pilot 汇总实际收到的报告。
- **引用资源，核查执行。** 输入 `@` 引用专员、项目资源、Skills 或 MCP 集成。打开专员的任务记录，可以查看工具调用、操作确认与失败结果。

<details>
<summary>查看工作台与专员任务记录</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/lake-workbench-dark.jpg">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/lake-workbench-light.jpg">
  <img alt="Pilot 与专员在同一段 Lake 对话中报告发现" src="docs/images/lake-workbench-light.jpg" width="1200" loading="lazy">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/lake-specialist-tasks-dark.jpg">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/lake-specialist-tasks-light.jpg">
  <img alt="专员任务记录中的任务名称、执行器与日期" src="docs/images/lake-specialist-tasks-light.jpg" width="1200" loading="lazy">
</picture>

<p align="center"><sub>macOS v0.3.33 · 虚构演示数据</sub></p>

</details>

## 文档与反馈

[Pilot 与专员](docs/lake-pilot.md) · [权限与操作确认](docs/security/task-confirmation.md) · [Lake Memory（实验）](docs/lake-memory.md) · [兼容状态](runtime/typescript/parity.json)

欢迎交流实际的排查、变更和协作场景。微信 `13025452443`。

<details>
<summary>本地开发</summary>

从 `origin/develop` 开工作分支，经 PR 合入 `develop`，并在 Lake Dev 验证。[贡献指南](CONTRIBUTING.md) · [分支与发布规范](docs/development-workflow.md)

首次在 macOS 构建时，先配置本地签名并安装锁定依赖。环境要求见 [开发规范](CONTRIBUTING.md)。

```sh
scripts/setup_lake_signing.sh
pnpm --dir web-agent install --frozen-lockfile
scripts/build_lake_desktop.sh --dev --install
open "$HOME/Applications/Lake Dev.app"
```

Lake Dev 使用 `~/.lake-dev` 保存数据。桌面包内置前端和运行时。

</details>

---

[Web 工作台](web-agent/README.md) · [自托管 Web 版](docs/web-edition.md) · [macOS](client/macos/README.md) · [Windows 开发说明](client/windows/README.md) · [Apache 2.0](LICENSE-APACHE)
