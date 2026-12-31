import { createServer } from "node:net";

export const DEFAULT_API_PORT = 3712;
export const DEFAULT_WEB_PORT = 5173;

/** `null` = Adressfamilie auf diesem Host nicht verfügbar, `false` = Port belegt. */
function probePort(port: number, host: string): Promise<boolean | null> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", (err: NodeJS.ErrnoException) => {
      if (
        err.code === "EAFNOSUPPORT" ||
        err.code === "EADDRNOTAVAIL" ||
        err.code === "EPROTONOSUPPORT"
      ) {
        resolve(null);
      } else {
        resolve(false);
      }
    });
    server.listen(port, host, () => {
      server.close(() => resolve(true));
    });
  });
}

/**
 * Find a currently unused TCP port at or above `preferred`.
 * Prüft Wildcard- und Loopback-Adressen: die Server können auf allen Interfaces
 * binden, während ein Port nur auf einer bestimmten lokalen IP belegt ist.
 */
export async function findAvailablePort(preferred: number): Promise<number> {
  assertPort(preferred, "preferred");
  const last = Math.min(preferred + 100, 65535);
  const hosts = ["0.0.0.0", "127.0.0.1", "::", "::1"];
  for (let port = preferred; port <= last; port += 1) {
    let occupied = false;
    for (const host of hosts) {
      if ((await probePort(port, host)) === false) {
        occupied = true;
        break;
      }
    }
    if (!occupied) return port;
  }
  throw new Error(
    `Kein freier Port ab ${preferred} bis ${last} gefunden.`,
  );
}

function assertPort(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`Ungültiger Port für ${name}: ${value}`);
  }
}

/** Liest und validiert DEV_API_PORT / DEV_WEB_PORT (Fallback: Standardports). */
export function preferredDevPorts(
  env: NodeJS.ProcessEnv = process.env,
): { apiPreferred: number; webPreferred: number } {
  const parse = (raw: string | undefined, fallback: number): number => {
    if (raw == null || raw.trim() === "") return fallback;
    const port = Number(raw);
    assertPort(port, `Port "${raw}"`);
    return port;
  };
  return {
    apiPreferred: parse(env.DEV_API_PORT, DEFAULT_API_PORT),
    webPreferred: parse(env.DEV_WEB_PORT, DEFAULT_WEB_PORT),
  };
}

export async function findDevPorts(
  apiPreferred = DEFAULT_API_PORT,
  webPreferred = DEFAULT_WEB_PORT,
): Promise<{ apiPort: number; webPort: number }> {
  const apiPort = await findAvailablePort(apiPreferred);
  // Nie denselben Port für API und Frontend vergeben.
  let webPort = await findAvailablePort(webPreferred);
  if (webPort === apiPort) {
    if (webPort < 65535) {
      webPort = await findAvailablePort(webPort + 1);
    } else {
      throw new Error("Kein unterschiedlicher freier Port für das Frontend gefunden.");
    }
  }
  return { apiPort, webPort };
}
