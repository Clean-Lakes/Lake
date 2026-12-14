export async function copyChatText(text: string) {
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    return;
  }

  // The clipboard API is unavailable when a guest opens the LAN page over HTTP.
  const focused = document.activeElement;
  const input = document.createElement('textarea');
  input.value = text;
  input.readOnly = true;
  input.tabIndex = -1;
  Object.assign(input.style, {position: 'fixed', inset: '0 auto auto 0', opacity: '0'});
  document.body.append(input);
  try {
    input.focus({preventScroll: true});
    input.select();
    if (!document.execCommand('copy')) throw new Error('Clipboard unavailable');
  } finally {
    input.remove();
    if (focused instanceof HTMLElement) focused.focus({preventScroll: true});
  }
}
