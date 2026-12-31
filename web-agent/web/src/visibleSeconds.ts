// Elapsed labels share a single heartbeat. Always sample wall time on resume
// so suspending presentation never suspends the elapsed duration itself.
const listeners = new Set<(now: number) => void>();
let timer: number | undefined;

function tick() {
  const now = Date.now();
  for (const listener of listeners) listener(now);
}

function visibilityChanged() {
  if (document.hidden) {
    window.clearInterval(timer);
    timer = undefined;
  } else if (timer === undefined) {
    tick();
    timer = window.setInterval(tick, 1000);
  }
}

export function watchVisibleSeconds(listener: (now: number) => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    document.addEventListener('visibilitychange', visibilityChanged);
    visibilityChanged();
  } else if (!document.hidden) listener(Date.now());
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    document.removeEventListener('visibilitychange', visibilityChanged);
    window.clearInterval(timer);
    timer = undefined;
  };
}
