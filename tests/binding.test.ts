import test from "node:test";
import assert from "node:assert/strict";
import { apiListenOptions, devListenHost } from "../server/binding";

const handler = (_request: Request) => new Response("mock");

test("serve options default to IPv4 loopback even with a blank override", () => {
  const { hostname, port, fetch } = apiListenOptions(handler, {});
  assert.equal(hostname, "127.0.0.1");
  assert.equal(port, 3712);
  assert.equal(fetch, handler);
  assert.equal(apiListenOptions(handler, { HOST: " " }).hostname, "127.0.0.1");
  assert.equal(devListenHost({}), "127.0.0.1");
  assert.equal(devListenHost({ DEV_HOST: " " }), "127.0.0.1");
});

test("serve options keep explicit overrides without opening a socket", () => {
  const options = apiListenOptions(handler, { HOST: " ::1 ", PORT: "3713" });
  assert.equal(options.hostname, "::1");
  assert.equal(options.port, 3713);
  assert.equal(options.fetch, handler);
  assert.equal(devListenHost({ DEV_HOST: " ::1 " }), "::1");
});
