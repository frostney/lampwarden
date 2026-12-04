import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

  describe("interrupted", () => {
    let directory = "";
    beforeAll(() => {
      directory = mkdtempSync(join(tmpdir(), "with-server-"));
    });
    afterAll(() => {
      rmSync(directory, { recursive: true, force: true });
    });

    // A stand-in that writes `started`, answers after `listenAfterMs`, and on SIGTERM takes 600 ms to leave, as a
    // server finishing its requests would.
    const slowServer = (port: number, listenAfterMs: number) => [
      "bun",
      "-e",
      `await Bun.write(${JSON.stringify(join(directory, "started"))}, "");
       process.on("SIGTERM", () => setTimeout(() => process.exit(), 600));
       setTimeout(() => Bun.serve({ port: ${port}, fetch: () => new Response("lampwarden") }), ${listenAfterMs});
       setTimeout(() => process.exit(), 30_000);`,
    ];
    const writes = (name: string) => ["bun", "-e", `await Bun.write(${JSON.stringify(join(directory, name))}, "")`];
    // runs withServer in a process of its own, so the test can signal it
    const wrapper = (port: number, command: string[], server: string[]) =>
      Bun.spawn([
        "bun",
        "-e",
        `const { withServer } = await import(${JSON.stringify(join(import.meta.dir, "with-server.ts"))});
         process.exit(await withServer({ port: ${port}, command: ${JSON.stringify(command)}, server: ${JSON.stringify(server)} }));`,
      ]);
    const waitFor = async (name: string) => {
      while (!existsSync(join(directory, name))) {
        await Bun.sleep(20);
      }
    };

    test("a signal while the server starts stops it, and the command never runs", async () => {
      rmSync(join(directory, "started"), { force: true });
      const port = freePort();
      const wrapped = wrapper(port, writes("ran"), slowServer(port, 200));
      await waitFor("started");
      wrapped.kill("SIGTERM");
      expect(await wrapped.exited).toBe(143);
      expect(existsSync(join(directory, "ran"))).toBe(false);
      expect(await answers(port)).toBe(false);
    });

    test("a signal while the server stops waits until it has stopped", async () => {
      rmSync(join(directory, "started"), { force: true });
      const port = freePort();
      const wrapped = wrapper(port, writes("done"), slowServer(port, 0));
      await waitFor("done");
      await Bun.sleep(100); // the command has left; the server is taking its 600 ms
      wrapped.kill("SIGTERM");
      expect(await wrapped.exited).toBe(143);
      expect(await answers(port)).toBe(false);
    });
  });

  test("does not run the command when the server exits before it answers", async () => {
    const port = freePort();
    const server = ["bun", "-e", "process.exit(5)"];
    expect(await withServer({ port, command: checksItsServer(port), server })).toBe(1);
  });
});
