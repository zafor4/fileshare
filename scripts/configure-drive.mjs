import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const files = readdirSync(root).filter(name => /^client_secret.*\.json$/.test(name));
if (files.length !== 1) throw new Error("Place exactly one Google web client JSON in the repository root.");
let web;
try {
  web = JSON.parse(readFileSync(new URL("../" + files[0], import.meta.url), "utf8")).web;
} catch {
  throw new Error("Could not read the Google OAuth JSON.");
}
const redirect = "https://files.zaforiqbal.tech/drives";
if (!web?.client_id || !web.client_secret || !web.redirect_uris?.includes(redirect)) {
  throw new Error("Check the Google web client and production redirect URI.");
}
const settings = {
  GOOGLE_CLIENT_ID: web.client_id,
  GOOGLE_CLIENT_SECRET: web.client_secret,
  GOOGLE_REDIRECT_URI: redirect,
};
if (process.argv[2] !== "--apply") {
  console.log("Production OAuth configuration validated locally. No secrets uploaded.");
} else {
  const cli = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "secret", "bulk"], {
    cwd: root, input: JSON.stringify(settings), stdio: ["pipe", "inherit", "inherit"],
  });
  process.exitCode = result.status ?? 1;
}
