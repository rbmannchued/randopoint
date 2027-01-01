import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const templatePath = fileURLToPath(
  new URL("../node_modules/@capacitor/cli/dist/util/template.js", import.meta.url),
);
const original = await readFile(templatePath, "utf8");
const originalImport = 'const tar_1 = tslib_1.__importDefault(require("tar"));';
const originalCall = "await tar_1.default.extract({ file: src, cwd: dir });";
const patchedImport = 'const tar_1 = require("tar");';
const patchedCall = "await tar_1.extract({ file: src, cwd: dir });";

if (original.includes(patchedImport) && original.includes(patchedCall)) process.exit(0);
if (!original.includes(originalImport) || !original.includes(originalCall)) {
  throw new Error("Capacitor CLI template extractor changed; review the tar compatibility patch.");
}

await writeFile(
  templatePath,
  original.replace(originalImport, patchedImport).replace(originalCall, patchedCall),
);
