// The transcript observes the outside of the reply for scroll following.
// Resizing that ancestor during ResizeObserver delivery causes a feedback
// loop. Keep only the last inner size and let CSS retarget one height change
// on the next frame, without forcing layout or restarting the transition.
export function observeReplyHeight(box: HTMLElement, inner: HTMLElement, nestedMotion: () => boolean) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame: number | undefined;
  let target = 0;
  const apply = () => {
    frame = undefined;
    box.style.height = target > 0 && !document.hidden && !motion.matches && !nestedMotion()
      ? `${target}px` : '';
  };
  const observer = new ResizeObserver(([entry]) => {
    if (!entry || document.hidden || motion.matches) return;
    target = entry.borderBoxSize?.[0]?.blockSize ?? inner.offsetHeight;
    if (frame === undefined) frame = requestAnimationFrame(apply);
  });
  const reset = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    observer.disconnect();
    box.style.height = '';
  };
  const sync = () => {
    reset();
    if (!document.hidden && !motion.matches) observer.observe(inner, {box: 'border-box'});
  };
  motion.addEventListener('change',sync);
  document.addEventListener('visibilitychange',sync);
  sync();
  return () => {
    reset();
    motion.removeEventListener('change',sync);
    document.removeEventListener('visibilitychange',sync);
  };
}
