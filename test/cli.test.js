import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { DEFAULT_BASE_URL } from "../src/core.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const bin = join(root, "bin", "orbitpay.js");
const TO = Keypair.random().publicKey();

function run(args, env = {}) {
  return spawnSync(process.execPath, [bin, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env }
  });
}

test("CLI prints its version and help", () => {
  assert.equal(run(["--version"]).stdout.trim(), "0.1.0");
  const help = run(["--help"]).stdout;
  assert.match(help, /OrbitPay 0\.1\.0/);
  assert.match(help, /orbitpay verify <link>/);
});

test("CLI link emits JSON and human output", () => {
  const json = run(["link", "--to", TO, "--amount", "012.50", "--memo", "INV-1", "--label", "Test", "--json"]);
  assert.equal(json.status, 0, json.stderr);
  const parsed = JSON.parse(json.stdout);
  assert.equal(parsed.invoice.amount, "12.5");
  assert.equal(parsed.invoice.label, "Test");
  assert.equal(parsed.invoice.memo, "INV-1");
  assert.ok(parsed.link.startsWith(DEFAULT_BASE_URL + "/#/pay?"));
  assert.match(parsed.link, /amount=12\.5/);

  const human = run(["link", "--to", TO, "--amount", "2", "--memo", "Hello"]);
  assert.equal(human.status, 0);
  assert.match(human.stdout, /Amount\s+2 XLM/);
  assert.match(human.stdout, /Memo\s+Hello/);
});

test("CLI honours ORBITPAY_BASE_URL and rejects bad arguments", () => {
  const custom = run(["link", "--to", TO, "--amount", "2", "--memo", "Hi", "--json"], { ORBITPAY_BASE_URL: "https://pay.local" });
  assert.ok(JSON.parse(custom.stdout).link.startsWith("https://pay.local/#/pay?"));

  const badAmount = run(["link", "--to", TO, "--amount", "0", "--memo", "Hi"]);
  assert.equal(badAmount.status, 1);
  assert.match(badAmount.stderr, /greater than zero/);

  const missing = run(["link", "--to", TO]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Missing --amount/);

  const unknown = run(["frobnicate"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /Unknown command/);
});
