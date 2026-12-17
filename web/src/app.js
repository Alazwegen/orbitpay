import qrcode from "qrcode-generator";
import { requestAccess, signTransaction, getNetwork, isConnected } from "@stellar/freighter-api";
import { Asset, BASE_FEE, Horizon, Memo, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  DEFAULT_BASE_URL,
  NETWORKS,
  buildLink,
  parseAsset,
  parseLink,
  validateInvoice,
  explorerTxUrl,
  explorerAccountUrl,
  utf8Length
} from "../../src/core.js";
import { verifyPayment } from "../../src/verify.js";
import demo from "./demo.json";

const encoder = new TextEncoder();
qrcode.stringToBytes = (text) => Array.from(encoder.encode(text));

const app = document.getElementById("app");
const GITHUB_URL = "https://github.com/Alazwegen/orbitpay";
const MEMO_MAX_BYTES = 28;

/* --------------------------------- utils ---------------------------------- */

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function shortKey(key, head = 6, tail = 6) {
  if (!key) return "";
  return `${key.slice(0, head)}…${key.slice(-tail)}`;
}

function baseUrl() {
  if (!window.location.protocol.startsWith("http")) return DEFAULT_BASE_URL;
  const path = window.location.pathname.replace(/\/index\.html$/, "").replace(/\/+$/, "");
  return window.location.origin + path;
}

function qrSvg(text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 5, margin: 6, scalable: true });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

function toast(message) {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.className = "toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 2200);
}

function brandHeader() {
  return `
  <header class="site-header">
    <a class="brand" href="#/" aria-label="OrbitPay home">
      <svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="10" fill="currentColor"/><ellipse cx="24" cy="24" rx="21" ry="8" fill="none" stroke="currentColor" stroke-width="2.4" transform="rotate(-28 24 24)"/><circle cx="40" cy="14" r="3" fill="currentColor"/></svg>
      <span>OrbitPay</span>
    </a>
    <nav class="site-nav" aria-label="Main">
      <a href="#/">Create link</a>
      <a href="#proof">Testnet proof</a>
      <a href="${GITHUB_URL}" target="_blank" rel="noopener">GitHub ↗</a>
    </nav>
  </header>`;
}

function footer() {
  return `
  <footer class="site-footer">
    <div><strong>OrbitPay</strong> · Serverless payment links for Stellar · MIT License</div>
    <div class="footer-links"><a href="${GITHUB_URL}" target="_blank" rel="noopener">Source</a><span>·</span><span>Built for Stellar Hacks: Full Orbit</span></div>
  </footer>`;
}

/* ---------------------------------- home ---------------------------------- */

function renderHome() {
  const initial = {
    to: demo.merchant,
    amount: "10",
    asset: "XLM",
    memo: demo.invoice.memo,
    label: "OrbitPay testnet demo",
    network: "testnet"
  };
  let initialLink = "";
  try {
    initialLink = buildLink(initial, { baseUrl: baseUrl() });
  } catch {
    initialLink = demo.link;
  }

  app.innerHTML = `
  ${brandHeader()}
  <main class="home">
    <section class="hero">
      <div class="hero-copy">
        <p class="eyebrow"><span class="dot"></span> Stellar payment links · no backend</p>
        <h1>Invoices that<br><em>travel light.</em></h1>
        <p class="lede">OrbitPay turns a Stellar address, an amount and a memo into one shareable link. No accounts, no database, no custodian: the payment settles straight to your wallet and anyone can verify it on-chain.</p>
        <div class="hero-actions">
          <a class="btn btn-primary" href="#builder">Create a payment link</a>
          <a class="btn btn-ghost" href="#proof">See a testnet payment</a>
        </div>
        <ul class="hero-facts">
          <li><b>0</b><span>servers to run</span></li>
          <li><b>3–5 s</b><span>to settle</span></li>
          <li><b>7</b><span>decimal places</span></li>
          <li><b>MIT</b><span>open source</span></li>
        </ul>
      </div>
      <div class="hero-visual" aria-hidden="true">
        <div class="orbit-ring ring-1"></div>
        <div class="orbit-ring ring-2"></div>
        <div class="invoice-preview">
          <div class="preview-top">
            <span class="badge badge-testnet">TESTNET</span>
            <span class="preview-brand">ORBITPAY / 001</span>
          </div>
          <p class="preview-label">Payment request</p>
          <p class="preview-amount">10.00 <small>XLM</small></p>
          <div class="preview-meta">
            <div><span>Memo</span><b>${esc(demo.invoice.memo)}</b></div>
            <div><span>To</span><b>${esc(shortKey(demo.merchant, 5, 5))}</b></div>
          </div>
          <div class="preview-stamp">SETTLED ON-CHAIN</div>
        </div>
      </div>
    </section>

    <section class="section builder" id="builder">
      <div class="section-head">
        <p class="eyebrow">01 · Create</p>
        <h2>Make a link in seconds.</h2>
        <p>Everything the payer needs is encoded in the link itself. We never touch the funds.</p>
      </div>
      <div class="builder-grid">
        <form class="card form-card" id="linkForm" novalidate>
          <label class="field"><span>Destination address <small>G…</small></span>
            <input id="fTo" name="to" type="text" spellcheck="false" autocomplete="off" value="${esc(initial.to)}" required>
          </label>
          <div class="field-row">
            <label class="field"><span>Amount</span>
              <input id="fAmount" name="amount" type="text" inputmode="decimal" autocomplete="off" value="${esc(initial.amount)}" required>
            </label>
            <label class="field"><span>Asset</span>
              <input id="fAsset" name="asset" type="text" spellcheck="false" autocomplete="off" value="${esc(initial.asset)}" placeholder="XLM or CODE:ISSUER" required>
            </label>
          </div>
          <label class="field"><span>Memo <small id="memoCount">0 / 28 bytes</small></span>
            <input id="fMemo" name="memo" type="text" autocomplete="off" value="${esc(initial.memo)}" required>
          </label>
          <div class="field-row">
            <label class="field"><span>Label <small>optional</small></span>
              <input id="fLabel" name="label" type="text" autocomplete="off" value="${esc(initial.label)}" placeholder="Studio session">
            </label>
            <label class="field"><span>Network</span>
              <select id="fNetwork" name="network">
                <option value="testnet" selected>Stellar Testnet</option>
                <option value="public">Stellar Public Network</option>
              </select>
            </label>
          </div>
          <p class="form-error" id="formError" role="alert" hidden></p>
          <button class="btn btn-primary btn-wide" type="submit">Create payment link</button>
          <p class="form-note">Prefer the terminal? <code>npx orbitpay link --to G… --amount 12.5 --memo INV-001</code></p>
        </form>

        <div class="card result-card" id="resultCard">
          <div class="result-head">
            <span class="badge" id="resultBadge">READY</span>
            <span class="result-title">Your payment link</span>
          </div>
          <div class="qr-wrap" id="qrHome">${qrSvg(initialLink)}</div>
          <div class="link-row">
            <input id="linkOutput" type="text" readonly value="${esc(initialLink)}" aria-label="Payment link">
            <button class="btn btn-small" id="copyLink" type="button">Copy</button>
          </div>
          <div class="result-actions">
            <a class="btn btn-amber" id="openPay" href="${esc(initialLink.replace(/^https?:\/\/[^/]+/, ""))}">Open payment page →</a>
            <button class="btn btn-ghost btn-small" id="refreshQr" type="button">Refresh QR</button>
          </div>
          <p class="result-hint">The QR code encodes the full link, so a payer can scan it straight from your screen.</p>
        </div>
      </div>
    </section>

    <section class="section steps">
      <div class="section-head">
        <p class="eyebrow">02 · How it works</p>
        <h2>Three steps, zero middlemen.</h2>
      </div>
      <div class="step-grid">
        <article class="step"><span class="step-num">1</span><h3>Encode</h3><p>Address, amount, asset and memo become a URL fragment. It works on any static host, even offline from your own laptop.</p></article>
        <article class="step"><span class="step-num">2</span><h3>Pay</h3><p>The payer opens the link and signs a standard Stellar payment with Freighter, or runs one CLI command. Funds go directly to your account.</p></article>
        <article class="step"><span class="step-num">3</span><h3>Verify</h3><p>Anyone can check settlement against Horizon: matching destination, asset, amount and memo in a successful transaction.</p></article>
      </div>
    </section>

    <section class="section proof" id="proof">
      <div class="proof-card">
        <div class="section-head">
          <p class="eyebrow">03 · Live proof</p>
          <h2>A real payment, settled on testnet.</h2>
          <p>Two disposable accounts, funded by Friendbot. This link was paid by the OrbitPay CLI and then found by the same verifier the page uses.</p>
        </div>
        <div class="proof-grid">
          <div>
            <div class="proof-line"><span>Amount</span><b>10 XLM</b></div>
            <div class="proof-line"><span>Memo</span><b>${esc(demo.invoice.memo)}</b></div>
            <div class="proof-line"><span>Ledger</span><b>${esc(demo.ledger ?? "confirmed")}</b></div>
            <div class="proof-line"><span>Date</span><b>${esc((demo.generatedAt || "").slice(0, 10))}</b></div>
          </div>
          <div>
            <div class="proof-line"><span>Transaction</span><a href="${esc(demo.explorerUrl)}" target="_blank" rel="noopener">${esc(shortKey(demo.txHash, 10, 8))} ↗</a></div>
            <div class="proof-line"><span>Payer</span><span class="mono">${esc(shortKey(demo.payer, 6, 6))}</span></div>
            <div class="proof-line"><span>Merchant</span><span class="mono">${esc(shortKey(demo.merchant, 6, 6))}</span></div>
            <a class="btn btn-amber btn-small" style="margin-top:14px" href="${esc(demo.link.replace(/^https?:\/\/[^/]+/, ""))}">Open the settled invoice →</a>
          </div>
        </div>
      </div>
    </section>
  </main>
  ${footer()}`;

  const $ = (id) => document.getElementById(id);
  const memoInput = $("fMemo");
  const count = $("memoCount");
  const updateCount = () => {
    const bytes = utf8Length(memoInput.value.trim());
    count.textContent = `${bytes} / ${MEMO_MAX_BYTES} bytes`;
    count.classList.toggle("over", bytes > MEMO_MAX_BYTES);
  };
  updateCount();

  let currentLink = initialLink;
  let currentInvoice = initial;
  const form = $("linkForm");
  const errorEl = $("formError");

  function updatePreview(input) {
    currentLink = buildLink(input, { baseUrl: baseUrl() });
    currentInvoice = input;
    $("linkOutput").value = currentLink;
    $("qrHome").innerHTML = qrSvg(currentLink);
    $("openPay").href = currentLink.replace(/^https?:\/\/[^/]+/, "");
    const badge = $("resultBadge");
    badge.textContent = input.network === "testnet" ? "TESTNET" : "PUBLIC";
    badge.className = `badge ${input.network === "testnet" ? "badge-testnet" : "badge-public"}`;
    const card = $("resultCard");
    card.classList.add("fresh");
    setTimeout(() => card.classList.remove("fresh"), 700);
  }

  form.addEventListener("input", () => {
    updateCount();
    const input = {
      to: $("fTo").value.trim(),
      amount: $("fAmount").value.trim(),
      asset: $("fAsset").value.trim() || "XLM",
      memo: memoInput.value,
      network: $("fNetwork").value,
      label: $("fLabel").value
    };
    try {
      const invoice = validateInvoice(input);
      errorEl.hidden = true;
      updatePreview(invoice);
    } catch (error) {
      // Show live errors only once the user has typed something in every required field.
      if (input.to && input.amount && input.memo.trim()) {
        errorEl.textContent = error.message;
        errorEl.hidden = false;
      }
    }
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const invoice = validateInvoice({
        to: $("fTo").value.trim(),
        amount: $("fAmount").value.trim(),
        asset: $("fAsset").value.trim() || "XLM",
        memo: memoInput.value,
        network: $("fNetwork").value,
        label: $("fLabel").value
      });
      errorEl.hidden = true;
      updatePreview(invoice);
      toast("Payment link ready");
    } catch (error) {
      errorEl.textContent = error.message;
      errorEl.hidden = false;
    }
  });

  $("copyLink").addEventListener("click", async () => {
    const ok = await copyText($("linkOutput").value);
    toast(ok ? "Link copied" : "Select the link and copy it");
  });

  $("refreshQr").addEventListener("click", () => {
    $("qrHome").innerHTML = qrSvg($("linkOutput").value);
    toast("QR refreshed");
  });
}

/* ---------------------------------- pay ----------------------------------- */

function payViewHtml(invoice, link) {
  const cfg = NETWORKS[invoice.network];
  const isTestnet = invoice.network === "testnet";
  const asset = parseAsset(invoice.asset);
  const assetLabel = asset.type === "native" ? "XLM" : asset.code;
  return `
  ${brandHeader()}
  <main class="pay-page">
    <div class="pay-top">
      <a class="back-link" href="#/">← Create your own payment link</a>
    </div>
    <div class="pay-grid">
      <section class="card invoice-card">
        <div class="invoice-top">
          <span class="badge ${isTestnet ? "badge-testnet" : "badge-public"}">${isTestnet ? "TESTNET" : "PUBLIC"}</span>
          <span class="invoice-id">PAYMENT REQUEST${invoice.label ? " · " + esc(invoice.label.toUpperCase()) : ""}</span>
        </div>
        <p class="invoice-kicker">Amount due</p>
        <p class="invoice-amount">${esc(invoice.amount)} <small>${esc(assetLabel)}</small></p>
        <dl class="invoice-meta">
          <div><dt>Memo</dt><dd><b>${esc(invoice.memo)}</b></dd></div>
          <div><dt>Destination</dt><dd><span class="mono">${esc(shortKey(invoice.to, 8, 8))}</span>
            <button class="icon-btn" id="copyAddress" type="button" title="Copy full address">Copy</button></dd></div>
          <div><dt>Network</dt><dd>${esc(cfg.label)}</dd></div>
          ${asset.type === "issued" ? `<div><dt>Issuer</dt><dd><span class="mono">${esc(shortKey(asset.issuer, 8, 8))}</span></dd></div>` : ""}
        </dl>
        <div class="qr-panel">
          <div class="qr-wrap qr-small" id="qrPay">${qrSvg(link)}</div>
          <div>
            <p class="qr-title">Scan to open this invoice</p>
            <p class="qr-text">The QR code contains the payment link. Scan it with a phone or share the link below.</p>
            <button class="btn btn-ghost btn-small" id="copyPayLink" type="button">Copy payment link</button>
          </div>
        </div>
        ${isTestnet ? `<p class="testnet-note">Testnet XLM has no real value. Set Freighter to <b>Testnet</b> before paying.</p>` : ""}
      </section>

      <section class="card pay-card">
        <h2>Pay this invoice</h2>
        <p class="pay-sub">Your wallet signs a standard Stellar payment. OrbitPay never holds your keys or funds.</p>
        <button class="btn btn-primary btn-wide" id="freighterPay" type="button">
          <span id="freighterLabel">Pay ${esc(invoice.amount)} ${esc(assetLabel)} with Freighter</span>
        </button>
        <p class="status-line" id="payStatus" role="status" aria-live="polite"></p>

        <div class="divider"><span>or from the command line</span></div>
        <div class="code-block">
          <code id="cliCmd">npx orbitpay pay "${link}" --secret S…</code>
          <button class="btn btn-small" id="copyCli" type="button">Copy</button>
        </div>
        <p class="pay-sub small">Works with any Stellar secret key that holds the funds. On testnet, get a disposable key with <code>npx orbitpay new</code>.</p>

        <div class="divider"><span>settlement check</span></div>
        <div class="verify-row">
          <button class="btn btn-amber btn-wide" id="verifyBtn" type="button">Check payment on-chain</button>
        </div>
        <div class="verify-box" id="verifyBox" aria-live="polite">
          <p class="muted">Checking Horizon for a matching payment…</p>
        </div>
      </section>
    </div>
  </main>
  ${footer()}`;
}

async function payWithFreighter(invoice) {
  const cfg = NETWORKS[invoice.network];
  const setStatus = (text, kind = "") => {
    const el = document.getElementById("payStatus");
    if (!el) return;
    el.textContent = text;
    el.className = `status-line ${kind}`;
  };
  const btn = document.getElementById("freighterPay");
  const label = document.getElementById("freighterLabel");
  const original = label.textContent;
  btn.disabled = true;
  label.textContent = "Waiting for wallet…";
  try {
    let connected;
    try {
      connected = await isConnected();
    } catch {
      connected = { isConnected: false };
    }
    if (!connected.isConnected) {
      throw new Error("Freighter was not detected. Install the Freighter extension, or pay from the CLI below.");
    }
    const net = await getNetwork();
    if (net.error) throw new Error(net.error.message || "Could not read the wallet network");
    if (net.networkPassphrase !== cfg.passphrase) {
      throw new Error(`Switch Freighter to ${invoice.network === "testnet" ? "Testnet" : "Public"} and try again.`);
    }
    const access = await requestAccess();
    if (access.error) throw new Error(access.error.message || "Freighter access was refused");
    const address = access.address;
    if (!address) throw new Error("No address returned by Freighter");

    setStatus("Loading your account from Horizon…");
    const server = new Horizon.Server(cfg.horizon);
    const account = await server.loadAccount(address);
    const asset = parseAsset(invoice.asset);
    const sdkAsset = asset.type === "native" ? Asset.native() : new Asset(asset.code, asset.issuer);
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: cfg.passphrase })
      .addOperation(Operation.payment({ destination: invoice.to, asset: sdkAsset, amount: invoice.amount }))
      .addMemo(Memo.text(invoice.memo))
      .setTimeout(60)
      .build();
    setStatus("Confirm the payment in Freighter…");
    const signed = await signTransaction(tx.toXDR(), { networkPassphrase: cfg.passphrase, address });
    if (signed.error) throw new Error(signed.error.message || "Signing failed");
    if (!signed.signedTxXdr) throw new Error("Freighter returned no signed transaction");
    setStatus("Submitting to Stellar…");
    const signedTx = TransactionBuilder.fromXDR(signed.signedTxXdr, cfg.passphrase);
    const result = await server.submitTransaction(signedTx);
    setStatus(`Paid. Transaction ${shortKey(result.hash, 8, 8)} confirmed.`, "ok");
    const box = document.getElementById("verifyBox");
    if (box) box.innerHTML = paidHtml({
      paid: true,
      network: invoice.network,
      amount: invoice.amount,
      asset: invoice.asset,
      memo: invoice.memo,
      from: address,
      txHash: result.hash,
      ledger: result.ledger_attr ?? result.ledger ?? null,
      explorerUrl: explorerTxUrl(invoice.network, result.hash)
    });
  } catch (error) {
    setStatus(error?.message || "Payment failed", "err");
  } finally {
    btn.disabled = false;
    label.textContent = original;
  }
}

function paidHtml(result) {
  return `
    <div class="receipt">
      <div class="receipt-head">
        <span class="receipt-check" aria-hidden="true">✓</span>
        <div><b>Payment settled</b><small>Matching payment found on ${esc(result.network)}</small></div>
      </div>
      <dl class="receipt-meta">
        <div><dt>Amount</dt><dd>${esc(result.amount)} ${esc(result.asset)}</dd></div>
        <div><dt>Memo</dt><dd>${esc(result.memo)}</dd></div>
        <div><dt>From</dt><dd class="mono">${esc(shortKey(result.from, 8, 8))}</dd></div>
        <div><dt>Ledger</dt><dd>${esc(result.ledger ?? "confirmed")}</dd></div>
        <div><dt>Transaction</dt><dd><a href="${esc(result.explorerUrl)}" target="_blank" rel="noopener">${esc(shortKey(result.txHash, 10, 8))} ↗</a></dd></div>
      </dl>
      <p class="receipt-foot">Verified against Horizon. Anyone can re-check this transaction independently.</p>
    </div>`;
}

function unpaidHtml(result) {
  return `
    <div class="unpaid">
      <b>Not paid yet</b>
      <p>No matching payment found in the ${esc(result.scanned)} most recent payment${result.scanned === 1 ? "" : "s"} on ${esc(result.network)}. If you just paid, wait a few seconds and check again.</p>
    </div>`;
}

function verifyErrorHtml(message) {
  return `<div class="unpaid error"><b>Could not verify</b><p>${esc(message)}</p></div>`;
}

async function renderPay(linkText) {
  let invoice;
  let link;
  try {
    invoice = parseLink(linkText);
    link = buildLink(invoice, { baseUrl: baseUrl() });
  } catch (error) {
    app.innerHTML = `
      ${brandHeader()}
      <main class="pay-page">
        <div class="card invalid-card">
          <p class="eyebrow">Invalid link</p>
          <h1>This payment link is not complete.</h1>
          <p>${esc(error.message)}</p>
          <a class="btn btn-primary" href="#/">Create a payment link →</a>
        </div>
      </main>
      ${footer()}`;
    return;
  }

  app.innerHTML = payViewHtml(invoice, link);
  document.title = `${invoice.amount} ${parseAsset(invoice.asset).code} · OrbitPay`;

  const $ = (id) => document.getElementById(id);
  $("copyAddress").addEventListener("click", async () => {
    toast((await copyText(invoice.to)) ? "Address copied" : "Copy failed");
  });
  $("copyPayLink").addEventListener("click", async () => {
    toast((await copyText(link)) ? "Payment link copied" : "Copy failed");
  });
  $("copyCli").addEventListener("click", async () => {
    toast((await copyText($("cliCmd").textContent)) ? "Command copied" : "Copy failed");
  });
  $("freighterPay").addEventListener("click", () => payWithFreighter(invoice));

  let checking = false;
  async function check() {
    if (checking) return;
    checking = true;
    const btn = $("verifyBtn");
    const box = $("verifyBox");
    btn.disabled = true;
    btn.textContent = "Checking…";
    box.innerHTML = `<p class="muted">Checking Horizon for a matching payment…</p>`;
    try {
      const result = await verifyPayment(invoice);
      box.innerHTML = result.paid ? paidHtml(result) : unpaidHtml(result);
    } catch (error) {
      box.innerHTML = verifyErrorHtml(error?.message || "Network error");
    } finally {
      checking = false;
      btn.disabled = false;
      btn.textContent = "Check payment on-chain";
    }
  }
  $("verifyBtn").addEventListener("click", check);
  check();
}

/* --------------------------------- router --------------------------------- */

function route() {
  document.title = "OrbitPay · Serverless payment links for Stellar";
  const hash = window.location.hash || "#/";
  const payIndex = hash.indexOf("#/pay?");
  if (hash.startsWith("#/pay")) {
    const queryIndex = hash.indexOf("?");
    const query = queryIndex === -1 ? "" : hash.slice(queryIndex + 1);
    renderPay(`#/pay?${query}`);
  } else if (payIndex !== -1) {
    renderPay(hash.slice(payIndex));
  } else if (hash.startsWith("#/pay/")) {
    renderPay(hash);
  } else {
    renderHome();
  }
}

window.addEventListener("hashchange", route);

// Allow scrolling to #proof / #builder on the home route.
document.addEventListener("click", (event) => {
  const anchor = event.target.closest?.('a[href="#proof"], a[href="#builder"]');
  if (!anchor) return;
  if (!window.location.hash || window.location.hash === "#/" || window.location.hash === "#proof" || window.location.hash === "#builder") {
    event.preventDefault();
    const target = document.getElementById(anchor.getAttribute("href").slice(1));
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
});

route();
