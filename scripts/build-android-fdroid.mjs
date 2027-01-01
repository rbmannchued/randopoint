import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const androidDirectory = fileURLToPath(new URL("../android/", import.meta.url));
const useSystemGradle = process.env.FDROID_GRADLE === "system";
const gradleCommand = useSystemGradle
  ? "gradle"
  : process.platform === "win32"
    ? "gradlew.bat"
    : "./gradlew";
const result = spawnSync(
  gradleCommand,
  ["assembleRelease", "-Pfdroid", "--no-daemon", "--console=plain"],
  {
    cwd: androidDirectory,
    stdio: "inherit",
    shell: process.platform === "win32" && !useSystemGradle,
  },
);

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
