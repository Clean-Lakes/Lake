import { isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";

const isPrivateIPv4 = (address: string | undefined): address is string => {
  if (!address) return false;
  const normalized = address.startsWith("::ffff:") ? address.slice(7) : address;
  if (!isIPv4(normalized)) return false;
  const [first, second] = normalized.split(".").map(Number);
  return (
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
};

export const localOrPrivateIPv4 = (address: string | undefined): string | undefined => {
  if (!address) return undefined;
  if (address === "::1") return "127.0.0.1";
  const normalized = address.startsWith("::ffff:") ? address.slice(7) : address;
  if (isIPv4(normalized) && (normalized.startsWith("127.") || isPrivateIPv4(normalized))) return normalized;
};

/** Select the preferred private IPv4 interface for a LAN listener. */
export function detectLanIPv4(): string | null {
  const interfaces = networkInterfaces();
  const candidates: { address: string; priority: number }[] = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (String(entry.family) !== "IPv4" || entry.internal || !isPrivateIPv4(entry.address)) continue;
      let priority = 3;
      if (/^(en0|en1|eth0|wlan0)$/i.test(name)) priority = 0;
      else if (/^(en\d+|eth\d+)$/i.test(name)) priority = 1;
      else if (/^(utun|bridge|awdl|llw|anpi|docker|veth)/i.test(name)) priority = 4;
      else priority = 2;
      candidates.push({ address: entry.address, priority });
    }
  }
  candidates.sort((a, b) => a.priority - b.priority || a.address.localeCompare(b.address));
  return candidates[0]?.address ?? null;
}
