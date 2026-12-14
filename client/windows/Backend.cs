using System.Diagnostics;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace Lake.Windows;

internal sealed class Backend(Profile profile) : IDisposable
{
    private sealed record Runtime(string Origin, string Token, int Pid);
    private sealed record Lifecycle(int Pid, string Home, string DataDirectory, bool Draining, bool Development, bool Production, string BackendRuntime);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly HttpClient Http = new(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false })
        { Timeout = TimeSpan.FromSeconds(4) };
    private const string LifecyclePath = "/api/superagent/lifecycle";
    private Process? child;
    private Runtime? runtime;

    public async Task<Uri> StartAsync(CancellationToken cancellation)
    {
        runtime = await ReadRuntime(cancellation);
        if (runtime is null)
        {
            var resources = Path.Combine(AppContext.BaseDirectory, "resources");
            var program = new ProcessStartInfo(Path.Combine(resources, "node.exe"))
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                WorkingDirectory = resources,
            };
            foreach (var argument in new[]
            {
                Path.Combine(resources, "lake-runtime", "server.cjs"),
                "web", "--home", profile.Home, "--data", profile.Data, "--port", "0",
                profile.Development ? "--dev" : "--production", "--migrate-legacy", "--desktop-owner"
            })
                program.ArgumentList.Add(argument);
            foreach (var name in new[] { "NODE_OPTIONS", "NODE_PATH", "LAKE_WEB_TOKEN", "LAKE_WEB_DEV_ORIGIN", "LAKE_TS_IMPORT_ONLY" })
                program.Environment.Remove(name);
            child = Process.Start(program) ?? throw new InvalidOperationException("无法启动 Lake TypeScript 后端。");
            child.BeginOutputReadLine();
            child.BeginErrorReadLine();
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
            deadline.CancelAfter(TimeSpan.FromSeconds(40));
            while (!deadline.IsCancellationRequested && !child.HasExited)
            {
                var candidate = await ReadRuntime(deadline.Token, child.Id);
                if (candidate is not null)
                {
                    runtime = candidate;
                    break;
                }
                await Task.Delay(150, deadline.Token);
            }
        }
        if (runtime is null)
            throw new InvalidOperationException("Lake 后端未就绪。请退出占用此工作区的旧客户端后重试。");
        return new Uri(runtime.Origin + "/#token=" + runtime.Token);
    }

    private async Task<Runtime?> ReadRuntime(CancellationToken cancellation, int? expectedPid = null)
    {
        var record = new FileInfo(Path.Combine(profile.Data, "runtime.json"));
        try
        {
            if (!PrivateFiles.IsPrivate(record) || record.Length > 4096)
                return null;
            var candidate = JsonSerializer.Deserialize<Runtime>(await File.ReadAllTextAsync(record.FullName, cancellation), Json);
            if (candidate is null || candidate.Pid <= 0 || expectedPid is int pid && candidate.Pid != pid ||
                candidate.Token is null || candidate.Token.Length != 64 || !candidate.Token.All(Uri.IsHexDigit) ||
                !Uri.TryCreate(candidate.Origin, UriKind.Absolute, out var origin) || origin.Scheme != "http" ||
                !origin.Host.Equals("localhost", StringComparison.Ordinal) || origin.Port <= 0 ||
                candidate.Origin != origin.GetLeftPart(UriPartial.Authority))
                return null;
            return await ReadLifecycle(candidate, cancellation) is { Draining: false } ? candidate : null;
        }
        catch (Exception error) when (!cancellation.IsCancellationRequested &&
            error is IOException or UnauthorizedAccessException or JsonException or HttpRequestException or OperationCanceledException)
        {
            return null;
        }
    }

    private HttpRequestMessage LifecycleRequest(Runtime record, HttpMethod method)
    {
        var request = new HttpRequestMessage(method, record.Origin + LifecyclePath);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", record.Token);
        return request;
    }

    private async Task<Lifecycle?> ReadLifecycle(Runtime candidate, CancellationToken cancellation)
    {
        using var request = LifecycleRequest(candidate, HttpMethod.Get);
        using var response = await Http.SendAsync(request, cancellation);
        if (!response.IsSuccessStatusCode)
            return null;
        var value = await response.Content.ReadFromJsonAsync<Lifecycle>(Json, cancellation);
        return value is { BackendRuntime: "typescript" } && value.Pid == candidate.Pid &&
            value.Development == profile.Development && value.Production != profile.Development &&
            Profile.Same(value.Home, profile.Home) && Profile.Same(value.DataDirectory, profile.Data) ? value : null;
    }

    public async Task<bool> StopAsync()
    {
        if (runtime is not { } record)
        {
            child?.StandardInput.Close();
            return true;
        }

        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        try
        {
            using var process = Process.GetProcessById(record.Pid);
            if (process.HasExited)
                return true;
            // Hold the handle to the exact process before sending a drain.
            _ = process.Handle;
            var state = await ReadLifecycle(record, deadline.Token);
            if (state is null)
                return process.HasExited;
            if (!state.Draining)
            {
                using var request = LifecycleRequest(record, HttpMethod.Post);
                request.Content = JsonContent.Create(new { action = "drain" });
                using var response = await Http.SendAsync(request, deadline.Token);
                if ((int)response.StatusCode != 202)
                    return false;
            }
            await process.WaitForExitAsync(deadline.Token);
            return true;
        }
        catch (ArgumentException)
        {
            return true; // The authenticated PID has already exited.
        }
        catch (Exception error) when (error is IOException or HttpRequestException or OperationCanceledException or InvalidOperationException)
        {
            return child?.HasExited == true;
        }
    }

    public void Dispose()
    {
        if (child is null)
            return;
        child.StandardInput.Dispose();
        child.Dispose();
    }
}
