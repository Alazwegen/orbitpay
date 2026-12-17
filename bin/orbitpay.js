#!/usr/bin/env node
// OrbitPay CLI: create payment links, pay them, verify settlement on-chain.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  DEFAULT_BASE_URL,
  NETWORKS,
  OrbitPayError,
  buildLink,
  parseLink,
  validateInvoice
} from "../src/core.js";
import { verifyPayment } from "../src/verify.js";
import { createTestnetAccount, payLink } from "../src/pay.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));
const VERSION = pkg.version;

const HELP = `OrbitPay ${VERSION} - serverless payment links for Stellar

USAGE
  orbitpay link   --to <G...> --amount <n> --memo <text> [options]
  orbitpay pay    <link> --secret <S...> [--json]
  orbitpay verify <link> [--json]
  orbitpay new    [--json]
  orbitpay demo   [--json]

COMMANDS
  link     Create a shareable payment link (no account or server needed)
  pay      Pay a link from the command line with a Stellar secret key
  verify   Check on-chain whether a link has been paid (exit 0 paid, 3 unpaid)
  new      Create and Friendbot-fund a disposable Stellar testnet account
  demo     Run a full testnet payment: two new accounts, link, pay, verify

LINK OPTIONS
  --to <G...>          Destination Stellar public key (required)
  --amount <n>         Amount with up to 7 decimals, greater than zero (required)
  --memo <text>        Payment memo, 28 UTF-8 bytes max (required)
  --asset <asset>      XLM or CODE:ISSUER (default: XLM)
  --network <name>     testnet or public (default: testnet)
  --label <text>       Optional merchant or item label
  --base-url <url>     Hosted payment page (default: ${DEFAULT_BASE_URL})

ENVIRONMENT
  ORBITPAY_SECRET      Secret key used by "pay" when --secret is omitted
  ORBITPAY_BASE_URL    Default base URL used by "link"

EXAMPLES
  orbitpay link --to GABCD... --amount 12.5 --memo INV-001 --label "Studio session"
  orbitpay pay "https://.../#/pay?..." --secret SABC...
  orbitpay verify "https://.../#/pay?..." --json
`;

function parseArgs(argv) {
  const opts = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    let key = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (key === "help") { opts.help = true; continue; }
    if (key === "json" || key === "version") { opts[key] = true; continue; }
    let value;
    if (eq !== -1) value = arg.slice(eq + 1);
    else {
      value = argv[++i];
      if (value === undefined || value.startsWith("--")) {
        throw new OrbitPayError(`Missing value for --${key}`, "invalid_args");
      }
    }
    opts[key] = value;
  }
  return { opts, positional };
}

function requireOpt(opts, key, hint) {
  const value = opts[key];
  if (value === undefined || value === "") {
    throw new OrbitPayError(`Missing --${key}${hint ? ` (${hint})` : ""}`, "invalid_args");
  }
  return value;
}

function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

function printSummary(invoice, link) {
  console.log(link);
  console.log("");
  console.log(`Amount   ${invoice.amount} ${invoice.asset}`);
  console.log(`To       ${invoice.to}`);
  console.log(`Memo     ${invoice.memo}`);
  console.log(`Network  ${invoice.network} (${NETWORKS[invoice.network].label})`);
  if (invoice.label) console.log(`Label    ${invoice.label}`);
}

async function cmdLink(opts) {
  const invoice = validateInvoice({
    to: requireOpt(opts, "to", "destination public key"),
    amount: requireOpt(opts, "amount", "for example 12.5"),
    asset: opts.asset ?? "XLM",
    memo: requireOpt(opts, "memo", "28 bytes max"),
    network: opts.network ?? "testnet",
    label: opts.label
  });
  const link = buildLink(invoice, { baseUrl: opts["base-url"] ?? process.env.ORBITPAY_BASE_URL ?? DEFAULT_BASE_URL });
  if (opts.json) printJson({ invoice, link });
  else printSummary(invoice, link);
}

async function cmdPay(positional, opts) {
  const link = positional[0] ?? requireOpt(opts, "link", "payment link");
  const secret = opts.secret ?? process.env.ORBITPAY_SECRET;
  const result = await payLink(link, { secret });
  if (opts.json) printJson(result);
  else {
    console.log(`Paid ${result.amount} ${result.asset} on ${result.network}`);
    console.log(`Tx      ${result.txHash}`);
    console.log(`Ledger  ${result.ledger ?? "n/a"}`);
    console.log(`Explorer ${result.explorerUrl}`);
  }
}

async function cmdVerify(positional, opts) {
  const link = positional[0] ?? requireOpt(opts, "link", "payment link");
  const result = await verifyPayment(parseLink(link));
  if (opts.json) printJson(result);
  else if (result.paid) {
    console.log(`PAID ${result.amount} ${result.asset} (memo ${result.memo})`);
    console.log(`From     ${result.from}`);
    console.log(`Tx       ${result.txHash}`);
    console.log(`Explorer ${result.explorerUrl}`);
  } else {
    console.log(`UNPAID (checked ${result.scanned} recent payments on ${result.network})`);
  }
  if (!result.paid) process.exitCode = 3;
}

async function cmdNew(opts) {
  const account = await createTestnetAccount();
  if (opts.json) printJson(account);
  else {
    console.log("New Stellar TESTNET account (disposable, funded by Friendbot)");
    console.log(`Public ${account.publicKey}`);
    console.log(`Secret ${account.secret}`);
    console.log("Never reuse this testnet key on mainnet.");
  }
}

async function cmdDemo(opts) {
  if (!opts.json) console.error("Creating and funding two disposable testnet accounts...");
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
  const link = buildLink(invoice, { baseUrl: opts["base-url"] ?? process.env.ORBITPAY_BASE_URL ?? DEFAULT_BASE_URL });
  if (!opts.json) console.error("Paying the link on testnet...");
  const payment = await payLink(link, { secret: payer.secret });
  if (!opts.json) console.error("Verifying settlement...");
  const verification = await verifyPayment(invoice);
  if (!verification.paid) {
    throw new OrbitPayError("Payment was submitted but verification did not find it yet; retry verify in a few seconds", "not_verified");
  }
  const receipt = {
    link,
    invoice,
    payer: payer.publicKey,
    merchant: merchant.publicKey,
    payment,
    verification
  };
  if (opts.json) printJson(receipt);
  else {
    console.log("OrbitPay testnet demo: PASS");
    console.log(`Payer    ${payer.publicKey}`);
    console.log(`Merchant ${merchant.publicKey}`);
    console.log(`Link     ${link}`);
    console.log(`Tx       ${payment.txHash}`);
    console.log(`Explorer ${payment.explorerUrl}`);
    console.log(`Verified ${verification.paid} (memo ${verification.memo}, ledger ${verification.ledger})`);
  }
}

async function main() {
  const { opts, positional } = parseArgs(process.argv.slice(2));
  if (opts.version) { console.log(VERSION); return; }
  const command = positional.shift();
  if (opts.help || !command) { console.log(HELP); return; }
  switch (command) {
    case "link": await cmdLink(opts); break;
    case "pay": await cmdPay(positional, opts); break;
    case "verify": await cmdVerify(positional, opts); break;
    case "new": await cmdNew(opts); break;
    case "demo": await cmdDemo(opts); break;
    default: throw new OrbitPayError(`Unknown command "${command}". Run orbitpay --help.`, "invalid_args");
  }
}

main().catch((error) => {
  if (error instanceof OrbitPayError) {
    console.error(`error: ${error.message}`);
  } else {
    console.error(`error: ${error?.message ?? error}`);
  }
  process.exitCode = 1;
});
