// Read-only settlement check against Horizon. No keys, no writes.

import {
  NETWORKS,
  OrbitPayError,
  parseAsset,
  toStroops,
  validateInvoice,
  explorerTxUrl
} from "./core.js";

const DEFAULT_PAGE_SIZE = 200;
const DEFAULT_MAX_PAGES = 5;
const MATCHING_TYPES = new Set(["payment", "path_payment_strict_receive", "create_account"]);

function assetFromRecord(record) {
  if (record.asset_type === "native") return { type: "native", code: "XLM", issuer: null };
  return { type: "issued", code: record.asset_code, issuer: record.asset_issuer };
}

function assetMatches(record, wanted) {
  const got = assetFromRecord(record);
  if (wanted.type === "native") return got.type === "native";
  return got.type === "issued" && got.code === wanted.code && got.issuer === wanted.issuer;
}

function candidateFromOperation(record, invoice) {
  if (!record || typeof record !== "object") return null;
  if (!MATCHING_TYPES.has(record.type)) return null;
  if (record.transaction_successful === false) return null;
  const wantedAsset = parseAsset(invoice.asset);
  let destination;
  let amount;
  let from;
  if (record.type === "create_account") {
    if (wantedAsset.type !== "native") return null;
    destination = record.account;
    amount = record.starting_balance;
    from = record.funder;
  } else {
    destination = record.to;
    amount = record.amount;
    from = record.from;
    if (!assetMatches(record, wantedAsset)) return null;
  }
  if (destination !== invoice.to) return null;
  if (typeof amount !== "string" || typeof record.transaction_hash !== "string") return null;
  let actual;
  try {
    actual = toStroops(amount);
  } catch {
    return null;
  }
  if (actual !== toStroops(invoice.amount)) return null;
  return { txHash: record.transaction_hash, from, amount };
}

async function getJson(fetchImpl, url, timeoutMs) {
  let response;
  const controller = typeof AbortController !== "undefined" && timeoutMs ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    response = await fetchImpl(url, {
      headers: { Accept: "application/json" },
      signal: controller ? controller.signal : undefined
    });
  } catch (error) {
    if (timer) clearTimeout(timer);
    const reason = error && error.name === "AbortError" ? "request timed out" : error.message;
    throw new OrbitPayError(`Could not reach Horizon (${reason})`, "network_error");
  }
  if (timer) clearTimeout(timer);
  if (!response.ok) {
    const status = response.status;
    if (status === 404) return { notFound: true };
    throw new OrbitPayError(`Horizon returned HTTP ${status}`, "horizon_error");
  }
  return response.json();
}

/**
 * Check whether an invoice has been paid on-chain.
 *
 * Scans the destination account's most recent payments, newest first, and
 * confirms the matching transaction's memo. Returns { paid: false, scanned }
 * when nothing matches, or { paid: true, txHash, ... } on the first match.
 */
export async function verifyPayment(input, options = {}) {
  const invoice = validateInvoice(input);
  const cfg = NETWORKS[invoice.network];
  const horizon = (options.horizonUrl ?? cfg.horizon).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new OrbitPayError("No fetch implementation available", "network_error");
  }
  const pageSize = Math.min(Math.max(1, options.pageSize ?? DEFAULT_PAGE_SIZE), 200);
  const maxPages = Math.max(1, options.maxPages ?? DEFAULT_MAX_PAGES);
  const timeoutMs = options.timeoutMs ?? 15000;
  let cursor = null;
  let scanned = 0;

  for (let page = 0; page < maxPages; page++) {
    const url = new URL(`${horizon}/accounts/${encodeURIComponent(invoice.to)}/payments`);
    url.searchParams.set("order", "desc");
    url.searchParams.set("limit", String(pageSize));
    url.searchParams.set("include_failed", "false");
    if (cursor) url.searchParams.set("cursor", cursor);

    const payload = await getJson(fetchImpl, url.toString(), timeoutMs);
    if (payload.notFound) {
      throw new OrbitPayError("Destination account was not found on this network", "account_not_found");
    }
    const records = payload?._embedded?.records;
    if (!Array.isArray(records)) {
      throw new OrbitPayError("Unexpected Horizon response while reading payments", "horizon_error");
    }

    for (const record of records) {
      scanned++;
      const candidate = candidateFromOperation(record, invoice);
      if (!candidate) continue;
      const tx = await getJson(
        fetchImpl,
        `${horizon}/transactions/${encodeURIComponent(candidate.txHash)}`,
        timeoutMs
      );
      if (tx.notFound) continue;
      const memoMatches =
        tx.memo_type === "text" && typeof tx.memo === "string" && tx.memo === invoice.memo;
      if (!memoMatches || tx.successful === false) continue;
      return {
        paid: true,
        network: invoice.network,
        destination: invoice.to,
        amount: invoice.amount,
        asset: invoice.asset,
        memo: invoice.memo,
        from: candidate.from,
        txHash: candidate.txHash,
        ledger: tx.ledger ?? tx.ledger_attr ?? null,
        createdAt: tx.created_at ?? null,
        explorerUrl: explorerTxUrl(invoice.network, candidate.txHash),
        scanned
      };
    }

    if (records.length < pageSize) break;
    const last = records[records.length - 1];
    if (!last || !last.paging_token || last.paging_token === cursor) break;
    cursor = last.paging_token;
  }

  return { paid: false, network: invoice.network, scanned };
}
