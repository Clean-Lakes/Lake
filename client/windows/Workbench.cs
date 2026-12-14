using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Lake.Windows;

internal sealed class Workbench : Form
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);
    private const int ExitMenuItem = 0x1ff0;
    private readonly Profile profile;
    private readonly Backend backend;
    private readonly Updater updater;
    private readonly WebView2 web = new() { Dock = DockStyle.Fill };
    private readonly NotifyIcon tray;
    private readonly CancellationTokenSource lifetime = new();
    private readonly TaskCompletionSource ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly RegisteredWaitHandle activate;
    private readonly RegisteredWaitHandle stop;
    private string? origin;
    private bool stopping;
    private bool allowClose;
    private bool disposed;

    public int ExitCode { get; private set; }

    public Workbench(Profile profile, EventWaitHandle showSignal, EventWaitHandle stopSignal)
    {
        this.profile = profile;
        backend = new Backend(profile);
        updater = new Updater(profile, StopBackendAsync, FinishExit);
        Text = profile.Title;
        Icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!);
        MinimumSize = new Size(700, 480);
        ClientSize = new Size(1200, 790);
        StartPosition = FormStartPosition.CenterScreen;
        Controls.Add(web);
        var menu = new ContextMenuStrip();
        menu.Items.Add("显示工作台", null, (_, _) => RestoreWindow());
        menu.Items.Add("退出 Lake", null, async (_, _) => await RequestExitAsync());
        tray = new NotifyIcon { Icon = Icon, Text = profile.Title, ContextMenuStrip = menu };
        tray.DoubleClick += (_, _) => RestoreWindow();

        _ = Handle;
        var cloak = 1;
        DwmSetWindowAttribute(Handle, 13, ref cloak, sizeof(int));
        var systemMenu = GetSystemMenu(Handle, false);
        AppendMenu(systemMenu, 0x800, 0, null);
        AppendMenu(systemMenu, 0, ExitMenuItem, "退出 Lake");
        activate = ThreadPool.RegisterWaitForSingleObject(showSignal, (_, _) => Dispatch(RestoreWindow), null, Timeout.Infinite, false);
        stop = ThreadPool.RegisterWaitForSingleObject(stopSignal, (_, _) => Dispatch(async () => await RequestExitAsync()), null, Timeout.Infinite, false);
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
            // Remove the caption while retaining the system menu and resize frame.
            parameters.Style = parameters.Style & ~0x00c00000 | 0x000f0000;
            return parameters;
        }
    }

    protected override async void OnShown(EventArgs args)
    {
        base.OnShown(args);
        try
        {
            var endpoint = await backend.StartAsync(lifetime.Token);
            origin = endpoint.GetLeftPart(UriPartial.Authority);
            var browserProfile = PrivateFiles.CreateDirectory(Path.Combine(profile.Home, "windows-webview"));
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: browserProfile.FullName);
            lifetime.Token.ThrowIfCancellationRequested();
            await web.EnsureCoreWebView2Async(environment);
            lifetime.Token.ThrowIfCancellationRequested();
            var core = web.CoreWebView2;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultScriptDialogsEnabled = false;
            core.NavigationStarting += (_, e) =>
            {
                if (SameOrigin(e.Uri))
                    return;
                e.Cancel = true;
                if (e.IsUserInitiated)
                    OpenExternal(e.Uri);
            };
            core.NewWindowRequested += (_, e) =>
            {
                e.Handled = true;
                if (e.IsUserInitiated)
                    OpenExternal(e.Uri);
            };
            core.WebMessageReceived += ReceiveMessage;
            core.NavigationCompleted += (_, e) =>
            {
                if (!e.IsSuccess && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                    ready.TrySetException(new InvalidOperationException("Lake 工作台页面加载失败。"));
            };

            using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Lake.WorkbenchBridge")!;
            using var reader = new StreamReader(stream);
            var script = await reader.ReadToEndAsync(lifetime.Token);
            var configuration = JsonSerializer.Serialize(new { origin, development = profile.Development });
            await core.AddScriptToExecuteOnDocumentCreatedAsync($"({script})({configuration});");
            core.Navigate(endpoint.AbsoluteUri);
            await ready.Task.WaitAsync(TimeSpan.FromSeconds(30), lifetime.Token);
            RestoreWindow();
            tray.Visible = true;
            updater.Start();
        }
        catch (OperationCanceledException) when (lifetime.IsCancellationRequested) { }
        catch (Exception error)
        {
            ExitCode = 1;
            MessageBox.Show(error is InvalidOperationException ? error.Message : "Lake 工作台未能加载。请检查 WebView2 和本机工作区后重试。",
                profile.Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            FinishExit();
        }
    }

    private bool SameOrigin(string value) => Uri.TryCreate(value, UriKind.Absolute, out var uri) &&
        uri.GetLeftPart(UriPartial.Authority) == origin && string.IsNullOrEmpty(uri.UserInfo);

    private static void OpenExternal(string value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) ||
            uri.Scheme is not ("http" or "https") || !string.IsNullOrEmpty(uri.UserInfo))
            return;
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception) { }
    }

    private void ReceiveMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs message)
    {
        if (!SameOrigin(message.Source) || message.WebMessageAsJson.Length > 512)
            return;
        try
        {
            using var json = JsonDocument.Parse(message.WebMessageAsJson);
            var root = json.RootElement;
            if (!root.GetProperty("id").TryGetInt32(out var id) || id < 1)
                return;
            var action = root.GetProperty("action").GetString();
            object value = root.GetProperty("channel").GetString() switch
            {
                "chrome" => Chrome(action),
                "update" => updater.Command(action, this),
                _ => throw new InvalidOperationException(),
            };
            if (web.Source is { IsAbsoluteUri: true } current && SameOrigin(current.AbsoluteUri))
                web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, value }, WebJson));
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or KeyNotFoundException)
        {
            // Only the top-level workbench has the bridge. Unknown messages
            // never become native commands.
        }
    }

    private string Chrome(string? action)
    {
        switch (action)
        {
            case "state": return WindowState == FormWindowState.Maximized ? "maximized" : "normal";
            case "ready": ready.TrySetResult(); break;
            case "drag":
                // Run after replying so the drag loop doesn't block the bridge.
                Dispatch(() =>
                {
                    ReleaseCapture();
                    SendMessage(Handle, 0x00a1, 2, IntPtr.Zero);
                });
                break;
            case "minimize": WindowState = FormWindowState.Minimized; break;
            case "maximize": WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized; break;
            case "close": Close(); break;
            default: throw new InvalidOperationException();
        }
        return "";
    }

    protected override void OnFormClosing(FormClosingEventArgs args)
    {
        if (!allowClose && args.CloseReason == CloseReason.UserClosing)
        {
            args.Cancel = true;
            if (tray.Visible && FindWindow("Shell_TrayWnd", null) != IntPtr.Zero)
                Hide();
            else if (ready.Task.IsCompletedSuccessfully)
                WindowState = FormWindowState.Minimized;
            else
                Dispatch(async () => await RequestExitAsync());
        }
        base.OnFormClosing(args);
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == 0x0112 && message.WParam == ExitMenuItem)
        {
            Dispatch(async () => await RequestExitAsync());
            return;
        }
        base.WndProc(ref message);
    }

    private void Dispatch(Action run)
    {
        if (!IsDisposed && IsHandleCreated)
            try { BeginInvoke(run); } catch (InvalidOperationException) { }
    }

    private void RestoreWindow()
    {
        if (!ready.Task.IsCompletedSuccessfully || allowClose)
            return;
        var cloak = 0;
        DwmSetWindowAttribute(Handle, 13, ref cloak, sizeof(int));
        Show();
        if (WindowState == FormWindowState.Minimized)
            WindowState = FormWindowState.Normal;
        Activate();
    }

    private async Task<bool> StopBackendAsync()
    {
        if (stopping)
            return false;
        stopping = true;
        try { return await backend.StopAsync(); }
        finally { stopping = false; }
    }

    private async Task RequestExitAsync()
    {
        if (stopping || allowClose)
            return;
        if (await StopBackendAsync())
            FinishExit();
        else
            MessageBox.Show(this, "Lake 后端仍在停止，请稍候再退出。", profile.Title, MessageBoxButtons.OK, MessageBoxIcon.Information);
    }

    private void FinishExit()
    {
        if (allowClose)
            return;
        allowClose = true;
        lifetime.Cancel();
        Close();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !disposed)
        {
            disposed = true;
            activate.Unregister(null);
            stop.Unregister(null);
            lifetime.Cancel();
            tray.Dispose();
            updater.Dispose();
            web.Dispose();
            backend.Dispose();
            lifetime.Dispose();
        }
        base.Dispose(disposing);
    }

    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
    [DllImport("user32.dll", EntryPoint = "FindWindowW", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindow(string windowClass, string? windowTitle);
    [DllImport("user32.dll")] private static extern bool ReleaseCapture();
    [DllImport("user32.dll", EntryPoint = "SendMessageW")] private static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] private static extern IntPtr GetSystemMenu(IntPtr hwnd, bool revert);
    [DllImport("user32.dll", EntryPoint = "AppendMenuW", CharSet = CharSet.Unicode)]
    private static extern bool AppendMenu(IntPtr menu, uint flags, nuint id, string? text);
}
