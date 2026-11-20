// What conductr-spaces publishes about a pull request, from gh's data: its CI jobs and its review
// threads. No herdr imports: `node prs.check.mjs` checks it.

const RANK = ["failed", "running", "pending", "passed", "skipped"];
const quiet = (status) => status === "passed" || status === "skipped";

// A rollup entry's status. A cancelled or stale run doesn't count as failed.
function statusOf(run) {
  if (run.__typename === "StatusContext") {
    return run.state === "SUCCESS" ? "passed" : run.state === "PENDING" ? "running" : run.state === "EXPECTED" ? "pending" : "failed";
  }
  if (run.status !== "COMPLETED") return run.status === "IN_PROGRESS" ? "running" : "pending";
  if (run.conclusion === "SUCCESS") return "passed";
  return ["SKIPPED", "NEUTRAL", "CANCELLED", "STALE"].includes(run.conclusion) ? "skipped" : "failed";
}

// `gh pr view --json statusCheckRollup` as jobs, most urgent first. Reruns repeat a name: the latest
// run counts. A job is a check name without its matrix suffix: "swarm-ruby / test (60, 14)" is shard
// "(60, 14)" of "swarm-ruby / test", and the job's status is its most urgent shard's. Only those shards
// are kept, and none of a passed or skipped job, which keeps what's published small.
// Graphite's mergeability check stays in progress until the PRs below in the stack merge, so a waiting one is left out.
export function jobs(rollup) {
  const latest = new Map();
  for (const run of rollup ?? []) {
    const name = run.name ?? run.context, id = `${run.workflowName ?? ""}/${name}`;
    if ((run.startedAt ?? "") >= (latest.get(id)?.startedAt ?? "")) latest.set(id, { ...run, name });
  }
  const byKey = new Map();
  for (const run of latest.values()) {
    if (run.name === "Graphite / mergeability_check" && run.status !== "COMPLETED") continue;
    const [, name, label] = /^(.*?)(?: (\([^()]*\)))?$/.exec(run.name);
    const key = `${run.workflowName ?? ""}/${name}`;
    if (!byKey.has(key)) byKey.set(key, { key, name, total: 0, counts: {}, runs: [] });
    const job = byKey.get(key), status = statusOf(run);
    job.total++;
    job.counts[status] = (job.counts[status] ?? 0) + 1;
    job.runs.push({ label: label ?? name, status, link: run.detailsUrl ?? run.targetUrl ?? null });
  }
  return [...byKey.values()].map(({ runs, ...job }) => {
    const status = RANK.find((rank) => job.counts[rank]);
    return { ...job, status, link: runs[0].link, shards: runs.length > 1 && !quiet(status) ? runs.filter((run) => run.status === status) : [] };
  }).sort((a, b) => RANK.indexOf(a.status) - RANK.indexOf(b.status) || a.name.localeCompare(b.name));
}

// Jobs failing and still to finish: the PR header's and the sidebar icons' numbers. Jobs, not shards,
// so they match conductr-checks' list.
export function checkCounts(jobList) {
  const count = (...statuses) => jobList.filter((job) => statuses.includes(job.status)).length;
  return { failing: count("failed"), pending: count("running", "pending") };
}

// [owner, name] of a PR's repo, from GitHub's URL (…/owner/name/pull/1) or Graphite's (…/github/pr/owner/name/1).
export const repoOf = (url) => /([^/]+)\/([^/]+)\/(?:pull\/)?\d+$/.exec(url ?? "")?.slice(1) ?? [];

// CodeRabbit's check is in progress while it reviews.
export const reviewing = (jobList) => jobList.some((job) => job.name === "CodeRabbit" && (job.status === "running" || job.status === "pending"));

const BOTS = { coderabbitai: "CodeRabbit" };

// A thread's first comment as a row. CodeRabbit's body opens with "**<picture>…</picture> Minor** · …"
// and then its title alone on a bold line; anyone else's title is their first line.
function row(thread) {
  const body = (thread.body ?? "").replace(/<!--[\s\S]*?-->/g, "").trim();
  const lines = body.split("\n").map((line) => line.trim()).filter(Boolean);
  const bold = lines.find((line) => /^\*\*.+\*\*$/.test(line) && !line.includes("<picture"));
  const file = thread.path?.split("/").pop();
  return {
    id: thread.id ?? null,
    login: thread.login ?? "ghost",
    name: BOTS[thread.login] ?? thread.login ?? "ghost",
    title: (bold ?? lines.find((line) => !line.includes("<picture")) ?? "").replace(/\*\*|`/g, "").slice(0, 200),
    severity: /<\/picture>\s*([A-Za-z]+)\*\*/.exec(body)?.[1] ?? null,
    where: file ? `${file}${thread.line ? `:${thread.line}` : ""}` : "",
    path: thread.path ?? null,
    line: thread.line ?? null,
    url: thread.url ?? null,
    outdated: Boolean(thread.isOutdated),
  };
}

// Open threads by the reviewer who started them, and the resolved ones together. While CodeRabbit
// reviews it is listed even with nothing open, so its fold can say so.
export function reviewers(threads, codeRabbitReviewing = false) {
  const byLogin = new Map(), resolved = [];
  if (codeRabbitReviewing) byLogin.set("coderabbitai", []);
  for (const thread of threads ?? []) {
    const entry = row(thread);
    if (thread.isResolved) { resolved.push(entry); continue; }
    if (!byLogin.has(entry.login)) byLogin.set(entry.login, []);
    byLogin.get(entry.login).push(entry);
  }
  const open = [...byLogin].map(([login, rows]) => ({ login, name: BOTS[login] ?? login, rows }));
  return { open, resolved, count: open.reduce((sum, reviewer) => sum + reviewer.rows.length, 0) };
}

// Jobs per status and the open thread count: a PR's badges in conductr-checks, and its panel tab's count.
export function summary(jobList, threadTree) {
  const counts = { failed: 0, running: 0, pending: 0, passed: 0, skipped: 0, open: threadTree.count };
  for (const job of jobList) counts[job.status]++;
  return counts;
}
