// Testnet/public payment helpers built on the official Stellar SDK.

import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder
} from "@stellar/stellar-sdk";
import {
  NETWORKS,
  OrbitPayError,
  parseAsset,
  parseLink,
  validateInvoice,
  explorerTxUrl
} from "./core.js";

function sdkAsset(assetId) {
  const asset = parseAsset(assetId);
  return asset.type === "native" ? Asset.native() : new Asset(asset.code, asset.issuer);
}

/** Build (but do not sign) the payment transaction for an invoice. */
export function buildPaymentTransaction(input, sourceAccount, network = "testnet", timeoutSeconds = 60) {
  const invoice = validateInvoice(input);
  const cfg = NETWORKS[invoice.network];
  if (!NETWORKS[network]) throw new OrbitPayError(`Unknown network "${network}"`, "invalid_network");
  return new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase: cfg.passphrase
  })
    .addOperation(
      Operation.payment({
        destination: invoice.to,
        asset: sdkAsset(invoice.asset),
        amount: invoice.amount
      })
    )
    .addMemo(Memo.text(invoice.memo))
    .setTimeout(timeoutSeconds)
    .build();
}

function explainSubmitError(error) {
  const data = error?.response?.data;
  const codes = data?.extras?.result_codes;
  if (codes) {
    const tx = codes.transaction ? `transaction ${codes.transaction}` : "transaction failed";
    const ops = Array.isArray(codes.operations) && codes.operations.length
      ? ` (${codes.operations.join(", ")})`
      : "";
    return `Stellar rejected the payment: ${tx}${ops}`;
  }
  if (data?.detail) return `Stellar rejected the payment: ${data.detail}`;
  if (error?.response?.status) return `Stellar rejected the payment (HTTP ${error.response.status})`;
  return `Could not submit the payment: ${error?.message ?? "unknown error"}`;
}

/**
 * Pay an OrbitPay link with a Stellar secret key.
 * The secret is only used locally to sign; it is never sent anywhere.
 */
export async function payLink(linkInput, options = {}) {
  const invoice = parseLink(linkInput);
  const cfg = NETWORKS[invoice.network];
  const secret = options.secret;
  if (typeof secret !== "string" || !secret.trim()) {
    throw new OrbitPayError("A Stellar secret key is required to pay (--secret or ORBITPAY_SECRET)", "missing_secret");
  }
  let keypair;
  try {
    keypair = Keypair.fromSecret(secret.trim());
  } catch {
    throw new OrbitPayError("Invalid Stellar secret key", "invalid_secret");
  }
  const horizonUrl = (options.horizonUrl ?? cfg.horizon).replace(/\/+$/, "");
  const server = new Horizon.Server(horizonUrl);
  const source = keypair.publicKey();

  let account;
  try {
    account = await server.loadAccount(source);
  } catch (error) {
    const status = error?.response?.status;
    if (status === 404) {
      throw new OrbitPayError(`Payer account ${source} does not exist on ${invoice.network}`, "account_not_found");
    }
    throw new OrbitPayError(`Could not load payer account from Horizon: ${error?.message ?? "network error"}`, "network_error");
  }

  const tx = buildPaymentTransaction(invoice, account, invoice.network, options.timeout ?? 60);
  tx.sign(keypair);

  let result;
  try {
    result = await server.submitTransaction(tx);
  } catch (error) {
    throw new OrbitPayError(explainSubmitError(error), "submit_failed");
  }
  const txHash = result.hash;
  return {
    paid: true,
    network: invoice.network,
    destination: invoice.to,
    amount: invoice.amount,
    asset: invoice.asset,
    memo: invoice.memo,
    from: source,
    txHash,
    ledger: result.ledger_attr ?? result.ledger ?? null,
    explorerUrl: explorerTxUrl(invoice.network, txHash)
  };
}

/** Create and friendbot-fund a disposable Stellar testnet account. */
export async function createTestnetAccount(options = {}) {
  const cfg = NETWORKS.testnet;
  const horizonUrl = (options.horizonUrl ?? cfg.horizon).replace(/\/+$/, "");
  const fundUrl = (options.fundUrl ?? cfg.friendbot).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const keypair = Keypair.random();
  const publicKey = keypair.publicKey();

  let response;
  try {
    response = await fetchImpl(`${fundUrl}/?addr=${encodeURIComponent(publicKey)}`);
  } catch (error) {
    throw new OrbitPayError(`Could not reach Friendbot: ${error?.message ?? "network error"}`, "network_error");
  }
  if (!response.ok) {
    throw new OrbitPayError(`Friendbot returned HTTP ${response.status}`, "fund_failed");
  }

  const deadline = Date.now() + (options.waitMs ?? 30000);
  for (;;) {
    const check = await fetchImpl(`${horizonUrl}/accounts/${encodeURIComponent(publicKey)}`, {
      headers: { Accept: "application/json" }
    });
    if (check.ok) break;
    if (Date.now() > deadline) {
      throw new OrbitPayError("Friendbot accepted the request but the account is not visible yet", "fund_timeout");
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  return { publicKey, secret: keypair.secret(), funded: true, network: "testnet" };
}

export { Networks };
