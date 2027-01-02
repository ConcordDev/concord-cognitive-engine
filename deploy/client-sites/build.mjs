#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildAllClients, buildClient } from "./template/lib.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const value = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
};

if (args.includes("--help")) {
  console.log("node build.mjs --client NAME [--out FOLDER]\nnode build.mjs --all [--out FOLDER]");
  process.exit(0);
}

const out = value("--out") || path.join(DIR, ".build");
if (args.includes("--all")) {
  console.log(`Built ${buildAllClients(DIR, out).join(", ")} in ${out}`);
} else {
  const client = value("--client");
  if (!client) throw new Error("--client NAME or --all is required");
  console.log(`Built ${buildClient(DIR, client, path.join(out, client))}`);
}
