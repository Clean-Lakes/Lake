using System.Diagnostics;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using Microsoft.Web.WebView2.Core;

namespace Lake.Windows;

internal static class Program
{
    [STAThread]
    private static int Main(string[] arguments)
    {
        if (arguments is ["--check-webview"])
        {
            try
            {
                return string.IsNullOrEmpty(CoreWebView2Environment.GetAvailableBrowserVersionString()) ? 1 : 0;
            }
            catch (Exception)
            {
                return 1;
            }
        }

        try
        {
            var profile = Profile.Load();
            if (arguments is ["--install-update", var job])
                return profile.Development ? 1 : Updater.Apply(profile, job);
            if (arguments is ["--stop"])
                return Signal(profile, "stop", allowAbsent: true) ? 0 : 1;
            if (arguments.Length != 0)
                return 2;

            using var owner = new Mutex(true, profile.Name("owner"), out var first);
            if (!first)
            {
                // The first process may be between acquiring the mutex and
                // registering its activation event.
                for (var attempt = 0; attempt < 50; attempt++)
                {
                    if (Signal(profile, "show"))
                        return 0;
                    Thread.Sleep(100);
                }
                throw new InvalidOperationException("Lake 已在此工作区启动，请从任务栏或托盘打开。");
            }

            using var activate = new EventWaitHandle(false, EventResetMode.AutoReset, profile.Name("show"));
            using var stop = new EventWaitHandle(false, EventResetMode.AutoReset, profile.Name("stop"));
            Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using var window = new Workbench(profile, activate, stop);
            Application.Run(window);
            return window.ExitCode;
        }
        catch (Exception error)
        {
            MessageBox.Show(error is InvalidOperationException ? error.Message : "Lake 无法启动，请确认安装完整且工作区可用。",
                "Lake", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static bool Signal(Profile profile, string name, bool allowAbsent = false)
    {
        if (!EventWaitHandle.TryOpenExisting(profile.Name(name), out var signal))
            return allowAbsent;
        using (signal)
            return signal.Set();
    }
}

internal sealed record Profile(string Home, string Data, string Version, bool Development, string Instance)
{
    public string Title => $"Lake{(Development ? " Dev" : "")} {Version}";
    public string Name(string suffix) => $@"Local\CleanLakes.{Instance}.{suffix}";

    public static Profile Load()
    {
#if LAKE_DEV
        const bool development = true;
#else
        const bool development = false;
#endif
        var profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var release = CanonicalPath(Path.Combine(profile, ".lake"));
        var dev = CanonicalPath(Path.Combine(profile, ".lake-dev"));
        var requested = Environment.GetEnvironmentVariable(development ? "LAKE_DEV_HOME" : "LAKE_HOME");
        var home = CanonicalPath(string.IsNullOrWhiteSpace(requested) ? (development ? dev : release) : requested);
        var data = CanonicalPath(Path.Combine(home, "web-agent"));
        var foreign = development ? release : dev;
        if (Within(foreign, home) || !Within(home, data) || Same(home, data) || Within(foreign, data) ||
            Same(home, CanonicalPath(profile)) || Same(home, Path.GetPathRoot(home)!))
            throw new InvalidOperationException("请为 Lake 与 Lake Dev 使用各自独立的专用数据目录。");

        using var identity = WindowsIdentity.GetCurrent();
        var instance = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(identity.User!.Value + "|" + home.ToUpperInvariant())));
        var version = FileVersionInfo.GetVersionInfo(Environment.ProcessPath!).ProductVersion!.Split('+')[0];
        return new Profile(home, data, version, development, instance);
    }

    public static bool Same(string left, string right) => StringComparer.OrdinalIgnoreCase.Equals(left, right);

    public static bool Within(string root, string path) => Same(root, path) ||
        path.StartsWith(Path.TrimEndingDirectorySeparator(root) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);

    // Resolve reparse points at every existing ancestor before creating a
    // mutex or touching a profile. The TypeScript runtime checks them again.
    private static string CanonicalPath(string path)
    {
        path = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
        var parent = Path.GetDirectoryName(path);
        if (parent is null)
            return path;
        var directory = new DirectoryInfo(Path.Combine(CanonicalPath(parent), Path.GetFileName(path)));
        try { return directory.ResolveLinkTarget(returnFinalTarget: true)?.FullName ?? directory.FullName; }
        catch (FileNotFoundException) { return directory.FullName; }
        catch (DirectoryNotFoundException) { return directory.FullName; }
    }
}

internal static class PrivateFiles
{
    private static readonly SecurityIdentifier SystemUser = new(WellKnownSidType.LocalSystemSid, null);

    public static bool IsPrivate(FileSystemInfo entry)
    {
        if (!entry.Exists || (entry.Attributes & FileAttributes.ReparsePoint) != 0)
            return false;
        using var identity = WindowsIdentity.GetCurrent();
        var user = identity.User;
        var security = entry is DirectoryInfo directory
            ? (FileSystemSecurity)directory.GetAccessControl(AccessControlSections.Owner | AccessControlSections.Access)
            : ((FileInfo)entry).GetAccessControl(AccessControlSections.Owner | AccessControlSections.Access);
        if (!Equals(security.GetOwner(typeof(SecurityIdentifier)), user))
            return false;
        var allowed = security.GetAccessRules(true, true, typeof(SecurityIdentifier))
            .OfType<FileSystemAccessRule>().Where(rule => rule.AccessControlType == AccessControlType.Allow).ToArray();
        return allowed.Any(rule => Equals(rule.IdentityReference, user)) &&
            allowed.All(rule => Equals(rule.IdentityReference, user) || Equals(rule.IdentityReference, SystemUser));
    }

    public static DirectoryInfo CreateDirectory(string directory)
    {
        var entry = new DirectoryInfo(directory);
        if (!entry.Exists)
        {
            using var identity = WindowsIdentity.GetCurrent();
            var user = identity.User!;
            var security = new DirectorySecurity();
            security.SetOwner(user);
            security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
            foreach (var principal in new[] { user, SystemUser })
                security.AddAccessRule(new FileSystemAccessRule(principal, FileSystemRights.FullControl,
                    InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
            entry.Create(security);
        }
        if (!IsPrivate(entry))
            throw new InvalidOperationException("Lake 数据目录的 Windows 访问权限无效。");
        return entry;
    }
}
