# Settlement cases for inference receipts

Seven small cases and six sequences for one question: a paid inference call was cut short, so who gets the money? They come out of the [ERC-8510 discussion](https://ethereum-magicians.org/t/erc-8510-inference-receipts/30464).

```bash
node check.mjs      # Node 20+, no install
```

Every case has two signed records and one policy that was fixed before the call:

- the **receipt**, signed by the issuer: status, output tokens, and a running hash of the stream at each chunk;
- the **acknowledgement**, signed by the payer: how many tokens arrived and the running hash at that point. It can be missing.

| # | Case | What is established about delivery | Pay | Hold | Refund |
|---|---|---|---|---|---|
| 1 | Completed, whole answer acknowledged | confirmed_full | 10000 | 0 | 0 |
| 2 | Issuer reports provider_error | failed_by_issuer_statement | 0 | 0 | 10000 |
| 3 | Issuer reports truncated at 40, payer acknowledges 40 | confirmed_partial | 4000 | 0 | 6000 |
| 4 | Pair A: completed at 100, payer acknowledges 100 | confirmed_full | 10000 | 0 | 0 |
| 5 | Pair B: the same receipt, payer acknowledges 40 | acknowledged_prefix | 4000 | 6000 | 0 |
| 6 | The same receipt, no acknowledgement | not_established | 0 | 10000 | 0 |
| 7 | The same receipt, the payer's hash at 40 does not match | not_established | 0 | 10000 | 0 |

Amounts are micro-USDC out of a price of 10000 for 100 tokens. The issuer receipt in cases 4 to 7 is byte for byte the same, so the receipt alone can't tell them apart.

## Three states that are easy to mix up

- **confirmed_partial** (case 3): both sides signed that it stopped at 40.
- **acknowledged_prefix** (case 5): the payer signed for 40. That proves at least 40 arrived. It doesn't prove that delivery stopped there, so the rest is held, not refunded at once.
- **not_established** (cases 6 and 7): nobody has shown anything about delivery.

Whatever is still held at the acknowledgement deadline goes back to the payer. That is a choice made in this example policy: the issuer carries the risk of silence. Another policy could split it or pay the issuer. It has to be written down and hashed before the call.

## The same payment, several acknowledgements

`sequences.json` replays events for one payment. Each acknowledgement is settled as above, and only the difference moves. Suggested by Pavlo Tvardovskyi in the ERC-8510 thread.

| Sequence | Released at each step | Refunded | Final paid |
|---|---|---|---|
| Acknowledges 40, then 100, then 100 again | 4000, 6000, 0 | 0 | 10000 |
| Acknowledges 100, then 40 | 10000, 0 | 0 | 10000 |
| Acknowledges 40 twice, then silence | 4000, 0 | 6000 at the deadline | 4000 |
| Acknowledges 40, then 100 at second 60 | 4000, 0 | 6000 at the deadline | 4000 |
| Acknowledges 40, then 20, then 100 | 4000, 0, 6000 | 0 | 10000 |
| Acknowledges 40, sends a wrong signature, then 100 | 4000, 0, 6000 | 0 | 10000 |

An acknowledgement at second 60 or later is late. The time that counts is when the party that moves the money receives the acknowledgement, by its own clock. The policy should name that party before the call. A later one for fewer tokens takes nothing back. The state (`paid`, `refunded`, `held`) has to be kept per payment by whoever moves the money.

## What this doesn't settle

- A payer who received 100 tokens and signs for 40. Under this policy they get the rest back, and nothing in the two records exposes it.
- Token counts. They are what each side signed. The hashes cover the text, not the count.
- Single use. The same receipt could be presented twice, so the consumer has to key on the payment.

## Not the ERC-8510 wire format

These are plain JSON records signed with ed25519 over sorted-key JSON. ERC-8510 receipts are signed as ERC-191 messages over a keccak256 hash, and `status`, `checkpoints` and `policy_sha256` are not claimed to be fields of that draft. The cases are about the settlement rule, and it carries over to any encoding with those facts in the signed part.

The keys come from public labels in `generate.mjs`. They are test keys, never use them for anything real.
