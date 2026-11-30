#!/usr/bin/env python3
"""Check the distributed Windows package without mistaking cross-builds for runtime tests."""
import argparse
import contextlib
import ctypes
import hashlib
import json
import os
import pathlib
import shutil
import sqlite3
import struct
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import zipfile

from build_lake_windows import has_go_runtime, tool

ROOT = pathlib.Path(__file__).resolve().parents[1]


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def pe(data):
    assert data[:2] == b"MZ", "Missing DOS executable header"
    offset = struct.unpack_from("<I", data, 0x3C)[0]
    assert data[offset:offset + 4] == b"PE\0\0", "Missing PE executable header"
    return {"machine": struct.unpack_from("<H", data, offset + 4)[0],
            "optional_magic": struct.unpack_from("<H", data, offset + 24)[0],
            "subsystem": struct.unpack_from("<H", data, offset + 24 + 68)[0]}


def windows_window_visible(pid):
    from ctypes import wintypes
    dwm = ctypes.windll.dwmapi.DwmGetWindowAttribute
    dwm.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]
    user = ctypes.windll.user32
    user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user.IsWindowVisible.argtypes = [wintypes.HWND]
    user.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    found = False

    @callback
    def visit(window, unused):
        nonlocal found
        owner, cloaked = wintypes.DWORD(), wintypes.DWORD()
        user.GetWindowThreadProcessId(window, ctypes.byref(owner))
        title = ctypes.create_unicode_buffer(128)
        user.GetClassNameW(window, title, len(title))
        if (owner.value == pid and title.value.startswith("WindowsForms10.Window.") and user.IsWindowVisible(window)
                and dwm(window, 14, ctypes.byref(cloaked), ctypes.sizeof(cloaked)) == 0 and not cloaked.value):
            found = True
            return False
        return True

    user.EnumWindows(visit, 0)
    return found


def wait_for(check, reason, seconds=30):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(0.15)
    raise AssertionError(reason)


def smoke(package, app_root, development, version):
    if os.name != "nt":
        raise RuntimeError("Native smoke test requires Windows")
    subprocess_args = {"check": True, "stdout": subprocess.PIPE, "stderr": subprocess.PIPE}
    with tempfile.TemporaryDirectory(prefix="Lake 中文 ") as temporary:
        root = pathlib.Path(temporary)
        package_root = root / "package"
        with zipfile.ZipFile(package) as archive:
            archive.extractall(package_root)
        app = package_root / app_root / "Lake.exe"
        runtime = app.parent / "resources/lake-runtime/server.cjs"
        node = app.parent / "resources/node.exe"
        output = subprocess.run([node, runtime, "--version"], text=True, timeout=20, **subprocess_args)
        assert output.stdout.strip() == f"Lake {version} TypeScript"
        subprocess.run([app, "--check-webview"], timeout=30, **subprocess_args)
        home, foreign = root / "home", root / "foreign-profile"
        env = dict(os.environ, LAKE_DEV_HOME=str(home if development else foreign),
                   LAKE_HOME=str(foreign if development else home))
        data = home / "web-agent"
        runtime_file = data / "runtime.json"

        def start():
            return subprocess.Popen([app], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        def record():
            if not runtime_file.is_file():
                return None
            value = json.loads(runtime_file.read_text())
            assert value["origin"].startswith("http://localhost:")
            return value

        def wait_for_backend(desktop, reason):
            def running_record():
                if desktop.poll() is not None:
                    raise AssertionError(f"Lake desktop exited with status {desktop.returncode}")
                return record()

            try:
                return wait_for(running_record, reason, seconds=60)
            except AssertionError as failure:
                # Check the same packaged backend in another empty profile.
                # Only report fixed startup errors and exit status to CI.
                probe = root / "backend-probe"
                probe_env = dict(env)
                for name in ("NODE_OPTIONS", "NODE_PATH", "LAKE_WEB_TOKEN", "LAKE_WEB_DEV_ORIGIN", "LAKE_TS_IMPORT_ONLY"):
                    probe_env.pop(name, None)
                try:
                    result = subprocess.run(
                        [node, runtime, "web", "--home", probe, "--data", probe / "web-agent", "--port", "0",
                         "--dev" if development else "--production", "--migrate-legacy", "--import-only"],
                        cwd=node.parent, env=probe_env, timeout=30, capture_output=True,
                    )
                except subprocess.TimeoutExpired:
                    raise AssertionError(f"{failure}. Isolated backend initialization also timed out") from None
                messages = {
                    "无法读取 Windows 当前用户令牌", "Windows 当前用户令牌无效", "Windows 当前用户 SID 无效",
                    "无法将当前 Windows 用户设为新建 Lake 文件的所有者", "Lake Windows 数据目录必须归当前用户所有",
                    "无法生成 Lake Windows 私有目录权限", "无法保护 Lake Windows 私有目录",
                }
                error_lines = result.stderr.decode("utf-8", errors="replace").splitlines()
                detail = next((line for line in error_lines if line in messages), None)
                status = f"0x{result.returncode & 0xffffffff:08x}"
                diagnostic = f"Isolated backend initialization exited with {status}"
                if detail:
                    diagnostic += f" ({detail})"
                raise AssertionError(f"{failure}. {diagnostic}") from None

        def api(path, method="GET", value=None):
            active = record()
            assert active is not None, "The packaged backend exited"
            request = urllib.request.Request(active["origin"] + path, method=method,
                headers={"Authorization": "Bearer " + active["token"], "Content-Type": "application/json"},
                data=json.dumps(value).encode() if value is not None else None)
            try:
                with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=10) as response:
                    return json.load(response)
            except urllib.error.HTTPError as error:
                raise AssertionError(f"{method} {path} failed with HTTP {error.code}") from None

        def stop(desktop):
            subprocess.run([app, "--stop"], env=env, timeout=10, **subprocess_args)
            assert desktop.wait(timeout=40) == 0
            assert not runtime_file.exists(), "Desktop exit left the backend running"

        desktop = start()
        try:
            ready = wait_for_backend(desktop, "TypeScript backend did not produce its runtime record")
            wait_for(lambda: windows_window_visible(desktop.pid), "WebView2 workbench did not become visible", seconds=45)
            state = api("/api/superagent/lifecycle")
            assert state["backendRuntime"] == "typescript" and state["development"] == development
            assert state["pid"] == ready["pid"] and not foreign.exists()
            subprocess.run([app], env=env, timeout=15, **subprocess_args)
            assert record()["pid"] == ready["pid"], "A second launching window started another runtime"

            project = api("/api/projects", "POST", {"name": "Windows Dev packaged fixture"})
            project_url = f"/api/projects/{project['id']}"
            session = api(project_url + "/sessions", "POST", {})
            resource = next(item for item in api(project_url + "/resources") if item["kind"] == "local")
            session_url = f"/api/sessions/{session['id']}"
            terminal = api(session_url + "/terminals", "POST", {"resourceId": resource["id"]})
            terminal_url = session_url + "/terminals/" + terminal["id"]
            def terminal_ready():
                return any(item["id"] == terminal["id"] and item["status"] == "ready"
                           for item in api(session_url + "/snapshot")["terminals"])
            wait_for(terminal_ready, "Packaged Git Bash did not initialize under ConPTY")
            api(terminal_url + "/input", "POST", {"data": "printf '%s%s' LAKE_WINDOWS_ CONPTY_OK\r"})
            def shell_output():
                result = api(terminal_url + "/history?outputOnly=1")
                return "LAKE_WINDOWS_CONPTY_OK" in json.dumps(result)
            wait_for(shell_output, "ConPTY did not return actual shell output")
            api(terminal_url + "/disconnect", "POST", {})
            stop(desktop)
        finally:
            if desktop.poll() is None:
                with contextlib.suppress(Exception):
                    stop(desktop)
                if desktop.poll() is None:
                    desktop.terminate()
                    desktop.wait(timeout=10)

        legacy = data / "lake-web.sqlite"
        with contextlib.closing(sqlite3.connect(legacy)) as database:
            with database:
                database.execute("CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT,createdAt TEXT)")
                database.execute("INSERT INTO projects VALUES ('old-project','Windows legacy fixture','2026-01-01T00:00:00Z')")
        original = digest(legacy)
        desktop = start()
        try:
            wait_for_backend(desktop, "The packaged backend did not restart")
            projects = {item["id"] for item in api("/api/catalog")["projects"]}
            assert {project["id"], "old-project"}.issubset(projects)
            assert (data / "lake-typescript.sqlite").is_file() and (data / "agent-sessions.sqlite").is_file()
            assert digest(legacy) == original, "Migration changed the original database"
            stop(desktop)
        finally:
            if desktop.poll() is None:
                with contextlib.suppress(Exception):
                    stop(desktop)
                if desktop.poll() is None:
                    desktop.terminate()
                    desktop.wait(timeout=10)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--version", default=(ROOT / "VERSION").read_text().strip())
    parser.add_argument("--report", type=pathlib.Path, required=True)
    parser.add_argument("--dev", action="store_true")
    parser.add_argument("--zip-only", action="store_true")
    parser.add_argument("--run", action="store_true", help="Exercise the actual package on Windows")
    args = parser.parse_args()
    directory = ROOT / "dist/windows" / args.version / "x86_64"
    if args.dev:
        directory = directory / "dev"
    app_root = "Lake Dev" if args.dev else "Lake"
    stem = f"Lake-{'Dev-' if args.dev else ''}{args.version}-windows-x86_64"
    checks = {"version": args.version, "runtime_execution": "not performed by this static validator",
              "artifacts": {}, "executables": {}}
    for name in [stem + ".zip"] + ([] if args.zip_only else [stem + "-setup.exe"]):
        path = directory / name
        checksum = digest(path)
        assert path.with_name(name + ".sha256").read_text().split() == [checksum, name], name + " checksum mismatch"
        checks["artifacts"][name] = {"size": path.stat().st_size, "sha256": checksum}
    metadata = json.loads((directory / "build.json").read_text())
    assert metadata["version"] == args.version and metadata["architecture"] == "amd64"
    assert metadata.get("development", False) == args.dev
    if args.dev:
        assert metadata["dataDirectory"] == ".lake-dev"
    assert metadata["portableGit"] == json.loads((ROOT / "client/windows/runtime-lock.json").read_text())
    assert metadata["backendRuntime"] == "typescript"
    package = directory / (stem + ".zip")
    with zipfile.ZipFile(package) as archive:
        assert archive.testzip() is None, "ZIP CRC failure"
        names = archive.namelist()
        assert len(names) == len(set(names)), "Duplicate archive entries"
        for name in names:
            parts = pathlib.PurePosixPath(name.replace("\\", "/")).parts
            assert parts and parts[0] == app_root and ".." not in parts and not name.startswith("/"), "Unsafe archive path"
            assert ".lake" not in parts and ".lake-dev" not in parts, "User data included"
        assert json.loads(archive.read(app_root + "/resources/build.json")) == metadata
        assert app_root + "/resources/lake.exe" not in names
        for name in names:
            if pathlib.PurePosixPath(name).suffix.lower() in {".exe", ".dll", ".node"}:
                assert not has_go_runtime(archive.read(name)), "Go executable in package: " + name
        expected = {"Lake.exe": 2, "resources/node.exe": 3,
                    "resources/git/usr/bin/bash.exe": 3, "resources/git/usr/bin/ssh.exe": 3}
        for name, subsystem in expected.items():
            payload = archive.read(app_root + "/" + name)
            header = pe(payload)
            assert header == {"machine": 0x8664, "optional_magic": 0x20B, "subsystem": subsystem}, name + " is not the expected x64 executable"
            checksum = hashlib.sha256(payload).hexdigest()
            if name in metadata["executables"]:
                assert metadata["executables"][name] == checksum, name + " provenance mismatch"
            checks["executables"][name] = {**header, "sha256": checksum}
        runtime = app_root + "/resources/lake-runtime"
        assert archive.read(runtime + "/server.cjs")
        for asset in (ROOT / "web-agent/web/dist").rglob("*"):
            if asset.is_file():
                relative = asset.relative_to(ROOT / "web-agent/web/dist").as_posix()
                assert asset.read_bytes() == archive.read(runtime + "/web/" + relative)
        for addon in ("native/node-pty/prebuilds/win32-x64/conpty.node", "native/koffi/build/koffi/win32_x64/koffi.node"):
            assert pe(archive.read(runtime + "/" + addon))["machine"] == 0x8664
        assert hashlib.sha256(archive.read(app_root + "/resources/WebView2Setup.exe")).hexdigest() == metadata["webviewBootstrapper"]["sha256"]
        for name in ["README.md", "resources/licenses/Lake-APACHE.txt",
                     "resources/licenses/microsoft.web.webview2-LICENSE.txt", "resources/licenses/Node-LICENSE",
                     "resources/THIRD_PARTY_NOTICES.md"]:
            assert archive.read(app_root + "/" + name), name + " is missing or empty"
        checks["zip_entries"] = len(names)
    if not args.zip_only:
        installer = directory / (stem + "-setup.exe")
        checks["installer_header"] = pe(installer.read_bytes())
        assert checks["installer_header"]["machine"] == 0x14C, "Unexpected NSIS bootstrap architecture"
        seven = tool("7zz", [shutil.which("7z") or "", "C:/Program Files/7-Zip/7z.exe"])
        subprocess.run([seven, "t", str(installer)], check=True, capture_output=True)
    checks["checks"] = ["SHA-256 sidecars", "ZIP CRC and safe paths", "x64 PE and GUI/console subsystems",
                        "current frontend assets", "pinned TypeScript runtime and native addons", "absence of Go binaries", "licenses"]
    if not args.zip_only:
        checks["checks"].append("NSIS archive integrity")
    if args.run:
        smoke(package, app_root, args.dev, args.version)
        checks["runtime_execution"] = "WebView2, authenticated TypeScript lifecycle, single instance, ConPTY and persistence passed"
    checks["passed"] = True
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(checks, indent=2) + "\n")
    print(json.dumps({"passed": True, "version": args.version, "zip_entries": checks["zip_entries"], "report": str(args.report)}))


if __name__ == "__main__":
    main()
