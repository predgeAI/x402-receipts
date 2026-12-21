import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../cases/inference-settlement/", import.meta.url));

test("inference settlement cases hold", () => {
  const out = execFileSync(process.execPath, ["check.mjs"], { cwd: dir, encoding: "utf8" });
  assert.match(out, /all cases hold/);
});

test("cases.json is what generate.mjs writes", () => {
  const before = fs.readFileSync(dir + "cases.json", "utf8");
  execFileSync(process.execPath, ["generate.mjs"], { cwd: dir });
  assert.equal(fs.readFileSync(dir + "cases.json", "utf8"), before);
});
