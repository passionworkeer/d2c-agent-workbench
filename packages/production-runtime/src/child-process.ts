import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { once } from "node:events";

// A package manager may run the actual build or preview in a grandchild.
// Track only groups created here. Never signal the caller's process group.
const ownedGroups = new WeakSet<ChildProcess>();

export function spawnWorker(executable: string, args: string[], options: SpawnOptions) {
  const detached = process.platform !== "win32";
  const child = spawn(executable, args, {
    ...options,
    detached,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (detached && child.pid) {
    ownedGroups.add(child);
    // "exit" can fire while descendants still hold the output pipes open.
    child.once("close", () => ownedGroups.delete(child));
  }
  return child;
}

export async function terminateProcessTree(child: ChildProcess): Promise<void> {
  const grouped = ownedGroups.has(child);
  if (!child.pid || (!grouped && (child.exitCode !== null || child.signalCode !== null))) return;
  const closed = once(child, "close").catch(() => undefined);
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    await once(killer, "close").catch(() => undefined);
  } else if (grouped) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  } else {
    child.kill("SIGKILL");
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([closed, new Promise<void>(resolve => { timer = setTimeout(resolve, 2_000); })]);
  } finally {
    clearTimeout(timer);
  }
}
