// Scheduled after the local dump. No repository initialization, pruning or restore.
import { execFile } from "node:child_process";
import { readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

export async function backup(env, run = execute) {
  const { BACKUP_SOURCE, BACKUP_SUCCESS_FILE, RESTIC_REPOSITORY_FILE, RESTIC_PASSWORD_FILE } = env;
  if (!BACKUP_SOURCE || !BACKUP_SUCCESS_FILE || !RESTIC_REPOSITORY_FILE || !RESTIC_PASSWORD_FILE ||
      env.RESTIC_REPOSITORY || env.RESTIC_PASSWORD || env.RESTIC_PASSWORD_COMMAND) {
    throw new Error("Missing or ambiguous backup settings");
  }
  const root = await realpath(BACKUP_SOURCE);
  const dir = join(root, "backups");
  const media = join(root, "static");
  const name = (await readdir(dir)).filter(n => /^medusa_\d{8}_\d{6}\.dump\.gz$/.test(n)).sort().at(-1);
  if (!name || await realpath(media) !== media || !(await stat(media)).isDirectory()) throw new Error("Missing backup sources");
  const dump = join(dir, name);
  const info = await stat(dump);
  const age = Date.now() - info.mtimeMs;
  if (!info.isFile() || await realpath(dump) !== dump || !info.size || age < 0 || age > 26 * 3600000) {
    throw new Error("Invalid dump");
  }
  const options = { env, windowsHide: true, timeout: 3600000 };
  await run("gzip", ["-t", dump], options);
  await run("restic", ["backup", "--quiet", "--tag", "mario-mikke", dump, media], options);
  await run("restic", ["check", "--read-data-subset=1%"], options);
  await writeFile(BACKUP_SUCCESS_FILE + ".tmp", new Date().toISOString(), { mode: 0o600 });
  await rename(BACKUP_SUCCESS_FILE + ".tmp", BACKUP_SUCCESS_FILE);
}

if (import.meta.main) backup(process.env).catch(() => {
  console.error("Off-site backup or repository check failed");
  process.exitCode = 1;
});
