import type { Stats } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { isSea } from "node:sea";

type NativeFunction = (...args: any[]) => any;
type Koffi = {
  load(name: string): { func(declaration: string): NativeFunction };
  decode(value: unknown, type: string): any;
  decode(value: unknown, offset: number, type: string, length?: number): any;
};

let windows: ReturnType<typeof windowsFiles> | undefined;

function windowsFiles() {
  const root = isSea() ? join(dirname(process.execPath), "lake-runtime") : __dirname;
  const native = createRequire(join(root, "server.cjs"));
  const ffi = native(join(root, "native/koffi")) as Koffi;
  const kernel = ffi.load("kernel32.dll"), security = ffi.load("advapi32.dll");
  const localFree = kernel.func("void *LocalFree(void *)");
  const attributes = kernel.func("uint32_t GetFileAttributesW(str16)");
  const closeHandle = kernel.func("int CloseHandle(void *)");
  const currentProcess = kernel.func("void *GetCurrentProcess()");
  const openToken = security.func("int OpenProcessToken(void *, uint32_t, _Out_ void **)");
  const tokenInfo = security.func("int GetTokenInformation(void *, int, void *, uint32_t, _Out_ uint32_t *)");
  const sidLength = security.func("uint32_t GetLengthSid(void *)");
  const equalSid = security.func("int EqualSid(void *, void *)");
  const isSystemSid = security.func("int IsWellKnownSid(void *, int)");
  const sidString = security.func("int ConvertSidToStringSidW(void *, _Out_ void **)");
  const getSecurity = security.func("uint32_t GetNamedSecurityInfoW(str16, int, uint32_t, _Out_ void **, void *, _Out_ void **, void *, _Out_ void **)");
  const getAce = security.func("int GetAce(void *, uint32_t, _Out_ void **)");
  const parseDescriptor = security.func("int ConvertStringSecurityDescriptorToSecurityDescriptorW(str16, uint32_t, _Out_ void **, void *)");
  const setSecurity = security.func("int SetFileSecurityW(str16, uint32_t, void *)");

  const handle = [null], size = [0], string = [null];
  if (!openToken(currentProcess(), 0x0008, handle))
    throw new Error("无法读取 Windows 当前用户令牌");
  let user: Buffer, sid: string;
  try {
    tokenInfo(handle[0], 1, null, 0, size);
    if (!size[0] || size[0] > 65536) throw new Error("Windows 当前用户令牌无效");
    const token = Buffer.alloc(size[0]);
    if (!tokenInfo(handle[0], 1, token, token.length, size))
      throw new Error("Windows 当前用户令牌无效");
    const pointer = ffi.decode(token, "void *");
    user = Buffer.from(ffi.decode(pointer, 0, "uint8_t", sidLength(pointer)));
    if (!sidString(user, string)) throw new Error("Windows 当前用户 SID 无效");
    sid = ffi.decode(string[0], "str16");
    if (!/^S-1-(?:\d+-)+\d+$/.test(sid)) throw new Error("Windows 当前用户 SID 无效");
  } finally {
    if (string[0]) localFree(string[0]);
    closeHandle(handle[0]);
  }

  function inspect(path: string, requirePrivate: boolean, directory = false) {
    const attributesValue: number = attributes(path);
    if (attributesValue === 0xffffffff || (attributesValue & 0x400) !== 0) return false; // FILE_ATTRIBUTE_REPARSE_POINT
    const owner = [null], acl = [null], descriptor = [null];
    try {
      if (getSecurity(path, 1, 0x5, owner, null, acl, null, descriptor) || !owner[0] || !equalSid(owner[0], user))
        return false;
      if (!requirePrivate) return true;
      if (!acl[0]) return false; // A null DACL grants access to everyone.
      const count: number = ffi.decode(acl[0], 4, "uint16_t");
      let allowedUser = false;
      for (let index = 0; index < count; index++) {
        const ace = [null];
        if (!getAce(acl[0], index, ace)) return false;
        const kind: number = ffi.decode(ace[0], "uint8_t");
        if (kind === 1) continue; // ACCESS_DENIED_ACE
        const bytes: number = ffi.decode(ace[0], 2, "uint16_t");
        if (kind !== 0 || bytes < 16) return false;
        const principal = Buffer.from(ffi.decode(ace[0], 8, "uint8_t", bytes - 8));
        const flags: number = ffi.decode(ace[0], 1, "uint8_t");
        if (equalSid(principal, user)) {
          // Secret directories must also pass their private ACL to created files.
          allowedUser ||= !directory || (flags & 0x0f) === 3;
        }
        else if (!isSystemSid(principal, 22)) return false; // WinLocalSystemSid
      }
      return allowedUser;
    } finally {
      if (descriptor[0]) localFree(descriptor[0]);
    }
  }

  function protectDirectory(path: string) {
    if (inspect(path, true, true)) return;
    if (!inspect(path, false)) throw new Error("Lake Windows 数据目录必须归当前用户所有");
    const descriptor = [null];
    if (!parseDescriptor(`D:P(A;OICI;FA;;;${sid})(A;OICI;FA;;;SY)`, 1, descriptor, null))
      throw new Error("无法生成 Lake Windows 私有目录权限");
    try {
      if (!setSecurity(path, 0x80000004, descriptor[0]) || !inspect(path, true, true))
        throw new Error("无法保护 Lake Windows 私有目录");
    } finally { localFree(descriptor[0]); }
  }

  return { inspect, protectDirectory };
}

export function privateFileAccess(path: string, info: Stats) {
  if (info.isSymbolicLink()) return false;
  if (process.platform === "win32") return (windows ??= windowsFiles()).inspect(path, true, info.isDirectory());
  return info.uid === process.getuid?.() && (info.mode & 0o077) === 0;
}

export function protectWindowsDirectory(path: string) {
  (windows ??= windowsFiles()).protectDirectory(path);
}
