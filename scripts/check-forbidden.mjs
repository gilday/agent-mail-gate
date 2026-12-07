import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// The gate's guarantee is that these capabilities do not exist in the code.
const forbidden = [
  /smtp/i,
  /sendMail/,
  /createTransport/,
  /messageDelete/,
  /messageMove/,
  /messageCopy/,
  /messageFlags(Add|Set|Remove)/,
  /setFlagColor/,
  /mailbox(Create|Delete|Rename)/,
  /\bEXPUNGE\b/i,
  /\bSTORE\b/,
];

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (path.endsWith(".ts")) yield path;
  }
}

let failures = 0;
for (const file of walk("src")) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, i) => {
    for (const pattern of forbidden) {
      if (pattern.test(line)) {
        console.error(`${file}:${i + 1}: forbidden ${pattern}: ${line.trim()}`);
        failures++;
      }
    }
  });
}

if (failures > 0) {
  console.error(`${failures} forbidden reference(s) in src/`);
  process.exit(1);
}
console.log("check-forbidden: ok");
