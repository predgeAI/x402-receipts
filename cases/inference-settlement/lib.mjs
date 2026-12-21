// Shared by generate.mjs and check.mjs. No dependencies, Node 20+.
import crypto from "node:crypto";

export const sha256 = (x) => crypto.createHash("sha256").update(x).digest("hex");
export function canonical(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
}

const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI = Buffer.from("302a300506032b6570032100", "hex");
const DOMAIN = { receipt: "inference-receipt-case/1\n", ack: "inference-delivery-ack-case/1\n" };
const message = (kind, payload) => Buffer.from(DOMAIN[kind] + sha256(canonical(payload)));

export function keyFromLabel(label) {
  const seed = crypto.createHash("sha256").update(label).digest();
  const priv = crypto.createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: "der", type: "pkcs8" });
  const pub = crypto.createPublicKey(priv).export({ format: "der", type: "spki" }).subarray(12).toString("hex");
  return { priv, pub };
}
export const sign = (kind, payload, priv) => ({ payload, signature: crypto.sign(null, message(kind, payload), priv).toString("hex") });
export function verify(kind, record, pub) {
  const key = crypto.createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(pub, "hex")]), format: "der", type: "spki" });
  return crypto.verify(null, message(kind, record.payload), key, Buffer.from(record.signature, "hex"));
}

// Running hash of a stream: head_0 = sha256(""), head_n = sha256(head_(n-1) + sha256(chunk_n)), hex strings.
export function runningHash(chunks) {
  let head = sha256(""), tokens = 0;
  return chunks.map((c) => { head = sha256(head + sha256(c.text)); tokens += c.tokens; return { tokens, head }; });
}

/**
 * Settlement from two signed records and one policy that was fixed before the call.
 * Returns what is established about delivery and, separately, what the policy does with the money.
 */
export function settle({ policy, receipt, ack }, keys) {
  const out = (delivery, reason, pay, hold = 0) => ({ delivery, reason, pay, hold, refund: policy.price - pay - hold, if_still_unacknowledged_at_deadline: hold ? { pay, refund: policy.price - pay } : null });
  const nothing = (reason) => out("not_established", reason, 0, policy.price);

  if (!verify("receipt", receipt, keys.issuer)) return nothing("receipt_signature_invalid");
  const r = receipt.payload;
  if (r.policy_sha256 !== sha256(canonical(policy))) return nothing("receipt_names_another_policy");
  if (policy.refund_on.includes(r.status)) return out("failed_by_issuer_statement", r.status, 0);

  if (!ack) return nothing("no_acknowledgement");
  if (!verify("ack", ack, keys.payer)) return nothing("acknowledgement_signature_invalid");
  const a = ack.payload;
  if (a.receipt_id !== r.id || a.policy_sha256 !== r.policy_sha256) return nothing("acknowledgement_for_another_call");
  const point = r.checkpoints.find((c) => c.tokens === a.tokens_received);
  if (!point || point.head !== a.head) return nothing("records_disagree");

  const earned = Math.floor((policy.price * a.tokens_received) / policy.tokens);
  if (a.tokens_received < r.tokens_out) return out("acknowledged_prefix", "delivery_beyond_prefix_unknown", earned, policy.price - earned);
  if (r.status === "truncated") return out("confirmed_partial", "both_records_agree", earned);
  return out("confirmed_full", "both_records_agree", policy.price);
}

/**
 * One payment over time. Several acknowledgements may arrive for the same receipt, and each one is
 * settled by settle() above. This function only decides what is still left to move.
 * Times are seconds after the receipt was issued. An event at or after the deadline is late.
 */
export function open(policy) {
  return { paid: 0, refunded: 0, held: policy.price, closed: false };
}
export function step(state, event, context, keys) {
  const { policy, receipt } = context;
  const nothing = (reason) => ({ reason, release: 0, refund: 0, state });
  const move = (reason, release, refund) => {
    const next = { paid: state.paid + release, refunded: state.refunded + refund, held: state.held - release - refund };
    return { reason, release, refund, state: { ...next, closed: next.held === 0 } };
  };
  if (state.closed) return nothing("already_closed");
  if (event.at >= policy.acknowledgement_deadline_s) return move("deadline_passed", 0, state.held);

  const s = settle({ policy, receipt, ack: event.ack }, keys);
  if (s.pay < state.paid || (s.pay === state.paid && s.refund === 0)) return nothing(s.pay ? "nothing_new" : s.reason);
  return move(s.reason, s.pay - state.paid, s.refund);
}
