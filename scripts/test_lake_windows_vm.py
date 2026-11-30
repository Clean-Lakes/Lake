#!/usr/bin/env python3
"""Run precompiled x64 package tests in an existing Parallels Windows VM.

Uses standard guest commands and never changes PowerShell execution policy.
The guest verifier opens a temporary Windows profile and never launches an installed Lake.
"""
import argparse
import base64
import hashlib
import json
import pathlib
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--vm", default="Windows 11")
    parser.add_argument("--version", default=(ROOT / "VERSION").read_text().strip())
    parser.add_argument("--shared-repo", default=r"\\Mac\Home\Desktop\Lake")
    parser.add_argument("--report", type=pathlib.Path, required=True)
    parser.add_argument("--dev", action="store_true")
    args = parser.parse_args()
    report = {"version": args.version, "development": args.dev, "binaryArchitecture": "amd64", "phase": "preparing", "verification": None}
    app_name = "Lake Dev" if args.dev else "Lake"
    stem = f"Lake-{'Dev-' if args.dev else ''}{args.version}-windows-x86_64"
    directory = ROOT / "dist/windows" / args.version / "x86_64"
    if args.dev:
        directory = directory / "dev"
    package = directory / (stem + ".zip")
    with package.open("rb") as stream:
        report["packageSHA256"] = hashlib.file_digest(stream, "sha256").hexdigest()

    def save():
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")

    def guest(code):
        prefix = "$ProgressPreference='SilentlyContinue';$OutputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new();"
        encoded = base64.b64encode((prefix + code).encode("utf-16le")).decode()
        assert len(encoded) < 7500, "Split guest commands to respect the Parallels argument limit"
        result = subprocess.run(["prlctl", "exec", args.vm, "--current-user", "powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], capture_output=True)
        if result.returncode != 0:
            raise RuntimeError("Guest command failed: " + result.stdout.decode("utf-8", errors="replace")[-1000:] + result.stderr.decode("utf-8", errors="replace")[-1000:])
        return result.stdout.decode("utf-8-sig").strip()

    save()
    try:
        # Use the same package and native smoke test as Windows CI. The guest
        # must have Python 3.12+ and the current WebView2 runtime installed.
        report["phase"] = "testing"
        save()
        repo = literal(args.shared_repo)
        python = "$python=(Get-Command py.exe -ErrorAction Stop).Source;"
        probe = ("$ErrorActionPreference='Stop';" + python + "$repo=" + repo + ";"
                 "$report=Join-Path $env:TEMP ('lake-package-'+[guid]::NewGuid()+'.json');"
                 "& $python -3 (Join-Path $repo 'scripts/test_lake_windows_package.py') --run --zip-only "
                 + ("--dev " if args.dev else "") + "--version " + literal(args.version) + " --report $report | Out-Null;"
                 "if($LASTEXITCODE -ne 0){exit $LASTEXITCODE};Get-Content -LiteralPath $report -Raw;"
                 "Remove-Item -LiteralPath $report")
        evidence = json.loads(guest(probe))
        report.update(phase="complete", passed=evidence.get("passed", False), verification=evidence)
        save()
        if not report["passed"]:
            raise SystemExit(1)
    except Exception as error:
        report.update(phase="failed", error=str(error))
        save()
        raise


if __name__ == "__main__":
    main()
