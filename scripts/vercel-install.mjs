import { access, mkdir, rmdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const lockDir = resolve(root, ".vercel-npm-lock");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

function sleep(ms) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

function npmCi() {
  return new Promise((resolveCi, reject) => {
    const child = spawn(npm, ["ci"], { cwd: root, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolveCi();
      else reject(new Error(`npm ci exited ${code}`));
    });
  });
}

async function installed() {
  await access(resolve(root, "node_modules/fastify"));
  await access(resolve(root, "node_modules/vite"));
}

try {
  await mkdir(lockDir);
} catch (error) {
  if (error?.code !== "EEXIST") throw error;
  for (let attempt = 0; attempt < 180; attempt += 1) {
    await sleep(2000);
    try {
      await access(lockDir);
    } catch {
      await installed();
      process.exit(0);
    }
  }
  console.error("Timed out waiting for the other service to finish npm ci.");
  process.exit(1);
}

try {
  await npmCi();
  await installed();
} finally {
  await rmdir(lockDir).catch(() => {});
}
