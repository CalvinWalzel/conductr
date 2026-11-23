// node stack.check.mjs: checks a branch's stack rows and which branch the panel shows.
import assert from "node:assert/strict";
import { stackRows, stackEntries, shownName } from "./stack.js";

const branches = [
  { name: "a", parent: "main", base: "m1" },
  { name: "b", parent: "a", base: "a0" },
  { name: "c", parent: "b", base: "b1" },
  { name: "side", parent: "main", base: "m1" },
];
const shas = { main: "m1", a: "a1", b: "b1", c: "c1", side: "s1" };

const stack = stackRows({ current: "b", branches, shas, trunk: "main" });
assert.equal(stack.title, "Graphite");
assert.deepEqual(stack.rows.map((row) => row.name), ["c", "b", "a", "main"]);
assert.deepEqual(stack.rows.map((row) => row.trunk), [false, false, false, true]);
// b was restacked on a0, and a is at a1 now.
assert.deepEqual(stack.rows.map((row) => row.restack), [false, true, false, false]);
assert.deepEqual(stack.rows.map((row) => row.parent), ["b", "a", "main", null]);

// A branch Graphite doesn't track, and the trunk itself.
assert.deepEqual(stackRows({ current: "loose", branches, shas, trunk: "main" }),
  { title: "Git", rows: [{ name: "loose", parent: "main", trunk: false, restack: false }, { name: "main", parent: null, trunk: true, restack: false }] });
assert.deepEqual(stackRows({ current: "main", branches, shas, trunk: "main" }).rows.map((row) => row.name), ["main"]);

// A parent loop ends.
const loop = [{ name: "x", parent: "y", base: "" }, { name: "y", parent: "x", base: "" }];
assert.deepEqual(stackRows({ current: "x", branches: loop, shas: {}, trunk: "main" }).rows.map((row) => row.name), ["y", "x"]);

const entries = stackEntries({ rows: stack.rows, prs: [{ number: 2, branch: "b" }, { number: 1, branch: "merged" }] });
assert.deepEqual(entries.map((entry) => [entry.name, entry.pr?.number ?? null, Boolean(entry.gone)]),
  [["c", null, false], ["b", 2, false], ["a", null, false], ["main", null, false], ["merged", 1, true]]);
// Before the rows are read, PRs alone make no list: each would look like a deleted branch.
assert.deepEqual(stackEntries(undefined), []);
assert.deepEqual(stackEntries({ prs: [{ number: 2, branch: "b" }] }), []);

assert.equal(shownName(entries, "b", undefined), "b");
assert.equal(shownName(entries, "b", { branch: "a", head: "b" }), "a");
// A checkout drops the pick, and so does a branch that left the stack.
assert.equal(shownName(entries, "c", { branch: "a", head: "b" }), "c");
assert.equal(shownName(entries, "b", { branch: "old", head: "b" }), "b");

console.log("stack.check.mjs: ok");
