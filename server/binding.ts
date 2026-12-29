/** Defaults for a local single-user service; network binding is opt-in. */
export function apiListenOptions<T>(fetch: (request: Request) => T, env: Readonly<Record<string, string | undefined>>) {
  return { fetch, port: Number(env.PORT ?? 3712), hostname: env.HOST?.trim() || "127.0.0.1" };
}

export function devListenHost(env: Readonly<Record<string, string | undefined>>): string {
  return env.DEV_HOST?.trim() || "127.0.0.1";
}
