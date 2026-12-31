import { spawn, type ChildProcess } from "node:child_process";
import { devListenHost } from "../server/binding";
import { findDevPorts, preferredDevPorts } from "./ports";

const socket = `${process.env.HOME}/.local/share/tailscale/tailscaled.sock`;
const command = process.argv[2] ?? "start";

function runTailscale(args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn("tailscale", ["--socket", socket, ...args], {
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

async function waitForSpawn(child: ChildProcess): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", () => resolve());
    child.once("error", reject);
  });
}

function waitForExit(child: ChildProcess): Promise<number> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(child.exitCode ?? 1);
  }
  return new Promise((resolve) => {
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

async function waitForWeb(url: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Dev-Stack wurde vor dem Start des Frontends beendet (Exit ${child.exitCode ?? child.signalCode}).`,
      );
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) return;
    } catch {
      // Vite is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Frontend unter ${url} wurde nicht rechtzeitig erreichbar.`);
}

if (command === "stop") {
  console.log("Setze die Tailscale-Serve-Konfiguration dieses Geräts zurück …");
  process.exit(await runTailscale(["serve", "reset"]));
} else if (command === "start") {
  const { apiPreferred, webPreferred } = preferredDevPorts();
  const { apiPort, webPort } = await findDevPorts(apiPreferred, webPreferred);
  const webHost = devListenHost(process.env);
  const rawTargetHost =
    webHost === "0.0.0.0" ? "127.0.0.1" : webHost === "::" ? "[::1]" : webHost;
  const targetHost =
    rawTargetHost.includes(":") && !rawTargetHost.startsWith("[")
      ? `[${rawTargetHost}]`
      : rawTargetHost;
  const webUrl = `http://${targetHost}:${webPort}`;
  const dev = spawn("pnpm", ["dev:all"], {
    stdio: "inherit",
    env: {
      ...process.env,
      // Share bindet standardmäßig nur lokal; explizite DEV_HOST-Werte bleiben
      // erhalten. Wildcard-Binds werden für Serve über Loopback angesprochen.
      DEV_HOST: webHost,
      DEV_API_PORT: String(apiPort),
      DEV_WEB_PORT: String(webPort),
      DEV_PORTS_FIXED: "1",
    },
  });
  let interrupted = false;
  const stop = (signal: NodeJS.Signals) => {
    interrupted = true;
    dev.kill(signal);
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));

  try {
    await waitForSpawn(dev);
    await waitForWeb(webUrl, dev);
    const serveCode = await runTailscale(["serve", "--bg", webUrl]);
    if (serveCode !== 0) {
      throw new Error(`tailscale serve wurde mit Exit ${serveCode} beendet.`);
    }
    console.log("\nTailscale-Serve ist aktiv:");
    if ((await runTailscale(["serve", "status"])) !== 0) {
      throw new Error("Tailscale-Serve-Status konnte nicht gelesen werden.");
    }
    console.log("Zum Stoppen des lokalen Stacks Strg+C drücken.");
    console.log("Zum Entfernen der Serve-Konfiguration danach `pnpm unshare` ausführen.");
    const devCode = await waitForExit(dev);
    if (!interrupted && devCode !== 0) process.exitCode = devCode;
  } catch (error) {
    if (!interrupted) {
      console.error(`[share] ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  } finally {
    if (dev.pid !== undefined && dev.exitCode === null && dev.signalCode === null) {
      dev.kill("SIGTERM");
      await waitForExit(dev);
    }
  }
} else {
  console.error("Verwendung: pnpm share [start|stop]");
  process.exit(2);
}
