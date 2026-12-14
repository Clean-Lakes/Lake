#!/usr/bin/env python3
"""Cross-build the current workbench as a Windows amd64 client and installer."""
import argparse
import hashlib
import json
import os
import re
import pathlib
import shutil
import struct
import sys
import subprocess
import tempfile
import urllib.request
import zipfile

from prepare_typescript_runtime import LOCK as TYPESCRIPT_LOCK, NODE_SHA256

ROOT = pathlib.Path(__file__).resolve().parents[1]


def run(args, **kwargs):
    subprocess.run([str(a) for a in args], check=True, cwd=ROOT, **kwargs)


def sha(path):
    with open(path, "rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download(url, target, expected=None):
    if target.exists() and (expected is None or sha(target) == expected):
        return
    request = urllib.request.Request(url, headers={"User-Agent": "Lake-Windows-build"})
    temporary = target.with_suffix(target.suffix + ".part")
    try:
        with urllib.request.urlopen(request, timeout=90) as source, temporary.open("wb") as dest:
            shutil.copyfileobj(source, dest)
        if expected and sha(temporary) != expected:
            raise RuntimeError("Downloaded runtime checksum mismatch")
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)


def tool(name, alternatives=()):
    value = shutil.which(name)
    if value:
        return value
    for path in alternatives:
        if pathlib.Path(path).is_file():
            return str(path)
    raise RuntimeError("Required build tool missing: " + name)


def amd64_pe(path):
    data = pathlib.Path(path).read_bytes()
    assert data[:2] == b"MZ", "Not a Windows executable"
    offset = struct.unpack_from("<I", data, 0x3C)[0]
    assert data[offset:offset + 4] == b"PE\0\0", "Invalid PE signature"
    assert struct.unpack_from("<H", data, offset + 4)[0] == 0x8664, "Expected Windows amd64"


def build_runtime(reuse_web):
    node = subprocess.check_output([sys.executable, ROOT / "scripts/prepare_typescript_runtime.py"], cwd=ROOT, text=True).strip()
    env = dict(os.environ, PATH=str(pathlib.Path(node).parent) + os.pathsep + os.environ.get("PATH", ""))
    pnpm = ["cmd.exe", "/d", "/c", "pnpm"] if os.name == "nt" else ["pnpm"]
    if not reuse_web:
        run(pnpm + ["--dir", "web-agent", "build:web"], env=env)
    if not (ROOT / "web-agent/web/dist/index.html").is_file():
        raise RuntimeError("Missing workbench assets")
    run([node, "third_party/agent-sdk/node_modules/typescript/bin/tsc", "-p", "runtime/typescript/tsconfig.json"])
    run([node, "runtime/typescript/build.mjs", "--windows"])
    return ROOT / "bin/lake-runtime-windows"


def stage_node(cache, resources):
    version = TYPESCRIPT_LOCK["node"]
    name = f"node-v{version}-win-x64"
    url = f"https://nodejs.org/dist/v{version}/{name}.zip"
    checksum = NODE_SHA256[("Windows", "AMD64")]
    archive = cache / f"{name}.zip"
    download(url, archive, checksum)
    with zipfile.ZipFile(archive) as zipped:
        for filename in ("node.exe", "LICENSE"):
            target = resources / ("node.exe" if filename == "node.exe" else "licenses/Node-LICENSE")
            with zipped.open(f"{name}/{filename}") as source, target.open("wb") as destination:
                shutil.copyfileobj(source, destination)
    return {"version": version, "url": url, "sha256": checksum}


def dotnet_notices(licenses):
    assets = json.loads((ROOT / "client/windows/obj/project.assets.json").read_text())
    packages = {"microsoft.web.webview2", "microsoft.netcore.app.runtime.win-x64", "microsoft.windowsdesktop.app.runtime.win-x64"}
    paths = {name.lower().split("/", 1)[0]: library["path"]
             for name, library in assets["libraries"].items()}
    framework = next(iter(assets["project"]["frameworks"].values()))
    for item in framework.get("downloadDependencies", []):
        # The SDK encodes exact runtime pack versions as NuGet ranges.
        name = item["name"].lower()
        version = item["version"].strip("[]").split(",", 1)[0].strip()
        paths.setdefault(name, f"{name}/{version}")
    included = {}
    for package in sorted(packages):
        relative = paths.get(package)
        directory = next((pathlib.Path(root) / relative for root in assets["packageFolders"]
                          if relative and (pathlib.Path(root) / relative).is_dir()), None)
        if directory is None:
            raise RuntimeError("Missing .NET package: " + package)
        notices = [file for file in directory.iterdir()
                   if file.is_file() and (file.name.lower().startswith("license") or "notice" in file.name.lower())]
        if not notices:
            raise RuntimeError("Missing license for " + package)
        for file in notices:
            shutil.copy2(file, licenses / f"{package}-{file.name}")
        included[package] = directory.name
    return included


def has_go_runtime(data):
    return b"\xff Go buildinf:" in data or b"Go build ID:" in data


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--reuse-web", action="store_true")
    parser.add_argument("--skip-installer", action="store_true")
    parser.add_argument("--dev", action="store_true", help="Build a labeled Dev client with persistent .lake-dev data")
    args = parser.parse_args()
    version = (ROOT / "VERSION").read_text().strip()
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:\.\d+)?", version):
        raise RuntimeError("Invalid release version")
    seven = tool("7zz", [shutil.which("7z") or "", os.path.join(os.environ.get("ProgramFiles", "C:/Program Files"), "7-Zip/7z.exe")])
    nsis = None if args.skip_installer else tool("makensis", [os.path.join(os.environ.get("ProgramFiles(x86)", "C:/Program Files (x86)"), "NSIS/makensis.exe")])
    runtime = build_runtime(args.reuse_web)
    lock = json.loads((ROOT / "client/windows/runtime-lock.json").read_text())
    cache = pathlib.Path(os.environ.get("LAKE_WINDOWS_BUILD_CACHE", str(pathlib.Path.home() / ".cache/lake/windows-build")))
    cache.mkdir(parents=True, exist_ok=True)
    archive = cache / (lock["sha256"] + ".7z.exe")
    download(lock["url"], archive, lock["sha256"])
    bootstrap = cache / "WebView2Setup.exe"
    bootstrap_url = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
    download(bootstrap_url, bootstrap)

    output = ROOT / "dist/windows" / version / "x86_64"
    if args.dev:
        output = output / "dev"
    output.mkdir(parents=True, exist_ok=True)
    app_name = "Lake Dev" if args.dev else "Lake"
    name = ("Lake-Dev-" if args.dev else "Lake-") + version + "-windows-x86_64"
    with tempfile.TemporaryDirectory(prefix="lake-windows-package-") as temporary:
        stage = pathlib.Path(temporary) / app_name
        resources = stage / "resources"
        licenses = resources / "licenses"
        licenses.mkdir(parents=True)
        git = resources / "git"
        run([seven, "x", "-y", "-o" + str(git), archive],
            stdout=subprocess.DEVNULL)
        # PortableGit ships Git LFS as a separate Go executable. Lake's
        # terminal tools do not depend on it.
        for binary in git.rglob("git-lfs.exe"):
            binary.unlink()
        for item in ("usr/bin/bash.exe", "usr/bin/sh.exe", "usr/bin/ssh.exe"):
            amd64_pe(git / item)

        native = pathlib.Path(temporary) / "dotnet"
        run([tool("dotnet"), "publish", ROOT / "client/windows/Lake.Windows.csproj", "-c", "Release", "-o", native,
             "-p:Version=" + version, "-p:LakeDevelopment=" + str(args.dev).lower()])
        shutil.copy2(native / "Lake.exe", stage / "Lake.exe")
        shutil.copytree(runtime, resources / "lake-runtime")
        node = stage_node(cache, resources)
        shutil.copy2(bootstrap, resources / "WebView2Setup.exe")
        shutil.copy2(ROOT / "client/windows/README.md", stage / "README.md")
        shutil.copy2(ROOT / "LICENSE-APACHE", licenses / "Lake-APACHE.txt")
        shutil.copy2(ROOT / "web-agent/THIRD_PARTY_NOTICES.md", resources / "THIRD_PARTY_NOTICES.md")
        shutil.copytree(ROOT / "web-agent/licenses", licenses, dirs_exist_ok=True)
        dependencies = dotnet_notices(licenses)
        for binary in stage.rglob("*"):
            if binary.suffix.lower() in {".exe", ".dll", ".node"} and has_go_runtime(binary.read_bytes()):
                raise RuntimeError("Go runtime found in Windows payload: " + binary.relative_to(stage).as_posix())
        executables = [stage / "Lake.exe", resources / "node.exe"]
        for executable in executables:
            amd64_pe(executable)
        provenance = {"version": version, "architecture": "amd64", "development": args.dev, "backendRuntime": "typescript",
                      "dataDirectory": ".lake-dev" if args.dev else ".lake", "portableGit": lock, "node": node,
                      "dotnetPackages": dependencies,
                      "webviewBootstrapper": {"url": bootstrap_url, "sha256": sha(bootstrap)},
                      "executables": {p.relative_to(stage).as_posix(): sha(p) for p in executables}}
        metadata = json.dumps(provenance, indent=2) + "\n"
        (resources / "build.json").write_text(metadata, encoding="utf-8")
        package = output / (name + ".zip")
        with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive_out:
            for path in sorted(stage.rglob("*")):
                if path.is_file():
                    archive_out.write(path, path.relative_to(stage.parent).as_posix())
        assets = [package]
        if nsis:
            installer = output / (name + "-setup.exe")
            product_version = version + ".0" if version.count(".") == 2 else version
            run([nsis, "-V2", "-INPUTCHARSET", "UTF8", *(["-DDEV_BUILD=1"] if args.dev else []), "-DAPP_NAME=" + app_name,
                 "-DUNINSTALL_KEY=" + ("CleanLakesDev" if args.dev else "CleanLakes"), "-DVERSION=" + version,
                 "-DPRODUCT_VERSION=" + product_version, "-DAPP_FILES=" + str(stage / "*"), "-DOUTPUT=" + str(installer),
                 ROOT / "client/windows/installer.nsi"])
            assets.append(installer)
        for path in assets:
            path.with_name(path.name + ".sha256").write_text(sha(path) + "  " + path.name + "\n", encoding="ascii")
            print(str(path))
        (output / "build.json").write_text(metadata, encoding="utf-8")


if __name__ == "__main__":
    main()
