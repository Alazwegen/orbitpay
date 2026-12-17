// OrbitPay core: invoices, payment links and network constants.
// Zero dependencies so the same code runs in Node and in the browser.

export const DEFAULT_BASE_URL = "https://alazwegen.github.io/orbitpay";

export const NETWORKS = Object.freeze({
  testnet: Object.freeze({
    id: "testnet",
    label: "Stellar Testnet",
    passphrase: "Test SDF Network ; September 2015",
    horizon: "https://horizon-testnet.stellar.org",
    explorer: "https://stellar.expert/explorer/testnet",
    friendbot: "https://friendbot.stellar.org"
  }),
  public: Object.freeze({
    id: "public",
    label: "Stellar Public Network",
    passphrase: "Public Global Stellar Network ; September 2015",
    horizon: "https://horizon.stellar.org",
    explorer: "https://stellar.expert/explorer/public",
    friendbot: null
  })
});

export const MAX_STROOPS = 9223372036854775807n;
const MEMO_MAX_BYTES = 28;
const LABEL_MAX_CHARS = 80;

export class OrbitPayError extends Error {
  constructor(message, code = "orbitpay_error") {
    super(message);
    this.name = "OrbitPayError";
    this.code = code;
  }
}

/* ----------------------------- base32 / StrKey ----------------------------- */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(input) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of input) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return out;
}

function crc16Xmodem(bytes, length) {
  let crc = 0x0000;
  for (let i = 0; i < length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

/** Validate an ed25519 public key ("G...") including its checksum. */
export function isValidPublicKey(value) {
  if (typeof value !== "string" || value.length !== 56 || !value.startsWith("G")) return false;
  const decoded = base32Decode(value);
  if (!decoded || decoded.length !== 35) return false;
  if (decoded[0] !== 6 << 3) return false;
  const expected = crc16Xmodem(decoded, 33);
  const actual = decoded[33] | (decoded[34] << 8);
  return expected === actual;
}

/* -------------------------------- amounts -------------------------------- */

/** Return the amount as an integer number of stroops (1 XLM = 10,000,000 stroops). */
export function toStroops(value) {
  const text = normalizeAmount(value);
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 10000000n + BigInt(fraction.padEnd(7, "0"));
}

/** Validate and canonicalise a decimal amount with up to 7 fractional digits. */
export function normalizeAmount(value) {
  if (typeof value !== "string") {
    throw new OrbitPayError("Amount must be a decimal string, for example 12.5", "invalid_amount");
  }
  const text = value.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(text)) {
    throw new OrbitPayError(
      `Invalid amount "${value}": use digits with up to 7 decimal places`,
      "invalid_amount"
    );
  }
  const [rawWhole, rawFraction = ""] = text.split(".");
  const whole = rawWhole.replace(/^0+(?=\d)/, "");
  const fraction = rawFraction.replace(/0+$/, "");
  const canonical = fraction ? `${whole}.${fraction}` : whole;
  const stroops = BigInt(whole) * 10000000n + BigInt(fraction.padEnd(7, "0"));
  if (stroops <= 0n) {
    throw new OrbitPayError("Amount must be greater than zero", "invalid_amount");
  }
  if (stroops > MAX_STROOPS) {
    throw new OrbitPayError("Amount is too large for Stellar", "invalid_amount");
  }
  return canonical;
}

/* --------------------------------- assets --------------------------------- */

/** Parse "XLM" or "CODE:ISSUER" into a canonical asset descriptor. */
export function parseAsset(value = "XLM") {
  if (typeof value !== "string") {
    throw new OrbitPayError("Asset must be XLM or CODE:ISSUER", "invalid_asset");
  }
  const text = value.trim();
  if (text === "" || text.toUpperCase() === "XLM" || text.toLowerCase() === "native") {
    return { type: "native", code: "XLM", issuer: null, id: "XLM" };
  }
  const parts = text.split(":");
  if (parts.length !== 2) {
    throw new OrbitPayError(
      `Invalid asset "${value}": use XLM or CODE:ISSUER (for example USDC:G...)`,
      "invalid_asset"
    );
  }
  const [code, issuer] = parts;
  if (!/^[A-Za-z0-9]{1,12}$/.test(code)) {
    throw new OrbitPayError(`Invalid asset code "${code}": 1 to 12 letters or digits`, "invalid_asset");
  }
  if (!isValidPublicKey(issuer)) {
    throw new OrbitPayError(`Invalid asset issuer "${issuer}": not a valid Stellar public key`, "invalid_asset");
  }
  return { type: "issued", code, issuer, id: `${code}:${issuer}` };
}

/* ---------------------------------- memo ---------------------------------- */

const encoder = new TextEncoder();

export function utf8Length(text) {
  return encoder.encode(text).length;
}

export function validateMemo(value) {
  if (typeof value !== "string") {
    throw new OrbitPayError("Memo is required", "invalid_memo");
  }
  const memo = value.trim();
  if (!memo) throw new OrbitPayError("Memo is required", "invalid_memo");
  if (/[\u0000-\u001f\u007f]/.test(memo)) {
    throw new OrbitPayError("Memo cannot contain control characters or line breaks", "invalid_memo");
  }
  if (utf8Length(memo) > MEMO_MAX_BYTES) {
    throw new OrbitPayError(
      `Memo is too long: Stellar text memos allow ${MEMO_MAX_BYTES} bytes (UTF-8)`,
      "invalid_memo"
    );
  }
  return memo;
}

function validateLabel(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new OrbitPayError("Label must be text", "invalid_label");
  const label = value.trim();
  if (!label) return undefined;
  if (label.length > LABEL_MAX_CHARS) {
    throw new OrbitPayError(`Label is too long: ${LABEL_MAX_CHARS} characters maximum`, "invalid_label");
  }
  if (/[\u0000-\u001f\u007f]/.test(label)) {
    throw new OrbitPayError("Label cannot contain control characters or line breaks", "invalid_label");
  }
  return label;
}

/* --------------------------------- invoice -------------------------------- */

/** Validate an invoice object and return its canonical form. */
export function validateInvoice(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new OrbitPayError("Invoice must be an object", "invalid_invoice");
  }
  const { to, amount, memo } = input;
  if (!isValidPublicKey(to)) {
    throw new OrbitPayError("Destination must be a valid Stellar public key (G...)", "invalid_destination");
  }
  const network = input.network ?? "testnet";
  if (!Object.prototype.hasOwnProperty.call(NETWORKS, network)) {
    throw new OrbitPayError(`Unknown network "${network}": use testnet or public`, "invalid_network");
  }
  const invoice = {
    v: 1,
    to,
    amount: normalizeAmount(amount),
    asset: parseAsset(input.asset ?? "XLM").id,
    memo: validateMemo(memo),
    network
  };
  const label = validateLabel(input.label);
  if (label !== undefined) invoice.label = label;
  return invoice;
}

/* ---------------------------------- links --------------------------------- */

/** Build a shareable payment link from an invoice. */
export function buildLink(input, options = {}) {
  const invoice = validateInvoice(input);
  const base = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) {
    throw new OrbitPayError("Base URL must start with http:// or https://", "invalid_base_url");
  }
  const params = new URLSearchParams();
  params.set("v", "1");
  params.set("to", invoice.to);
  params.set("amount", invoice.amount);
  params.set("asset", invoice.asset);
  params.set("memo", invoice.memo);
  params.set("network", invoice.network);
  if (invoice.label !== undefined) params.set("label", invoice.label);
  return `${base}/#/pay?${params.toString()}`;
}

function paramsFromLink(input) {
  if (typeof input !== "string" || !input.trim()) {
    throw new OrbitPayError("Payment link is empty", "invalid_link");
  }
  const text = input.trim();
  const hashIndex = text.indexOf("#/pay");
  if (hashIndex !== -1) {
    const hash = text.slice(hashIndex + 1);
    const q = hash.indexOf("?");
    return q === -1 ? new URLSearchParams() : new URLSearchParams(hash.slice(q + 1));
  }
  if (text.startsWith("#/pay")) {
    return new URLSearchParams(text.slice(text.indexOf("?") + 1));
  }
  try {
    const url = new URL(text);
    if (url.searchParams.has("to")) return url.searchParams;
    const q = url.hash.indexOf("?");
    if (q !== -1) return new URLSearchParams(url.hash.slice(q + 1));
  } catch {
    // Fall through to bare query parsing.
  }
  if (text.includes("to=")) {
    const q = text.indexOf("?");
    return new URLSearchParams(q === -1 ? text : text.slice(q + 1));
  }
  throw new OrbitPayError("Not a valid OrbitPay payment link", "invalid_link");
}

/** Parse a payment link (from buildLink or a hand-edited query) back into an invoice. */
export function parseLink(input) {
  const params = paramsFromLink(input);
  const version = params.get("v");
  if (version !== null && version !== "1") {
    throw new OrbitPayError(`Unsupported payment link version "${version}"`, "unsupported_version");
  }
  const required = ["to", "amount", "asset", "memo", "network"];
  for (const key of required) {
    if (!params.has(key)) {
      throw new OrbitPayError(`Payment link is missing "${key}"`, "invalid_link");
    }
  }
  return validateInvoice({
    to: params.get("to"),
    amount: params.get("amount"),
    asset: params.get("asset"),
    memo: params.get("memo"),
    network: params.get("network"),
    label: params.has("label") ? params.get("label") : undefined
  });
}

export function explorerTxUrl(network, hash) {
  const cfg = NETWORKS[network] ?? NETWORKS.testnet;
  return `${cfg.explorer}/tx/${hash}`;
}

export function explorerAccountUrl(network, publicKey) {
  const cfg = NETWORKS[network] ?? NETWORKS.testnet;
  return `${cfg.explorer}/account/${publicKey}`;
}
