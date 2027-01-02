#!/usr/bin/env node
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildClient, loadClientConfig } from "./template/lib.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const [client, suppliedDomain, ...extra] = process.argv.slice(2);
if (!client || extra.length) {
  console.error("Usage: node deploy.mjs CLIENT [DOMAIN]");
  process.exit(2);
}

const config = loadClientConfig(DIR, client);
const domain = suppliedDomain || config.data.domain;
const out = path.join(DIR, ".build", client);
buildClient(DIR, client, out);
const result = spawnSync("python3", [path.join(DIR, "sites.py"), "put", out, domain], {
  stdio: "inherit",
  env: process.env,
});
process.exit(result.status ?? 1);
