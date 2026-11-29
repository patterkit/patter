// Every test runs its version control commands as on a machine without Perforce: `p4` isn't found, and every other
// command runs for real. On a machine with `p4` installed and no server answering, each call waited out
// simple-vc-lib's time limit (3 seconds to detect the system, 10 for the rest), so Patterpad's project, history, and
// settings tests ran for seconds each and the ones that switch a project to Perforce never finished, while CI, with
// no `p4`, passed. A test that wants Perforce's answers sets its own runner with canned output, which replaces this
// one for that test.

import { beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { setCommandRunner, clearCommandRunner } from "@wildwinter/simple-vc-lib";

// A command a test starts as a process of its own (the built CLI, say) runs outside the stub below, so it gets an
// address with nothing listening: a `p4` there is refused at once instead of waiting on a server.
process.env["P4PORT"] = "127.0.0.1:1";

beforeEach(() => {
  setCommandRunner((command: string, args: string[], options: { cwd?: string; timeout?: number; trim?: boolean } = {}) => {
    if (command === "p4") return { exitCode: -1, output: "", error: "spawnSync p4 ENOENT", timedOut: false };
    const r = spawnSync(command, args, { encoding: "utf8", cwd: options.cwd, timeout: options.timeout ?? 10000, windowsHide: true });
    const out = r.stdout ?? "";
    return {
      exitCode: r.status ?? -1,
      output: options.trim === false ? out : out.trim(),
      error: (r.stderr ?? "").trim() || (r.error?.message ?? ""),
      timedOut: r.signal === "SIGTERM" || r.signal === "SIGKILL",
    };
  });
});

afterEach(() => { clearCommandRunner(); });
