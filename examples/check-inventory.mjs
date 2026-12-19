#!/usr/bin/env node
// A trusted verifier for a repeatable warehouse task. Skip unrelated work.
// Run outside the model process. Only data comes from stdin.
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const { task, output } = JSON.parse(readFileSync(0, "utf8"));
const prefix = "Calculate closing inventory by SKU. Return only JSON. Movements: ";
function skip() {
  console.log(JSON.stringify({ passed: 0, failed: 0 }));
  process.exit(0);
}
if (!task.startsWith(prefix)) skip();
const rows = JSON.parse(task.slice(prefix.length));
if (!Array.isArray(rows) || !rows.length) skip();
const stock = new Map();
for (const row of rows) {
  if (!Array.isArray(row) || row.length !== 2) skip();
  const [sku, change] = row;
  if (typeof sku !== "string" || !/^[A-Z0-9-]+$/.test(sku) || !Number.isSafeInteger(change)) skip();
  const next = (stock.get(sku) ?? 0) + change;
  if (!Number.isSafeInteger(next)) skip();
  stock.set(sku, next);
}
let correct = false;
try {
  correct = isDeepStrictEqual(JSON.parse(output), Object.fromEntries(stock));
} catch { /* The task requires valid JSON. */ }
console.log(JSON.stringify({ passed: Number(correct), failed: Number(!correct) }));
