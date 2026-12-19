import { describe, expect, it } from "vitest";
import type { NetworkInterfaceInfo } from "node:os";
import { rankLanAddresses } from "../src/cli/lan.js";

function ipv4(address: string, internal = false): NetworkInterfaceInfo {
  return {
    address,
    netmask: "255.255.255.0",
    family: "IPv4",
    mac: "00:00:00:00:00:00",
    internal,
    cidr: `${address}/24`,
  };
}

describe("LAN adapter ranking for default asset host", () => {
  it("prefers a real LAN adapter over VirtualBox-style host-only (192.168.56.1 first)", () => {
    const ranked = rankLanAddresses({
      "VirtualBox Host-Only Ethernet Adapter": [ipv4("192.168.56.1")],
      "Wi-Fi": [ipv4("192.168.1.20")],
    });
    expect(ranked[0]).toBe("192.168.1.20");
    expect(ranked).not.toContain("192.168.56.1");
  });

  it("skips names matching virtualbox|vmware|vethernet|hyper-v|wsl|docker|loopback", () => {
    const ranked = rankLanAddresses({
      Loopback: [ipv4("127.0.0.1", true)],
      "vEthernet (WSL)": [ipv4("172.22.0.1")],
      "Hyper-V Virtual Ethernet Adapter": [ipv4("172.28.16.1")],
      docker0: [ipv4("172.17.0.1")],
      "VMware Network Adapter VMnet8": [ipv4("192.168.80.1")],
      Ethernet: [ipv4("10.0.0.8")],
    });
    expect(ranked).toEqual(["10.0.0.8"]);
  });

  it("skips 192.168.56.0/24 even when the adapter name looks ordinary", () => {
    const ranked = rankLanAddresses({
      Ethernet: [ipv4("192.168.56.12")],
      "Wi-Fi": [ipv4("192.168.0.4")],
    });
    expect(ranked[0]).toBe("192.168.0.4");
  });

  it("falls back to skipped adapters only when nothing preferred exists", () => {
    const ranked = rankLanAddresses({
      "VirtualBox Host-Only Ethernet Adapter": [ipv4("192.168.56.1")],
    });
    expect(ranked).toEqual(["192.168.56.1"]);
  });
});
