// node comment.check.mjs: a CodeRabbit body loses its HTML and folds its <details>, a hunk's tail keeps its line numbers.
import assert from "node:assert/strict";
import { parts, hunkTail, ago, timeline } from "./comment.js";
import { diffRows } from "../shared/diff.js";

const icon = '<picture><source media="(prefers-color-scheme: dark)" srcset="https://x/bot-dark.svg"><img src="https://x/bot.svg" width="16" alt=""></picture>';
const rabbit = [
  "<!-- coderabbit-ai-generated:v1 -->", "",
  `**${icon} Major** · **Data Integrity**`, "",
  "**Re-check the link.**", "",
  "`Sync#call` returns at `sent?`, and `Array<String>` stays.", "",
  "```ruby", "list = Array<String>.new", "", "", "puts list", "```", "",
  "<!-- ai-agent-prompt:start -->", "",
  "<details>", `<summary>${icon} Prompt for AI Agents</summary>`, "<dl>", "<dd>", "",
  "```", "Fix <this> at line 307.", "```", "",
  "<details><summary>Inner</summary>nested text</details>", "",
  "</dd>", "</dl>", "</details>", "",
  "<!-- ai-agent-prompt:end -->", "",
  "---", "",
  "<details>", "<summary>Learnings added</summary>", "<br>", "", "> Note: one", "", "</details>", "",
  "<sub><i>You are interacting with an AI system.</i></sub>", "",
  "<!-- This is an auto-generated reply by CodeRabbit -->",
].join("\n");

const { markdown, folds } = parts(rabbit);
assert.equal(markdown, [
  "**Major** · **Data Integrity**", "",
  "**Re-check the link.**", "",
  "`Sync#call` returns at `sent?`, and `Array<String>` stays.", "",
  "```ruby", "list = Array<String>.new", "", "", "puts list", "```", "",
  "---", "",
  "You are interacting with an AI system.",
].join("\n"));
assert.deepEqual(folds, [
  { summary: "Prompt for AI Agents", markdown: "```\nFix <this> at line 307.\n```\n\n**Inner**\n\nnested text" },
  { summary: "Learnings added", markdown: "> Note: one" },
]);

// A plain comment comes back as it is; a rule left at an end, or a block that never closes, does no harm.
assert.deepEqual(parts("What happens to videos scheduled later?\r\n\r\nSecond line."), { markdown: "What happens to videos scheduled later?\n\nSecond line.", folds: [] });
assert.deepEqual(parts("<details><summary>Only</summary>inside</details>\n\n---\n\nAfter"), { markdown: "After", folds: [{ summary: "Only", markdown: "inside" }] });
assert.deepEqual(parts("Before <details>open"), { markdown: "Before open", folds: [] });
assert.deepEqual(parts(null), { markdown: "", folds: [] });

// The last 3 lines of a hunk that starts at old 304 and new 304: 5 lines are cut, one of them removed and one added.
const hunk = ["@@ -304,7 +304,7 @@ def really_destroy!", " a", " b", "-old", "+new", " c", " d", "-gone", "+here"].join("\n");
const tail = hunkTail(hunk, 3);
assert.deepEqual(tail, ["@@ -308 +308 @@", " d", "-gone", "+here"]);
assert.deepEqual(diffRows(tail).slice(1).map((row) => [row.kind, row.number]), [[" ", 308], ["-", 309], ["+", 309]]);
assert.equal(hunkTail(hunk, 50).length, 9);
assert.deepEqual(hunkTail("@@ -0,0 +1,2 @@\n+one\n+two", 1), ["@@ -0 +2 @@", "+two"]);
assert.deepEqual(hunkTail(null), []);

const now = Date.parse("2026-11-20T12:00:00Z");
assert.deepEqual(["2026-11-20T11:59:40Z", "2026-11-20T11:15:00Z", "2026-11-20T09:00:00Z", "2026-11-18T11:00:00Z", "2026-09-01T00:00:00Z", "2024-01-01T00:00:00Z", "nonsense"].map((iso) => ago(iso, now)),
  ["now", "45 min ago", "3 h ago", "2 d ago", "2 mo ago", "2 y ago", ""]);

const page = timeline({ isResolved: true, isOutdated: false, path: "a.rb", line: 307, resolvedBy: { login: "coderabbitai[bot]" },
  comments: { nodes: [{ author: { login: "coderabbitai" }, createdAt: "2026-11-18T14:16:13Z", body: rabbit, diffHunk: hunk }, { author: null, createdAt: "2026-11-19T07:10:37Z", body: "Valid." }] } });
assert.deepEqual([page.resolved, page.resolvedBy, page.line, page.hunk.length, page.comments.map((comment) => [comment.login, comment.folds.length])],
  [true, "coderabbitai", 307, 9, [["coderabbitai", 2], ["ghost", 0]]]);
assert.deepEqual(timeline({}), { resolved: false, outdated: false, path: null, line: null, resolvedBy: null, hunk: [], comments: [] });
console.log("comment ok");
