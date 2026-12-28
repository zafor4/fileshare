import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const wrangler = "node_modules/wrangler/bin/wrangler.js";

function exec(args, input) {
  return spawnSync(process.execPath, [wrangler, ...args], {
    encoding: "utf8",
    input,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
}

function run(args, input) {
  const res = exec(args, input);
  if (res.status !== 0) {
    console.error(res.stdout, res.stderr);
    process.exit(res.status ?? 1);
  }
  return res.stdout;
}

const parseList = (out) => JSON.parse(out.slice(out.indexOf("[")));

// D1
const findDb = () => parseList(run(["d1", "list", "--json"])).find((d) => d.name === "fileshare");
let db = findDb();
if (!db) {
  run(["d1", "create", "fileshare"]);
  db = findDb();
}
const config = readFileSync("wrangler.jsonc", "utf8");
writeFileSync(
  "wrangler.jsonc",
  config.replace(/"database_id": "[^"]+"/, `"database_id": "${db.uuid}"`),
);
console.log(`D1 database ready: ${db.uuid}`);

// R2
const buckets = run(["r2", "bucket", "list"]);
if (!/name:\s*fileshare-files\s*$/m.test(buckets)) {
  run(["r2", "bucket", "create", "fileshare-files"]);
}
console.log("R2 bucket ready: fileshare-files");

// Secrets: only create missing ones so an existing encryption key is never replaced.
const listed = exec(["secret", "list", "--format", "json"]);
let existing = [];
if (listed.status === 0) {
  existing = parseList(listed.stdout).map((s) => s.name);
} else if (!/10007|does not exist|not found/i.test(listed.stdout + listed.stderr)) {
  console.error(listed.stdout, listed.stderr);
  process.exit(1);
}
const missing = {};
if (!existing.includes("JWT_SECRET")) missing.JWT_SECRET = randomBytes(48).toString("hex");
if (!existing.includes("ENCRYPTION_KEY")) missing.ENCRYPTION_KEY = randomBytes(32).toString("hex");
if (Object.keys(missing).length) {
  run(["secret", "bulk"], JSON.stringify(missing));
  console.log(`Created secrets: ${Object.keys(missing).join(", ")}`);
}
