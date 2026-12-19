import type { NetworkInterfaceInfo } from "node:os";

const SKIP_NAME = /virtualbox|vmware|vethernet|hyper-v|wsl|docker|loopback/i;

function inHostOnlyRange(address: string): boolean {
  const parts = address.split(".").map((p) => Number(p));
  return parts.length === 4 && parts[0] === 192 && parts[1] === 168 && parts[2] === 56;
}

function isIpv4(info: NetworkInterfaceInfo): boolean {
  return (info.family === "IPv4" || (info.family as unknown) === 4) && !info.internal;
}

/** Rank LAN IPv4 addresses: skip virtual adapters and 192.168.56.0/24; prefer the rest. */
export function rankLanAddresses(ifaces: NodeJS.Dict<NetworkInterfaceInfo[]>): string[] {
  const preferred: string[] = [];
  const skipped: string[] = [];
  for (const [name, list] of Object.entries(ifaces)) {
    const skipName = SKIP_NAME.test(name);
    for (const a of list ?? []) {
      if (!isIpv4(a)) continue;
      if (skipName || inHostOnlyRange(a.address)) skipped.push(a.address);
      else preferred.push(a.address);
    }
  }
  return preferred.length > 0 ? preferred : skipped;
}
