import test from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { OrbitPayError, validateInvoice } from "../src/core.js";
import { verifyPayment } from "../src/verify.js";

const DEST = Keypair.random().publicKey();
const FROM = Keypair.random().publicKey();
const ISSUER = Keypair.random().publicKey();

function invoice(overrides = {}) {
  return validateInvoice({ to: DEST, amount: "10", asset: "XLM", memo: "INV-42", ...overrides });
}

function mockFetch(handler) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const result = handler(String(url));
    if (result instanceof Error) throw result;
    const { status = 200, body = {} } = result;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body
    };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

function payment(overrides = {}) {
  return {
    type: "payment",
    to: DEST,
    from: FROM,
    amount: "10.0000000",
    asset_type: "native",
    transaction_hash: "hash-ok",
    transaction_successful: true,
    paging_token: "100",
    ...overrides
  };
}

function tx(overrides = {}) {
  return { successful: true, memo_type: "text", memo: "INV-42", ledger: 1234, created_at: "2026-12-18T10:00:00Z", ...overrides };
}

test("finds a matching payment and confirms the transaction memo", async () => {
  const fetchImpl = mockFetch((url) => {
    if (url.includes("/payments")) return { body: { _embedded: { records: [payment()] } } };
    if (url.includes("/transactions/hash-ok")) return { body: tx() };
    throw new Error("unexpected " + url);
  });
  const result = await verifyPayment(invoice(), { fetchImpl });
  assert.equal(result.paid, true);
  assert.equal(result.txHash, "hash-ok");
  assert.equal(result.ledger, 1234);
  assert.equal(result.amount, "10");
  assert.equal(result.asset, "XLM");
  assert.equal(result.memo, "INV-42");
  assert.equal(result.from, FROM);
  assert.equal(result.scanned, 1);
  assert.match(result.explorerUrl, /stellar\.expert\/explorer\/testnet\/tx\/hash-ok$/);
  assert.match(fetchImpl.calls[0], /accounts\/.+\/payments\?order=desc&limit=200&include_failed=false/);
  assert.match(fetchImpl.calls[0], /horizon-testnet\.stellar\.org/);
});

test("skips wrong memo, wrong amount, wrong asset and failed transactions", async () => {
  const records = [
    payment({ transaction_hash: "wrong-memo" }),
    payment({ transaction_hash: "wrong-amount", amount: "9.9999999" }),
    payment({ transaction_hash: "wrong-asset", asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: ISSUER }),
    payment({ transaction_hash: "failed", transaction_successful: false }),
    payment({ transaction_hash: "hash-ok" })
  ];
  const fetchImpl = mockFetch((url) => {
    if (url.includes("/payments")) return { body: { _embedded: { records } } };
    if (url.includes("/transactions/wrong-memo")) return { body: tx({ memo: "OTHER" }) };
    if (url.includes("/transactions/wrong-amount")) return { body: tx() };
    if (url.includes("/transactions/wrong-asset")) return { body: tx() };
    if (url.includes("/transactions/failed")) throw new Error("should not be fetched");
    if (url.includes("/transactions/hash-ok")) return { body: tx() };
    throw new Error("unexpected " + url);
  });
  const result = await verifyPayment(invoice(), { fetchImpl });
  assert.equal(result.paid, true);
  assert.equal(result.txHash, "hash-ok");
  assert.equal(result.scanned, 5);
});

test("requires a text memo match and ignores non-text memos", async () => {
  const fetchImpl = mockFetch((url) => {
    if (url.includes("/payments")) return { body: { _embedded: { records: [payment()] } } };
    return { body: tx({ memo_type: "hash", memo: "abcd" }) };
  });
  const result = await verifyPayment(invoice(), { fetchImpl });
  assert.deepEqual(result, { paid: false, network: "testnet", scanned: 1 });
});

test("supports issued assets and create_account operations", async () => {
  const issued = invoice({ asset: `USDC:${ISSUER}` });
  const records = [{
    type: "payment",
    to: DEST,
    from: FROM,
    amount: "10.0000000",
    asset_type: "credit_alphanum4",
    asset_code: "USDC",
    asset_issuer: ISSUER,
    transaction_hash: "issued-hash",
    transaction_successful: true
  }];
  const fetchIssued = mockFetch((url) => {
    if (url.includes("/payments")) return { body: { _embedded: { records } } };
    return { body: tx() };
  });
  const paid = await verifyPayment(issued, { fetchImpl: fetchIssued });
  assert.equal(paid.paid, true);
  assert.equal(paid.asset, `USDC:${ISSUER}`);

  const createRecords = [{
    type: "create_account",
    account: DEST,
    funder: FROM,
    starting_balance: "10.0000000",
    transaction_hash: "create-hash",
    transaction_successful: true
  }];
  const fetchCreate = mockFetch((url) => {
    if (url.includes("/payments")) return { body: { _embedded: { records: createRecords } } };
    return { body: tx() };
  });
  const created = await verifyPayment(invoice(), { fetchImpl: fetchCreate });
  assert.equal(created.paid, true);
  assert.equal(created.txHash, "create-hash");
});

test("paginates with cursors and stops on a short page", async () => {
  const page1 = [
    payment({ transaction_hash: "p1a", amount: "1", paging_token: "20" }),
    payment({ transaction_hash: "p1b", amount: "2", paging_token: "10" })
  ];
  const page2 = [payment({ transaction_hash: "old", amount: "3", paging_token: "9" }), payment({ transaction_hash: "hash-ok", paging_token: "8" })];
  const fetchImpl = mockFetch((url) => {
    if (url.includes("cursor=10")) return { body: { _embedded: { records: page2 } } };
    if (url.includes("/payments")) return { body: { _embedded: { records: page1 } } };
    return { body: tx() };
  });
  const result = await verifyPayment(invoice(), { fetchImpl, pageSize: 2 });
  assert.equal(result.paid, true);
  assert.equal(result.txHash, "hash-ok");
  assert.equal(result.scanned, 4);
  assert.ok(fetchImpl.calls.some((url) => url.includes("cursor=10")));
});

test("respects maxPages when nothing matches", async () => {
  const fullPage = [payment({ paging_token: "9" }), payment({ paging_token: "8" })];
  let pages = 0;
  const fetchImpl = mockFetch((url) => {
    if (url.includes("/payments")) { pages++; return { body: { _embedded: { records: fullPage } } }; }
    return { body: tx({ memo: "NOPE" }) };
  });
  const result = await verifyPayment(invoice(), { fetchImpl, pageSize: 2, maxPages: 2 });
  assert.deepEqual(result, { paid: false, network: "testnet", scanned: 4 });
  assert.equal(pages, 2);
});

test("reports Horizon errors, missing accounts and network failures", async () => {
  const serverError = mockFetch(() => ({ status: 500, body: {} }));
  await assert.rejects(() => verifyPayment(invoice(), { fetchImpl: serverError }), (error) => error instanceof OrbitPayError && error.code === "horizon_error");

  const missing = mockFetch(() => ({ status: 404, body: {} }));
  await assert.rejects(() => verifyPayment(invoice(), { fetchImpl: missing }), (error) => error.code === "account_not_found");

  const offline = mockFetch(() => new Error("socket closed"));
  await assert.rejects(() => verifyPayment(invoice(), { fetchImpl: offline }), (error) => error.code === "network_error");

  const malformed = mockFetch(() => ({ body: { nope: true } }));
  await assert.rejects(() => verifyPayment(invoice(), { fetchImpl: malformed }), (error) => error.code === "horizon_error");
});

test("uses the configured Horizon URL and public network explorer", async () => {
  const fetchImpl = mockFetch((url) => {
    if (url.includes("/payments")) return { body: { _embedded: { records: [payment()] } } };
    return { body: tx() };
  });
  const result = await verifyPayment(invoice({ network: "public" }), { fetchImpl, horizonUrl: "https://horizon.example.org/" });
  assert.match(fetchImpl.calls[0], /^https:\/\/horizon\.example\.org\/accounts\//);
  assert.match(result.explorerUrl, /explorer\/public\/tx\/hash-ok$/);
});
