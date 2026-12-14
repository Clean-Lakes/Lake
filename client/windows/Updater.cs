using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Lake.Windows;

internal sealed partial class Updater(Profile profile, Func<Task<bool>> stopBackend, Action quit) : IDisposable
{
    private const string ReleasesUrl = "https://api.github.com/repos/Clean-Lakes/Lake/releases?per_page=100";
    private const long MaxInstallerSize = 512L * 1024 * 1024;
    private const string DevelopmentMessage = "本地测试版：通过本地构建更新";
    private static readonly HttpClient Network = new(new HttpClientHandler { AllowAutoRedirect = false })
        { Timeout = TimeSpan.FromMinutes(20) };
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly CancellationTokenSource shutdown = new();
    private readonly System.Windows.Forms.Timer automatic = new() { Interval = 3000 };
    private State state = new("idle", profile.Version, profile.Development ? DevelopmentMessage : "检查 Lake Windows 正式版本");
    private ReleasePackage? package;
    private bool busy;

    private sealed record State(string Status, string CurrentVersion, string Message, bool UpdateAvailable = false,
        string? Version = null, string? ReleaseNotes = null, int? Progress = null);
    private sealed record Release(string TagName, string TargetCommitish, bool Draft, bool Prerelease, string? Body, Asset[] Assets);
    private sealed record Asset(string Name, long Size, string? Digest, string BrowserDownloadUrl);
    private sealed record ReleasePackage(string Version, string? Notes, Asset Installer, Asset Checksum);
    private sealed record Job(int Pid, long Created, string Version, string File, long Size, string Sha256);

    private static readonly JsonSerializerOptions GitHubJson = new(JsonSerializerDefaults.Web)
        { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };

    public void Start()
    {
        if (profile.Development)
            return;
        CleanCompletedJobs();
        automatic.Tick += (_, _) =>
        {
            automatic.Interval = 300_000;
            CleanCompletedJobs();
            _ = CheckAsync();
        };
        automatic.Start();
    }

    public object Command(string? action, Form window)
    {
        switch (action)
        {
            case "state": break;
            case "check": _ = CheckAsync(); break;
            case "install": _ = InstallAsync(window); break;
            default: throw new InvalidOperationException();
        }
        return state;
    }

    private async Task CheckAsync()
    {
        if (busy || shutdown.IsCancellationRequested || profile.Development)
            return;
        busy = true;
        state = state with { Status = "checking", Message = "正在检查 Windows 正式版本…", Progress = null };
        try
        {
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(shutdown.Token);
            deadline.CancelAfter(TimeSpan.FromSeconds(30));
            using var response = await GetAsync(new Uri(ReleasesUrl), true, deadline.Token);
            var bytes = await ReadLimitedAsync(response, 4 * 1024 * 1024, deadline.Token);
            var releases = JsonSerializer.Deserialize<Release[]>(bytes, GitHubJson) ?? [];
            var current = Version.Parse(profile.Version);
            var stable = releases.Where(release => !release.Draft && !release.Prerelease && release.TargetCommitish == "master" && ParseTag(release.TagName) is not null);
            package = stable.OrderByDescending(release => ParseTag(release.TagName))
                .Where(release => ParseTag(release.TagName)! > current).Select(Package).FirstOrDefault(candidate => candidate is not null);
            state = package is { } available
                ? new State("available", profile.Version, $"发现 Lake {available.Version}", true, available.Version, available.Notes)
                : new State("current", profile.Version, "当前已是最新的 Windows 兼容版本", ReleaseNotes: stable.FirstOrDefault(release => ParseTag(release.TagName) == current)?.Body);
        }
        catch (Exception error) when (error is IOException or HttpRequestException or JsonException or OperationCanceledException or InvalidOperationException)
        {
            state = state with { Status = "error", Message = "无法检查更新，请稍后重试。" };
        }
        finally { busy = false; }
    }

    private static Version? ParseTag(string? tag) =>
        tag is not null && ReleaseTag().IsMatch(tag) && Version.TryParse(tag[1..], out var version) ? version : null;

    private static ReleasePackage? Package(Release release)
    {
        var version = release.TagName[1..];
        var name = $"Lake-{version}-windows-x86_64-setup.exe";
        var installer = release.Assets?.SingleOrDefault(asset => asset.Name == name);
        var checksum = release.Assets?.SingleOrDefault(asset => asset.Name == name + ".sha256");
        if (installer is not { Size: > 0 and <= MaxInstallerSize, Digest: not null } ||
            !Digest().IsMatch(installer.Digest) || checksum is not { Size: > 0 and <= 1024 } ||
            !AssetUrl(installer, release.TagName) || !AssetUrl(checksum, release.TagName))
            return null;
        return new ReleasePackage(version, release.Body, installer, checksum);
    }

    private static bool AssetUrl(Asset asset, string tag) =>
        asset.BrowserDownloadUrl == $"https://github.com/Clean-Lakes/Lake/releases/download/{tag}/{asset.Name}";

    private async Task InstallAsync(Form window)
    {
        if (busy || shutdown.IsCancellationRequested || profile.Development || package is not { } selected)
            return;
        busy = true;
        var root = Path.Combine(profile.Home, "updates", "windows-typescript");
        DirectoryInfo? work = null;
        Process? helper = null;
        var handoff = false;
        try
        {
            if (MessageBox.Show(window, $"安装 Lake {selected.Version}？Lake 会先停止后端并保留用户数据，安装后重新打开。",
                    "安装 Lake 更新", MessageBoxButtons.YesNo, MessageBoxIcon.Information, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
                return;

            state = state with { Status = "downloading", Message = "正在下载安装包…", Progress = 0 };
            PrivateFiles.CreateDirectory(Path.GetDirectoryName(root)!);
            PrivateFiles.CreateDirectory(root);
            work = PrivateFiles.CreateDirectory(Path.Combine(root, "job-" + Guid.NewGuid().ToString("N")));
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(shutdown.Token);
            deadline.CancelAfter(TimeSpan.FromMinutes(20));
            var cancellation = deadline.Token;
            string expected = selected.Installer.Digest!["sha256:".Length..];
            using (var sum = await GetAsync(new Uri(selected.Checksum.BrowserDownloadUrl), false, cancellation))
            {
                var text = await ReadLimitedAsync(sum, (int)selected.Checksum.Size, cancellation);
                var tokens = System.Text.Encoding.UTF8.GetString(text).Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
                if (text.Length != selected.Checksum.Size || tokens.Length != 2 ||
                    !expected.Equals(tokens[0], StringComparison.OrdinalIgnoreCase) || tokens[1] != selected.Installer.Name)
                    throw new InvalidDataException();
            }

            var installer = Path.Combine(work.FullName, selected.Installer.Name);
            using (var response = await GetAsync(new Uri(selected.Installer.BrowserDownloadUrl), false, cancellation))
            await using (var input = await response.Content.ReadAsStreamAsync(cancellation))
            await using (var output = new FileStream(installer, FileMode.CreateNew, FileAccess.Write, FileShare.None, bufferSize: 131072, useAsync: true))
            using (var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256))
            {
                var length = selected.Installer.Size;
                if (response.Content.Headers.ContentLength is long reported && reported != length)
                    throw new InvalidDataException();
                var buffer = new byte[131072];
                long total = 0;
                while (true)
                {
                    var count = await input.ReadAsync(buffer, cancellation);
                    if (count == 0)
                        break;
                    total += count;
                    if (total > length)
                        throw new InvalidDataException();
                    hash.AppendData(buffer, 0, count);
                    await output.WriteAsync(buffer.AsMemory(0, count), cancellation);
                    state = state with { Progress = (int)(total * 99 / length) };
                }
                if (total != length || !expected.Equals(Convert.ToHexString(hash.GetHashAndReset()), StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
                output.Flush(flushToDisk: true);
            }

            state = state with { Status = "verifying", Message = "正在准备安装…", Progress = 100 };
            using var parent = Process.GetCurrentProcess();
            var job = new Job(parent.Id, parent.StartTime.ToUniversalTime().Ticks, selected.Version, selected.Installer.Name,
                selected.Installer.Size, expected);
            var jobPath = Path.Combine(work.FullName, "update.json");
            File.WriteAllText(jobPath, JsonSerializer.Serialize(job, Json));
            var helperPath = Path.Combine(work.FullName, "update-helper.exe");
            File.Copy(Environment.ProcessPath!, helperPath);
            var start = new ProcessStartInfo(helperPath) { UseShellExecute = false };
            start.ArgumentList.Add("--install-update");
            start.ArgumentList.Add(jobPath);
            start.Environment["LAKE_HOME"] = profile.Home;
            helper = Process.Start(start) ?? throw new InvalidOperationException();
            using var prepare = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
            prepare.CancelAfter(TimeSpan.FromSeconds(15));
            while (!Marker(work, "ready"))
            {
                if (helper.HasExited)
                    throw new InvalidOperationException();
                await Task.Delay(100, prepare.Token);
            }
            if (!await stopBackend())
                throw new InvalidOperationException();
            WriteMarker(work, "apply");
            handoff = true;
            state = state with { Status = "installing", Message = "正在安装…" };
            quit();
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or HttpRequestException or
            OperationCanceledException or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            state = state with { Status = "error", Message = "更新未完成，现有安装保留。请重新检查更新。", Progress = null };
        }
        finally
        {
            if (!handoff && work is not null)
            {
                if (helper is null || helper.HasExited)
                    DeleteJob(work);
                else
                    TryWriteMarker(work, "abort");
            }
            helper?.Dispose();
            busy = false;
        }
    }

    private static bool Marker(DirectoryInfo work, string name) => PrivateFiles.IsPrivate(new FileInfo(Path.Combine(work.FullName, name)));
    private static void WriteMarker(DirectoryInfo work, string name)
    {
        using var marker = new FileStream(Path.Combine(work.FullName, name), FileMode.CreateNew, FileAccess.Write);
        marker.Flush(flushToDisk: true);
    }
    private static void TryWriteMarker(DirectoryInfo work, string name)
    {
        try { WriteMarker(work, name); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    public static int Apply(Profile profile, string path)
    {
        try
        {
            var root = new DirectoryInfo(Path.Combine(profile.Home, "updates", "windows-typescript"));
            var file = new FileInfo(path);
            var work = file.Directory!;
            if (file.Name != "update.json" || !Profile.Same(work.Parent!.FullName, root.FullName) ||
                !JobName().IsMatch(work.Name) || !PrivateFiles.IsPrivate(root) || !PrivateFiles.IsPrivate(work) ||
                !PrivateFiles.IsPrivate(file) || file.Length > 4096)
                return 1;
            var job = JsonSerializer.Deserialize<Job>(File.ReadAllText(path), Json);
            if (job is null || ParseTag("v" + job.Version) is not { } version || version <= Version.Parse(profile.Version) ||
                job.File != $"Lake-{job.Version}-windows-x86_64-setup.exe" || job.Size is <= 0 or > MaxInstallerSize ||
                job.Sha256 is null || !Digest().IsMatch("sha256:" + job.Sha256))
                return 1;
            using var parent = Process.GetProcessById(job.Pid);
            _ = parent.Handle;
            if (parent.StartTime.ToUniversalTime().Ticks != job.Created)
                return 1;

            var installer = new FileInfo(Path.Combine(work.FullName, job.File));
            using (var verified = new FileStream(installer.FullName, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (!PrivateFiles.IsPrivate(installer) || verified.Length != job.Size ||
                    !job.Sha256.Equals(Convert.ToHexString(SHA256.HashData(verified)), StringComparison.OrdinalIgnoreCase))
                    return 1;
                WriteMarker(work, "ready");
                var timeout = Stopwatch.StartNew();
                while (!parent.WaitForExit(100) && timeout.Elapsed < TimeSpan.FromMinutes(2) && !Marker(work, "abort")) { }
                if (!parent.HasExited || !Marker(work, "apply") || Marker(work, "abort"))
                    return 1;
                var start = new ProcessStartInfo(installer.FullName) { UseShellExecute = false };
                start.ArgumentList.Add("/S");
                start.ArgumentList.Add("/LAKEUPDATE");
                using var setup = Process.Start(start);
                if (setup is null)
                    return 1;
                setup.WaitForExit();
                if (setup.ExitCode != 0)
                    return 1;
            }
            WriteMarker(work, "completed");
            return 0;
        }
        catch (Exception)
        {
            return 1;
        }
    }

    private void CleanCompletedJobs()
    {
        var root = new DirectoryInfo(Path.Combine(profile.Home, "updates", "windows-typescript"));
        try
        {
            if (!PrivateFiles.IsPrivate(root))
                return;
            foreach (var folder in root.EnumerateDirectories("job-*"))
            {
                if (!JobName().IsMatch(folder.Name) || !PrivateFiles.IsPrivate(folder) || !Marker(folder, "completed"))
                    continue;
                DeleteJob(folder);
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static void DeleteJob(DirectoryInfo folder)
    {
        try
        {
            var files = folder.EnumerateFileSystemInfos().ToArray();
            if (files.Any(entry => entry is not FileInfo || !PrivateFiles.IsPrivate(entry) ||
                entry.Name is not ("update.json" or "update-helper.exe" or "ready" or "apply" or "abort" or "completed") &&
                !InstallerName().IsMatch(entry.Name)))
                return;
            foreach (var entry in files.OrderBy(entry => entry.Name == "completed"))
                entry.Delete();
            folder.Delete();
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static async Task<HttpResponseMessage> GetAsync(Uri uri, bool api, CancellationToken cancellation)
    {
        for (var redirects = 0; redirects < 6; redirects++)
        {
            if (uri.Scheme != "https" || !uri.IsDefaultPort || uri.UserInfo.Length != 0 ||
                (api ? uri.Host != "api.github.com" : uri.Host is not ("github.com" or "release-assets.githubusercontent.com" or "objects.githubusercontent.com")))
                throw new InvalidDataException();
            using var request = new HttpRequestMessage(HttpMethod.Get, uri);
            request.Headers.UserAgent.ParseAdd("Lake-Windows-Updater");
            request.Headers.Accept.ParseAdd(api ? "application/vnd.github+json" : "application/octet-stream");
            var response = await Network.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellation);
            if (response.StatusCode == HttpStatusCode.OK)
                return response;
            var next = response.Headers.Location;
            var statusCode = (int)response.StatusCode;
            response.Dispose();
            if (api || statusCode is not (301 or 302 or 303 or 307 or 308) || next is null)
                throw new InvalidDataException();
            uri = new Uri(uri, next);
        }
        throw new InvalidDataException();
    }

    private static async Task<byte[]> ReadLimitedAsync(HttpResponseMessage response, int limit, CancellationToken cancellation)
    {
        await using var input = await response.Content.ReadAsStreamAsync(cancellation);
        var buffer = new byte[limit + 1];
        var read = await input.ReadAtLeastAsync(buffer, buffer.Length, false, cancellation);
        return read > limit ? throw new InvalidDataException() : buffer[..read];
    }

    public void Dispose()
    {
        automatic.Dispose();
        shutdown.Cancel();
        shutdown.Dispose();
    }

    [GeneratedRegex(@"^v\d+\.\d+\.\d+(?:\.\d+)?$", RegexOptions.CultureInvariant)] private static partial Regex ReleaseTag();
    [GeneratedRegex(@"^sha256:[0-9a-fA-F]{64}$", RegexOptions.CultureInvariant)] private static partial Regex Digest();
    [GeneratedRegex(@"^job-[0-9a-f]{32}$", RegexOptions.CultureInvariant)] private static partial Regex JobName();
    [GeneratedRegex(@"^Lake-\d+\.\d+\.\d+(?:\.\d+)?-windows-x86_64-setup\.exe$", RegexOptions.CultureInvariant)] private static partial Regex InstallerName();
}
