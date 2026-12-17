import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import {
  DEFAULT_BASE_URL,
  NETWORKS,
  OrbitPayError,
  buildLink,
  isValidPublicKey,
  normalizeAmount,
  parseAsset,
  parseLink,
  toStroops,
  utf8Length,
  validateInvoice,
  validateMemo
} from "../src/core.js";

const A = Keypair.random().publicKey();
const B = Keypair.random().publicKey();

test("network constants match the official Stellar SDK", () => {
  assert.equal(NETWORKS.testnet.passphrase, Networks.TESTNET);
  assert.equal(NETWORKS.public.passphrase, Networks.PUBLIC);
  assert.equal(NETWORKS.testnet.horizon, "https://horizon-testnet.stellar.org");
  assert.equal(NETWORKS.public.horizon, "https://horizon.stellar.org");
});

test("public key validation accepts real keys and rejects tampering", () => {
  assert.equal(isValidPublicKey(A), true);
  assert.equal(isValidPublicKey(B), true);
  const tampered = A.slice(0, 55) + (A[55] === "A" ? "B" : "A");
  assert.equal(isValidPublicKey(tampered), false);
  assert.equal(isValidPublicKey(""), false);
  assert.equal(isValidPublicKey("S" + A.slice(1)), false);
  assert.equal(isValidPublicKey(null), false);
});

test("amounts are normalised and converted to stroops exactly", () => {
  assert.equal(normalizeAmount("10"), "10");
  assert.equal(normalizeAmount("010.5000000"), "10.5");
  assert.equal(normalizeAmount("0.0000001"), "0.0000001");
  assert.equal(toStroops("12.5"), 125000000n);
  assert.equal(toStroops("0.0000001"), 1n);
  assert.equal(normalizeAmount("922337203685.4775807"), "922337203685.4775807");
});

test("invalid amounts are rejected", () => {
  for (const bad of ["0", "0.0000000", "-1", "1e3", "1.23456789", "10,5", "", " ", "abc", ".5", "5.", undefined, 10]) {
    assert.throws(() => normalizeAmount(bad), OrbitPayError, `expected ${String(bad)} to fail`);
  }
  assert.throws(() => normalizeAmount("922337203685.4775808"), /too large/);
});

test("assets parse to native or issued descriptors", () => {
  assert.deepEqual(parseAsset(), { type: "native", code: "XLM", issuer: null, id: "XLM" });
  assert.equal(parseAsset("native").id, "XLM");
  assert.equal(parseAsset("xlm").id, "XLM");
  assert.equal(parseAsset(`USDC:${B}`).id, `USDC:${B}`);
  assert.equal(parseAsset(`USDC:${B}`).type, "issued");
  assert.throws(() => parseAsset("USDC"), OrbitPayError);
  assert.throws(() => parseAsset(`TOOLONGASSETCODE:${B}`), OrbitPayError);
  assert.throws(() => parseAsset("USDC:notakey"), OrbitPayError);
  assert.throws(() => parseAsset("USD$:" + B), OrbitPayError);
});

test("memos respect the 28 byte UTF-8 limit", () => {
  assert.equal(validateMemo("  INV-001  "), "INV-001");
  assert.equal(validateMemo("a".repeat(28)), "a".repeat(28));
  assert.equal(utf8Length("é".repeat(14)), 28);
  assert.equal(validateMemo("é".repeat(14)), "é".repeat(14));
  assert.throws(() => validateMemo("a".repeat(29)), /too long/);
  assert.throws(() => validateMemo("é".repeat(15)), /too long/);
  assert.throws(() => validateMemo(""), OrbitPayError);
  assert.throws(() => validateMemo("line\nbreak"), OrbitPayError);
  assert.throws(() => validateMemo(undefined), OrbitPayError);
});

test("invoice validation applies defaults and canonicalises fields", () => {
  const invoice = validateInvoice({ to: A, amount: "010.500", memo: " INV-1 ", label: "  Studio  " });
  assert.deepEqual(invoice, {
    v: 1,
    to: A,
    amount: "10.5",
    asset: "XLM",
    memo: "INV-1",
    network: "testnet",
    label: "Studio"
  });
  assert.throws(() => validateInvoice({ to: "bad", amount: "1", memo: "x" }), /Destination/);
  assert.throws(() => validateInvoice({ to: A, amount: "1", memo: "x", network: "futurenet" }), /Unknown network/);
  assert.throws(() => validateInvoice(null), OrbitPayError);
  assert.throws(() => validateInvoice({ to: A, amount: "1", memo: "x", label: "x".repeat(81) }), /Label/);
});

test("links round-trip through hash, query and bare-query forms", () => {
  const invoice = { to: A, amount: "12.5", asset: `USDC:${B}`, memo: "Commande 42", network: "public", label: "Atelier Café" };
  const link = buildLink(invoice, { baseUrl: "https://pay.example.com/" });
  assert.match(link, /^https:\/\/pay\.example\.com\/#\/pay\?v=1&to=G/);
  assert.deepEqual(parseLink(link), validateInvoice(invoice));

  const hash = link.slice(link.indexOf("#"));
  assert.deepEqual(parseLink(hash), validateInvoice(invoice));

  const query = "to=" + A + "&amount=3&asset=XLM&memo=TEST&network=testnet";
  assert.equal(parseLink(query).amount, "3");
  assert.equal(parseLink("?" + query).memo, "TEST");
  assert.equal(parseLink(`https://host/path?${query}`).network, "testnet");
});

test("default base URL and malformed links are handled", () => {
  const link = buildLink({ to: A, amount: "1", memo: "m" });
  assert.ok(link.startsWith(DEFAULT_BASE_URL + "/#/pay?"));
  assert.throws(() => buildLink({ to: A, amount: "1", memo: "m" }, { baseUrl: "ftp://nope" }), /Base URL/);
  assert.throws(() => parseLink(""), /empty/);
  assert.throws(() => parseLink("not a link"), /Not a valid/);
  assert.throws(() => parseLink("https://x/#/pay?v=2&to=" + A + "&amount=1&asset=XLM&memo=m&network=testnet"), /version/);
  assert.throws(() => parseLink("https://x/#/pay?to=" + A + "&amount=1&asset=XLM&memo=m"), /missing "network"/);
  assert.throws(() => parseLink("https://x/#/pay?to=" + A + "&amount=1&asset=XLM&memo=m&network=testnet&v=2"), /version/);
});
