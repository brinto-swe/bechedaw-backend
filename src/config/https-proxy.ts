import { execFileSync } from "node:child_process";
import { setGlobalProxyFromEnv } from "node:http";

function localWindowsProxy(): string | undefined {
  const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
  try {
    const settings = execFileSync("reg.exe", ["query", key], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    });
    if (!/ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(settings)) return;

    const servers = settings.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i)?.[1].trim();
    const address = servers?.split(";").find((entry) => entry.startsWith("https="))
      ?.slice("https=".length) ?? servers;
    // Only use a local HTTP CONNECT proxy from Windows' active settings.
    if (address && /^(?:http:\/\/)?(?:127\.0\.0\.1|localhost):\d+$/i.test(address)) {
      return address.startsWith("http://") ? address : `http://${address}`;
    }
  } catch {
    // Windows settings are optional. Keep direct networking if unavailable.
  }
}

export function configureHttpsProxy(authOrigin: string) {
  const localDevelopment = process.platform === "win32" &&
    process.env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1"].includes(new URL(authOrigin).hostname);
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy ||
    (localDevelopment ? localWindowsProxy() : undefined);
  if (!proxy) return;

  setGlobalProxyFromEnv({
    HTTPS_PROXY: proxy,
    NO_PROXY: ["localhost", "127.0.0.1", process.env.NO_PROXY ?? process.env.no_proxy]
      .filter(Boolean).join(","),
  });
}
