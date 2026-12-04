// Runs a command against this checkout's production server, and stops the server whatever the command does.
// usage: bun run build && bun run with-server -- <port> <command...>
//   e.g. bun run build && bun run with-server -- 3720 bun run verify:visual -- --url http://localhost:3720
// It refuses a port that already answers (another checkout's server would take the run), starts `bun run start -- -p
// <port>`, waits until the server answers, runs the command, then stops the server by its PID and exits with the
// command's exit code. `bun run start` passes the SIGTERM on to Next.js, whose process renames itself
// `next-server (vX.Y.Z)`, so stopping it by name (`pkill -f 'next start'`) misses it (docs/tooling.md, "A local server").
import type { Subprocess } from "bun";

const POLL_MS = 250;
const ANSWER_TIMEOUT_MS = 60_000;
const PROBE_TIMEOUT_MS = 2000;
const MS_PER_SECOND = 1000;
const STOP_TIMEOUT_MS = 10_000;
const EXIT_FAILURE = 1;
const SIGNAL_EXIT_BASE = 128;
const SIGNAL_NUMBERS = { SIGINT: 2, SIGTERM: 15 } as const;

const answers = async (url: string) => {
  try {
    await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
};

const waitUntilAnswering = async (url: string, server: Subprocess) => {
  const deadline = Date.now() + ANSWER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (server.exitCode !== null || server.signalCode !== null) {
      return `the server exited (${server.exitCode ?? server.signalCode}) before it answered`;
    }
    if (await answers(url)) {
      return null;
    }
    await Bun.sleep(POLL_MS);
  }
  return `the server did not answer on ${url} within ${ANSWER_TIMEOUT_MS / MS_PER_SECOND} s`;
};

const stop = async (child: Subprocess) => {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  child.kill("SIGTERM");
  const stopped = await Promise.race([child.exited.then(() => true), Bun.sleep(STOP_TIMEOUT_MS).then(() => false)]);
  if (!stopped) {
    child.kill("SIGKILL");
    await child.exited;
  }
};

interface Options {
  port: number;
  command: string[];
  // the server to start; the CLI starts this checkout's `bun run start`, the tests a stand-in
  server?: string[];
}

/** Starts the server, runs the command against it and stops the server; returns the exit code to leave with. */
export const withServer = async ({ port, command, server: serverCommand }: Options) => {
  const url = `http://localhost:${port}/`;
  if (await answers(url)) {
    console.error(`with-server: something already answers on ${url}; pick another port`);
    return EXIT_FAILURE;
  }
  const server = Bun.spawn(serverCommand ?? ["bun", "run", "start", "--", "-p", String(port)], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  let run: Subprocess | null = null;
  let interruptedExit: number | null = null;
  // Ctrl-C or a harness's timeout stops the command and the server too, and the run leaves as that signal would have.
  // The handlers stay installed until the server has stopped, so a signal during cleanup changes only the exit code,
  // and the run still leaves only once the server is gone.
  const onSignal = (signal: NodeJS.Signals) => {
    // set before anything is awaited, so a server that answers from now on starts no command
    interruptedExit = SIGNAL_EXIT_BASE + (signal === "SIGINT" ? SIGNAL_NUMBERS.SIGINT : SIGNAL_NUMBERS.SIGTERM);
    if (run) {
      run.kill("SIGTERM");
    }
    server.kill("SIGTERM");
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  const runCommand = async () => {
    const failure = await waitUntilAnswering(url, server);
    if (interruptedExit !== null) {
      return interruptedExit;
    }
    if (failure) {
      console.error(`with-server: ${failure}`);
      return EXIT_FAILURE;
    }
    run = Bun.spawn(command, { stdio: ["inherit", "inherit", "inherit"] });
    return await run.exited;
  };
  let exitCode = EXIT_FAILURE;
  try {
    exitCode = await runCommand();
  } finally {
    await stop(server);
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
  // read after the server has stopped: a signal during that stop decides the exit code too
  return interruptedExit ?? exitCode;
};

if (import.meta.main) {
  const [portArgument, ...command] = process.argv.slice(2);
  const port = Number(portArgument);
  if (!Number.isInteger(port) || port <= 0 || command.length === 0) {
    console.error("usage: bun run with-server -- <port> <command...>");
    process.exit(EXIT_FAILURE);
  }
  process.exit(await withServer({ port, command }));
}
