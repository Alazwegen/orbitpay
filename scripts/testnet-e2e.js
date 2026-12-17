#!/usr/bin/env node
// Real end-to-end test on Stellar testnet. Spends only Friendbot testnet XLM.
// Usage: node scripts/testnet-e2e.js [--write-demo]

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_BASE_URL, buildLink, validateInvoice } from "../src/core.js";
import { createTestnetAccount, payLink } from "../src/pay.js";
import { verifyPayment } from "../src/verify.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");

const payer = await createTestnetAccount();
const merchant = await createTestnetAccount();
const invoice = validateInvoice({
  to: merchant.publicKey,
  amount: "10",
  asset: "XLM",
  memo: `ORBIT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  network: "testnet",
  label: "OrbitPay testnet demo"
});
const link = buildLink(invoice, { baseUrl: process.env.ORBITPAY_BASE_URL ?? DEFAULT_BASE_URL });
const payment = await payLink(link, { secret: payer.secret });
const verification = await verifyPayment(invoice);
if (!verification.paid) {
  console.error("Verification did not find the payment yet; rerun verify in a few seconds.");
  process.exit(1);
}

const receipt = {
  generatedAt: new Date().toISOString(),
  network: "testnet",
  link,
  invoice,
  payer: payer.publicKey,
  merchant: merchant.publicKey,
  txHash: payment.txHash,
  ledger: verification.ledger,
  explorerUrl: payment.explorerUrl,
  verified: true
};
console.log(JSON.stringify(receipt, null, 2));

if (process.argv.includes("--write-demo")) {
  mkdirSync(join(root, "web", "src"), { recursive: true });
  writeFileSync(join(root, "web", "src", "demo.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.error("Wrote web/src/demo.json");
}
