import { describe, expect, test } from "bun:test";

import { withServer } from "./with-server";

const freePort = () => {
  const probe = Bun.serve({ port: 0, fetch: () => new Response("probe") });
  const { port } = probe;
  probe.stop(true);
  if (port === undefined) {
    throw new Error("no free port");
  }
  return port;
};

const answers = async (port: number) => {
  try {
    await fetch(`http://localhost:${port}/`);
    return true;
  } catch {
    return false;
  }
};

// A stand-in for `bun run start`: a server that answers "lampwarden" until it is stopped. It leaves by itself after
// 30 s, so a withServer that fails to stop it fails its test instead of keeping `bun test` running.
const standInServer = (port: number) => [
  "bun",
  "-e",
  `Bun.serve({ port: ${port}, fetch: () => new Response("lampwarden") }); setTimeout(() => process.exit(), 30_000)`,
];
// exits 3 when the server it reaches is the stand-in, 4 when it is another one
const checksItsServer = (port: number) => [
  "bun",
  "-e",
  `const body = await (await fetch("http://localhost:${port}/")).text(); process.exit(body === "lampwarden" ? 3 : 4)`,
];

describe("withServer", () => {
  test("runs the command against the server it started, then stops that server", async () => {
    const port = freePort();
    expect(await withServer({ port, command: checksItsServer(port), server: standInServer(port) })).toBe(3);
    expect(await answers(port)).toBe(false);
  });

  test("stops the server when the command fails, and leaves with the command's exit code", async () => {
    const port = freePort();
    const command = ["bun", "-e", "process.exit(7)"];
    expect(await withServer({ port, command, server: standInServer(port) })).toBe(7);
    expect(await answers(port)).toBe(false);
  });

  test("refuses a port another server already answers on, without running the command", async () => {
    const other = Bun.serve({ port: 0, fetch: () => new Response("another checkout") });
    const port = other.port ?? 0;
    try {
      expect(await withServer({ port, command: checksItsServer(port), server: standInServer(port) })).toBe(1);
      expect(await answers(port)).toBe(true);
    } finally {
      other.stop(true);
    }
  });

  test("does not run the command when the server exits before it answers", async () => {
    const port = freePort();
    const server = ["bun", "-e", "process.exit(5)"];
    expect(await withServer({ port, command: checksItsServer(port), server })).toBe(1);
  });
});
