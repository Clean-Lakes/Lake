({ origin, development }) => {
  if (window.top !== window || location.origin !== origin) return;
  const bridge = window.chrome.webview;
  const pending = new Map();
  let sequence = 0;
  bridge.addEventListener("message", ({ data }) => {
    const request = pending.get(data?.id);
    if (!request) return;
    clearTimeout(request.timeout);
    pending.delete(data.id);
    request.resolve(data.value);
  });

  const command = (channel, action) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error("Lake desktop did not respond"));
    }, 10000);
    pending.set(id, { resolve, timeout });
    bridge.postMessage({ id, channel, action });
  });

  Object.defineProperties(window, {
    lakeWindowsChrome: { value: Object.freeze({ command: action => command("chrome", action) }) },
    lakeWindowsDesktop: {
      value: Object.freeze({ platform: "Windows x86_64", development, command: action => command("update", action) }),
    },
  });

  const watchWorkbench = () => {
    if (development) {
      document.documentElement.classList.add("lake-development");
      document.title = "Lake Dev";
      const style = document.createElement("style");
      style.textContent = '.lake-development .brand::after { content: "DEV"; font: 600 10px system-ui; padding: 3px 5px; border: 1px solid var(--border); border-radius: 4px; color: var(--text-secondary); }';
      document.head.append(style);
    }
    const observer = new MutationObserver(check);
    function check() {
      if (!document.querySelector(".app-shell,.gate-shell:not(.startup-loading)")) return;
      observer.disconnect();
      void command("chrome", "ready").catch(() => {});
    }
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    check();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchWorkbench, { once: true });
  else watchWorkbench();
}
