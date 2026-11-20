// node prs.check.mjs: checks what conductr-spaces makes of gh's check rollup and review threads.
import assert from "node:assert/strict";
import { jobs, checkCounts, reviewers, reviewing, summary, repoOf } from "./prs.js";

const run = (name, status, conclusion = "", startedAt = "2026-01-02", workflowName = "PR CI") =>
  ({ __typename: "CheckRun", name, status, conclusion, startedAt, workflowName, detailsUrl: `https://x/${name}` });
const rollup = [
  run("swarm-ruby / test (60, 1)", "COMPLETED", "SUCCESS"),
  run("swarm-ruby / test (60, 14)", "COMPLETED", "SUCCESS", "2026-01-01"),
  run("swarm-ruby / test (60, 14)", "COMPLETED", "FAILURE"),
  run("swarm-ruby / test (60, 37)", "IN_PROGRESS"),
  run("biome", "COMPLETED", "SUCCESS"),
  run("swarm-cucumber", "QUEUED"),
  run("orchid-v2", "COMPLETED", "SKIPPED"),
  run("lint", "COMPLETED", "CANCELLED"),
  run("shards (2, 1)", "COMPLETED", "SUCCESS"),
  run("shards (2, 2)", "COMPLETED", "SUCCESS"),
  run("CodeRabbit", "IN_PROGRESS", "", "2026-01-02", ""),
  run("Graphite / mergeability_check", "IN_PROGRESS", "", "2026-01-02", ""),
  { __typename: "StatusContext", context: "proxima-approvals", state: "SUCCESS", startedAt: "2026-01-02", targetUrl: "https://x/status" },
  { __typename: "StatusContext", context: "deploy", state: "ERROR", startedAt: "2026-01-02", targetUrl: null },
];
const list = jobs(rollup);
assert.deepEqual(list.map((job) => [job.name, job.status]), [
  ["deploy", "failed"], ["swarm-ruby / test", "failed"], ["CodeRabbit", "running"], ["swarm-cucumber", "pending"],
  ["biome", "passed"], ["proxima-approvals", "passed"], ["shards", "passed"], ["lint", "skipped"], ["orchid-v2", "skipped"],
]);
const test = list[1];
assert.deepEqual([test.total, test.counts], [3, { passed: 1, failed: 1, running: 1 }]);
assert.deepEqual(test.shards, [{ label: "(60, 14)", status: "failed", link: "https://x/swarm-ruby / test (60, 14)" }]);
assert.deepEqual([list[6].total, list[6].shards, list[6].link], [2, [], "https://x/shards (2, 1)"]);
assert.deepEqual([list[4].shards, list[5].link, list[0].link], [[], "https://x/status", null]);
assert.equal(jobs([run("Graphite / mergeability_check", "COMPLETED", "SUCCESS")]).length, 1);
assert.deepEqual(jobs(undefined), []);
assert.deepEqual(checkCounts(list), { failing: 2, pending: 2 });
assert.equal(reviewing(list), true);
assert.equal(reviewing(jobs([run("CodeRabbit", "COMPLETED", "SUCCESS")])), false);

const rabbit = "<!-- coderabbit-ai-generated:v1 -->\n\n**<picture><img src=\"https://x/amber-16.svg\" alt=\"\"></picture> Minor** · **Functional Correctness**\n\n**Reject non-string Key IDs before calling `ConnectKey`.**\n\nFor an authorized update…";
const threads = [
  { id: "T_1", isResolved: false, isOutdated: false, path: "app/controllers/keys_controller.rb", line: 13, login: "coderabbitai", url: "https://x/1", body: rabbit },
  { isResolved: false, isOutdated: true, path: "db/migrate/1_add.rb", line: null, login: "JacobNWolf", url: "https://x/2", body: "Instead of this, which adds a column\n\nmore" },
  { isResolved: true, isOutdated: false, path: "a.rb", line: 2, login: "coderabbitai", url: "https://x/3", body: rabbit },
  { isResolved: false, isOutdated: false, path: null, line: null, login: null, url: null, body: null },
];
const tree = reviewers(threads);
assert.deepEqual(tree.open.map((reviewer) => [reviewer.name, reviewer.rows.length]), [["CodeRabbit", 1], ["JacobNWolf", 1], ["ghost", 1]]);
assert.deepEqual(tree.open[0].rows[0], { id: "T_1", login: "coderabbitai", name: "CodeRabbit", title: "Reject non-string Key IDs before calling ConnectKey.", severity: "Minor",
  where: "keys_controller.rb:13", path: "app/controllers/keys_controller.rb", line: 13, url: "https://x/1", outdated: false });
assert.deepEqual(tree.open[1].rows[0], { id: null, login: "JacobNWolf", name: "JacobNWolf", title: "Instead of this, which adds a column", severity: null, where: "1_add.rb", path: "db/migrate/1_add.rb", line: null, url: "https://x/2", outdated: true });
assert.equal(tree.resolved.length, 1);
assert.equal(tree.count, 3);
assert.deepEqual(reviewers([], true).open, [{ login: "coderabbitai", name: "CodeRabbit", rows: [] }]);
assert.deepEqual(reviewers([threads[2]], true), { open: [{ login: "coderabbitai", name: "CodeRabbit", rows: [] }], resolved: tree.resolved, count: 0 });

assert.deepEqual(summary(list, tree), { failed: 2, running: 1, pending: 1, passed: 3, skipped: 2, open: 3 });
assert.deepEqual(repoOf("https://github.com/beehiiv/swarm/pull/35006"), ["beehiiv", "swarm"]);
assert.deepEqual(repoOf("https://app.graphite.com/github/pr/beehiiv/swarm/35006"), ["beehiiv", "swarm"]);
assert.deepEqual(repoOf(undefined), []);
console.log("prs ok");
