// Writes cases.json. The keys come from public labels, so anyone can regenerate the file. Test keys only.
import fs from "node:fs";
import { canonical, keyFromLabel, open, runningHash, settle, sha256, sign, step } from "./lib.mjs";

const issuer = keyFromLabel("inference-settlement-cases test issuer");
const payer = keyFromLabel("inference-settlement-cases test payer");
const keys = { issuer: issuer.pub, payer: payer.pub };

const policy = {
  version: 1,
  price: 10000, // micro-USDC for the whole call
  tokens: 100, // output tokens the price is for
  refund_on: ["provider_error", "timeout"],
  acknowledgement_deadline_s: 60,
  unacknowledged_at_deadline: "refund", // the issuer carries the risk of silence
};
const policy_sha256 = sha256(canonical(policy));
const chunks = Array.from({ length: 5 }, (_, i) => ({ tokens: 20, text: `chunk ${i + 1} of the test answer. ` }));
const full = runningHash(chunks);

const receipt = (id, status, n, extra = {}) => sign("receipt", {
  id, policy_sha256, model: "example-model", request_sha256: sha256(`request ${id}`), status,
  tokens_out: n * 20, first_token_ms: n ? 210 : null, last_token_ms: n ? 210 + n * 180 : null,
  checkpoints: full.slice(0, n), ...extra,
}, issuer.priv);
const ack = (id, n, extra = {}) => sign("ack", { receipt_id: id, policy_sha256, tokens_received: n * 20, head: n ? full[n - 1].head : sha256(""), ...extra }, payer.priv);

const oneChunk = runningHash([{ tokens: 100, text: chunks.map((c) => c.text).join("") }]);
const paired = receipt("call-pair", "completed", 5);

const list = [
  ["completed", "Not streamed. The issuer reports completed and the payer acknowledges the whole answer.",
    receipt("call-1", "completed", 5, { checkpoints: oneChunk, first_token_ms: null }), ack("call-1", 5, { head: oneChunk[0].head })],
  ["provider_error", "The issuer itself reports a failure. No acknowledgement is needed to refund.",
    receipt("call-2", "provider_error", 0), null],
  ["truncated", "The issuer reports it stopped at 40 tokens and the payer acknowledges the same 40.",
    receipt("call-3", "truncated", 2), ack("call-3", 2)],
  ["pair_a_full", "Same issuer receipt as cases 5, 6 and 7. The payer acknowledges all 100 tokens.", paired, ack("call-pair", 5)],
  ["pair_b_prefix", "Same issuer receipt. The payer acknowledges 40. That proves a prefix arrived, not that delivery stopped there.", paired, ack("call-pair", 2)],
  ["pair_no_acknowledgement", "Same issuer receipt and no acknowledgement at all. Nothing about delivery is established.", paired, null],
  ["pair_records_disagree", "Same issuer receipt. The payer's running hash at 40 tokens does not match the issuer's.", paired, ack("call-pair", 2, { head: sha256("something else") })],
];
const cases = list.map(([name, note, r, a], i) => ({ n: i + 1, name, note, receipt: r, ack: a, expected: settle({ policy, receipt: r, ack: a }, keys) }));
fs.writeFileSync(new URL("./cases.json", import.meta.url), JSON.stringify({ policy, keys, chunks, cases }, null, 2) + "\n");

// The same payment over time: [seconds after the receipt, acknowledgement or null].
const bad = ack("call-pair", 5); bad.signature = ack("call-pair", 2).signature;
const sequences = [
  ["prefix_then_full", "The payer acknowledges 40, then all 100, then sends the last one again.", [[10, ack("call-pair", 2)], [30, ack("call-pair", 5)], [40, ack("call-pair", 5)]]],
  ["full_then_prefix", "A later acknowledgement for fewer tokens takes nothing back.", [[10, ack("call-pair", 5)], [30, ack("call-pair", 2)]]],
  ["prefix_repeated_then_deadline", "The same 40 twice, then silence until the deadline.", [[10, ack("call-pair", 2)], [20, ack("call-pair", 2)], [60, null]]],
  ["full_after_deadline", "The full acknowledgement arrives exactly at the deadline, so it is late.", [[10, ack("call-pair", 2)], [60, ack("call-pair", 5)], [61, ack("call-pair", 5)]]],
  ["shorter_prefix_while_open", "A shorter prefix of the same stream arrives while the payment is still open. It moves nothing and keeps the payment open.", [[10, ack("call-pair", 2)], [20, ack("call-pair", 1)], [30, ack("call-pair", 5)]]],
  ["bad_signature_in_between", "A record with a wrong signature moves nothing and does not block the next good one.", [[10, ack("call-pair", 2)], [20, bad], [30, ack("call-pair", 5)]]],
].map(([name, note, events]) => {
  let state = open(policy);
  return { name, note, receipt: paired, events: events.map(([at, a]) => { const r = step(state, { at, ack: a }, { policy, receipt: paired }, keys); state = r.state; return { at, ack: a, expected: r }; }) };
});
fs.writeFileSync(new URL("./sequences.json", import.meta.url), JSON.stringify({ policy, keys, sequences }, null, 2) + "\n");
