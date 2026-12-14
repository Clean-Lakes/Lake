# Lake for Windows x86_64

Windows 使用 .NET WinForms / WebView2 原生窗口和与 macOS 共用的 TypeScript 后端。安装包内置 Node、.NET 和 Git Bash，支持 Windows 10 1809+ 与 Windows 11 x64。WebView2 Runtime 缺失时，安装器验证 Microsoft 引导程序的签名后安装 Evergreen Runtime。

## 启动和数据

- 安装版用 `Lake-<version>-windows-x86_64-setup.exe`，默认安装到 `%LOCALAPPDATA%\Programs\Lake`。便携版解压完整 ZIP，运行其中的 `Lake.exe`。
- 点击 × 收起到系统托盘，终端和任务继续运行。再次打开同一工作区可唤回原窗口。托盘和系统菜单的「退出 Lake」会等待本机后端结束。
- 正式版使用 `%USERPROFILE%\.lake`，Dev 使用独立的 `%USERPROFILE%\.lake-dev`。Dev 构建显示 DEV，使用单独的安装目录和快捷方式。开发或自动化验收可用独立的 `LAKE_DEV_HOME`。
- 首次启动通过共享迁移入口读取旧 Windows 项目和可识别的会话、资源和设置，写入 TypeScript SQLite。旧数据库继续作为历史档案，原执行结果和审批保留。升级前先从托盘退出旧客户端。
- 人工终端使用 Git Bash / ConPTY。SSH 由共享 TypeScript 适配层连接，保留主机指纹确认。项目资源的权限和操作账本由 Lake 宿主负责。
- 更新入口只选择 GitHub `master` 的 Windows 正式资产，并校验发布页摘要和 SHA-256 文件。关闭后端后完成安装并重新打开，用户数据目录独立保留。

## 构建和验证

开发机需要 .NET 10 SDK、Python 3.12+、pnpm 10.33.4、7-Zip 和 NSIS。可以在 Windows 构建，也可以在 macOS 上交叉打包。使用仓库固定版本的 Node 24.14.0。

```sh
pnpm --dir web-agent install --frozen-lockfile
python3 scripts/build_lake_windows.py --dev
python3 scripts/test_lake_windows_package.py --dev --report /path/to/windows-dev-package.json
```

产物位于 `dist/windows/<version>/x86_64/dev/`。在 Windows 上给验证命令加 `--run`，在独立临时 Home 中执行实际 WebView2、单实例、TypeScript 启停、ConPTY 和持久化冒烟测试。Windows PR 检查按仓库的 [分支发布规则](../../docs/development-workflow.md) 运行。

Windows 包结构和平台能力按 [TypeScript 兼容矩阵](../../runtime/typescript/parity.json) 验收。本机 Agent Shell 仍受共享运行时的凭据隔离限制。完整旧版功能、原生安装与更新需要对应的 Windows 验收。第三方许可证随包放在 `resources/licenses/` 和 `resources/lake-runtime/licenses/`。
