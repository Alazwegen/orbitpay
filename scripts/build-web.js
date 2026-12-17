#!/usr/bin/env node
// Bundle the browser app and copy static assets into web/dist.

import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const src = join(root, "web");
const dist = join(src, "dist");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await build({
  entryPoints: [join(src, "src", "app.js")],
  bundle: true,
  minify: true,
  format: "iife",
  target: ["es2020"],
  outfile: join(dist, "app.js"),
  legalComments: "none"
});

cpSync(join(src, "index.html"), join(dist, "index.html"));
cpSync(join(src, "src", "styles.css"), join(dist, "styles.css"));
if (existsSync(join(src, "public"))) cpSync(join(src, "public"), dist, { recursive: true });

const html = readFileSync(join(dist, "index.html"), "utf8");
if (!html.includes("./app.js")) console.error("warning: index.html does not reference ./app.js");

// GitHub Pages serves the demo from the committed /docs folder.
const docs = join(root, "docs");
rmSync(docs, { recursive: true, force: true });
cpSync(dist, docs, { recursive: true });
writeFileSync(join(docs, ".nojekyll"), "");

console.log("Built web/dist and docs/");
