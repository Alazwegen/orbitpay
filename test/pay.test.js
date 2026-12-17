import test from "node:test";
import assert from "node:assert/strict";
import { Account, Asset, Keypair, Memo, Networks } from "@stellar/stellar-sdk";
import { OrbitPayError, validateInvoice } from "../src/core.js";
import { buildPaymentTransaction, createTestnetAccount, payLink } from "../src/pay.js";

const PAYER = Keypair.random();
const DEST = Keypair.random().publicKey();
const ISSUER = Keypair.random().publicKey();

test("builds a standard XLM payment transaction with text memo", () => {
  const invoice = validateInvoice({ to: DEST, amount: "12.5", memo: "INV-42" });
  const account = new Account(PAYER.publicKey(), "7");
  const tx = buildPaymentTransaction(invoice, account);
  assert.equal(tx.operations.length, 1);
  const op = tx.operations[0];
  assert.equal(op.type, "payment");
  assert.equal(op.destination, DEST);
  assert.equal(op.amount, "12.5000000");
  assert.equal(op.asset.isNative(), true);
  assert.equal(tx.memo.type, Memo.text("x").type);
  assert.equal(Buffer.from(tx.memo.value).toString("utf8"), "INV-42");
  assert.equal(tx.networkPassphrase, Networks.TESTNET);
  assert.equal(tx.sequence, "8");
  assert.ok(tx.timeBounds.maxTime > tx.timeBounds.minTime);
});

test("builds issued-asset payments on the public network", () => {
  const invoice = validateInvoice({ to: DEST, amount: "3.25", asset: `USDC:${ISSUER}`, memo: "PUB-1", network: "public" });
  const account = new Account(PAYER.publicKey(), "1");
  const tx = buildPaymentTransaction(invoice, account);
  const op = tx.operations[0];
  assert.equal(op.asset.isNative(), false);
  assert.equal(op.asset.getCode(), "USDC");
  assert.equal(op.asset.getIssuer(), ISSUER);
  assert.equal(tx.networkPassphrase, Networks.PUBLIC);
});

test("payLink rejects missing or invalid secrets before any network call", async () => {
  const link = "https://x/#/pay?v=1&to=" + DEST + "&amount=1&asset=XLM&memo=M&network=testnet";
  await assert.rejects(() => payLink(link, {}), (error) => error.code === "missing_secret");
  await assert.rejects(() => payLink(link, { secret: "not-a-secret" }), (error) => error.code === "invalid_secret");
  await assert.rejects(() => payLink("nonsense", { secret: PAYER.secret() }), OrbitPayError);
});

test("createTestnetAccount funds a fresh key through Friendbot", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const account = await createTestnetAccount({ fetchImpl });
  assert.match(account.publicKey, /^G[A-Z2-7]{55}$/);
  assert.match(account.secret, /^S[A-Z2-7]{55}$/);
  assert.equal(account.funded, true);
  assert.match(calls[0], /^https:\/\/friendbot\.stellar\.org\/\?addr=G/);
  assert.match(calls[1], /^https:\/\/horizon-testnet\.stellar\.org\/accounts\/G/);
});

test("createTestnetAccount surfaces Friendbot errors", async () => {
  const fetchImpl = async () => ({ ok: false, status: 429, json: async () => ({}) });
  await assert.rejects(() => createTestnetAccount({ fetchImpl }), (error) => error.code === "fund_failed");
});
