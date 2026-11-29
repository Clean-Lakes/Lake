<div align="center">

# Lake

**An AI workspace for site reliability teams**

Ask Pilot to investigate an incident or prepare a change. Specialists share their findings in the conversation, and task history shows what ran.

[Download for macOS](https://github.com/Clean-Lakes/Lake/releases/latest) · [Getting started](#getting-started) · [简体中文](README.zh-CN.md)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/lake-onboarding-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/lake-onboarding-light.webp">
  <img alt="Lake Dev's first-run screen, with a choice of specialist avatars beside a lake photograph" src="docs/images/lake-onboarding-light.webp" width="1200">
</picture>

<p align="center"><sub>First run in Lake Dev · UI shown in Chinese</sub></p>

## Getting started

1. Install Lake on an Apple Silicon Mac running macOS 13.5 or later. [Download the stable release](https://github.com/Clean-Lakes/Lake/releases/latest)
2. Connect a model in Settings or use Magpie Agent. For Codex specialists, sign in to Codex on your Mac first. [Magpie Agent](https://github.com/Clean-Lakes/magpie-agent-lake) · [Pilot setup guide](docs/lake-pilot.md)
3. Create a project, add the resources you need, and describe your task to Pilot.

**In Lake Dev**, first-run setup lets you create a project and its first specialist together. Set their names, choose an avatar, and describe the specialist's duties. Saving opens the project's Lake conversation. You can connect a model first or add the specialist later.

## How it works

- **Coordinate specialists.** Pilot works with specialists who reply under their own names. When asked for a summary, Pilot uses the reports it received.
- **Reference resources and review execution.** Type `@` to reference specialists, project resources, Skills, or MCP integrations. Open a specialist's task history to see what ran, which actions needed approval, and what failed.
- **Plan before making changes.** Enter `/plan` for a read-only investigation and a plan you can revise. Executing the plan uses the conversation's existing permissions.

<details>
<summary>See the workbench and specialist task history</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/lake-workbench-dark.jpg">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/lake-workbench-light.jpg">
  <img alt="Pilot and specialists reporting findings in a Lake conversation" src="docs/images/lake-workbench-light.jpg" width="1200" loading="lazy">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/lake-specialist-tasks-dark.jpg">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/lake-specialist-tasks-light.jpg">
  <img alt="A specialist's task history with task titles, executors, and dates" src="docs/images/lake-specialist-tasks-light.jpg" width="1200" loading="lazy">
</picture>

<p align="center"><sub>macOS v0.3.33 · Fictional demonstration data</sub></p>

</details>

## Documentation and feedback

[Pilot and specialists](docs/lake-pilot.md) · [Permissions and confirmations](docs/security/task-confirmation.md) · [Lake Memory (experimental)](docs/lake-memory.md) · [Compatibility status](runtime/typescript/parity.json)

Share your experience with an investigation, a change, or a team workflow via WeChat at `13025452443`.

<details>
<summary>Develop Lake locally</summary>

Daily development starts from `origin/develop` and goes through a PR to `develop`. Validate changes in Lake Dev. [Contributing](CONTRIBUTING.md) · [Branch and release workflow](docs/development-workflow.md)

For a first macOS build, set up local signing and install the locked dependencies. The build requirements are listed in the [contributing guide](CONTRIBUTING.md).

```sh
scripts/setup_lake_signing.sh
pnpm --dir web-agent install --frozen-lockfile
scripts/build_lake_desktop.sh --dev --install
open "$HOME/Applications/Lake Dev.app"
```

Lake Dev stores its data in `~/.lake-dev`. The desktop package bundles the frontend and runtime.

</details>

---

[Web workbench](web-agent/README.md) · [macOS](client/macos/README.md) · [Windows development](client/windows/README.md) · [Apache 2.0](LICENSE-APACHE)
