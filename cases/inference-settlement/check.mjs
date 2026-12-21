// Recomputes every case from cases.json: node check.mjs
import fs from "node:fs";
import assert from "node:assert/strict";
import { canonical, open, runningHash, settle, sha256, step } from "./lib.mjs";

const { policy, keys, chunks, cases } = JSON.parse(fs.readFileSync(new URL("./cases.json", import.meta.url), "utf8"));
const by = Object.fromEntries(cases.map((c) => [c.name, c]));

// Written out by hand, so the table does not depend on the code that made the file.
const table = {
  completed: ["confirmed_full", 10000, 0, 0],
  provider_error: ["failed_by_issuer_statement", 0, 0, 10000],
  truncated: ["confirmed_partial", 4000, 0, 6000],
  pair_a_full: ["confirmed_full", 10000, 0, 0],
  pair_b_prefix: ["acknowledged_prefix", 4000, 6000, 0],
  pair_no_acknowledgement: ["not_established", 0, 10000, 0],
  pair_records_disagree: ["not_established", 0, 10000, 0],
};
assert.deepEqual(Object.keys(by), Object.keys(table));
for (const c of cases) {
  const got = settle({ policy, receipt: c.receipt, ack: c.ack }, keys);
  assert.deepEqual(got, c.expected, c.name);
  assert.deepEqual([got.delivery, got.pay, got.hold, got.refund], table[c.name], c.name);
  assert.equal(got.pay + got.hold + got.refund, policy.price);
  console.log(`${c.n}  ${c.name.padEnd(24)} ${got.delivery.padEnd(27)} pay ${String(got.pay).padStart(5)}  hold ${String(got.hold).padStart(5)}  refund ${String(got.refund).padStart(5)}`);
}

const pair = cases.filter((c) => c.name.startsWith("pair_"));
assert.equal(new Set(pair.map((c) => sha256(canonical(c.receipt)))).size, 1, "the paired issuer receipts must be identical");
assert.deepEqual(by.pair_a_full.receipt.payload.checkpoints, runningHash(chunks));

// Changing any signed field must stop the payment.
const edit = (c, f) => { const x = structuredClone(c); f(x); return settle({ policy, receipt: x.receipt, ack: x.ack }, keys); };
assert.equal(edit(by.pair_b_prefix, (x) => { x.ack.payload.tokens_received = 100; }).reason, "acknowledgement_signature_invalid");
assert.equal(edit(by.provider_error, (x) => { x.receipt.payload.status = "completed"; }).reason, "receipt_signature_invalid");
assert.equal(edit(by.completed, (x) => { x.ack = by.pair_a_full.ack; }).reason, "acknowledgement_for_another_call");
const other = { ...policy, price: 1 };
assert.equal(settle({ policy: other, receipt: by.completed.receipt, ack: by.completed.ack }, keys).reason, "receipt_names_another_policy");
console.log("all cases hold, paired receipts are identical, edited records are refused");

// One payment, several events. [release, refund] per event, written out by hand.
const moves = {
  prefix_then_full: [[4000, 0], [6000, 0], [0, 0]],
  full_then_prefix: [[10000, 0], [0, 0]],
  prefix_repeated_then_deadline: [[4000, 0], [0, 0], [0, 6000]],
  full_after_deadline: [[4000, 0], [0, 6000], [0, 0]],
  shorter_prefix_while_open: [[4000, 0], [0, 0], [6000, 0]],
  bad_signature_in_between: [[4000, 0], [0, 0], [6000, 0]],
};
const seq = JSON.parse(fs.readFileSync(new URL("./sequences.json", import.meta.url), "utf8"));
assert.deepEqual(seq.policy, policy);
assert.deepEqual(seq.sequences.map((s) => s.name), Object.keys(moves));
for (const s of seq.sequences) {
  assert.deepEqual(s.receipt, by.pair_a_full.receipt, "sequences use the paired receipt");
  let state = open(policy);
  s.events.forEach((e, i) => {
    const got = step(state, e, { policy, receipt: s.receipt }, keys);
    assert.deepEqual(got, e.expected, `${s.name} ${i}`);
    assert.deepEqual([got.release, got.refund], moves[s.name][i], `${s.name} ${i}`);
    state = got.state;
    assert.equal(state.paid + state.refunded + state.held, policy.price);
  });
  assert.equal(state.closed, true, s.name);
  console.log(`${s.name.padEnd(30)} paid ${String(state.paid).padStart(5)}  refunded ${String(state.refunded).padStart(5)}`);
}
console.log("all sequences hold, nothing is released twice");
