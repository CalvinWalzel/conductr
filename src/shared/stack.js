// A branch's stack from Graphite's metadata. No herdr imports: `node stack.check.mjs` checks it.

// The checked-out branch's stack, top first: the branches above it, itself, then its parents down to
// trunk. A branch Graphite doesn't track, and the trunk itself, is listed over the trunk alone ("Git").
// `branches`: Graphite's tracked branches that exist here, [{ name, parent, base }] (base: the parent's
// commit it was last restacked on). `shas`: local branch -> commit.
// Each row: { name, parent, trunk, restack }.
export function stackRows({ current, branches, shas, trunk }) {
  const byName = Object.fromEntries(branches.map((branch) => [branch.name, branch]));
  const row = (name) => {
    const branch = byName[name] ?? { name };
    return { name, parent: branch.parent ?? null, trunk: !branch.parent, restack: Boolean(branch.parent && shas[branch.parent] && branch.base !== shas[branch.parent]) };
  };
  if (byName[current]?.parent) {
    // `seen` ends both walks in metadata whose parents form a loop.
    const rows = [], seen = new Set([current]);
    const above = (name) => { for (const child of branches.filter((branch) => branch.parent === name && !seen.has(branch.name))) { seen.add(child.name); above(child.name); rows.push(row(child.name)); } };
    above(current);
    let name = current;
    do { rows.push(row(name)); seen.add(name); name = byName[name]?.parent; } while (name && !seen.has(name));
    return { title: "Graphite", rows };
  }
  const top = { name: trunk, parent: null, trunk: true, restack: false };
  return { title: "Git", rows: current === trunk ? [top] : [{ name: current, parent: trunk, trunk: false, restack: false }, top] };
}

// The rows the stack list draws: each with its pull request, then the PRs whose branch is gone
// (`gt sync` deletes a merged or closed branch; conductr-spaces keeps its PR).
export function stackEntries(stack) {
  if (!stack?.rows) return [];
  const prs = stack.prs ?? [];
  const rows = stack.rows.map((row) => ({ ...row, pr: prs.find((pr) => pr.branch === row.name) ?? null }));
  for (const pr of prs) if (!rows.some((row) => row.name === pr.branch)) rows.push({ name: pr.branch, parent: null, trunk: false, restack: false, gone: true, pr });
  return rows;
}

// The branch the panel's tabs show: the one picked in the stack list, else the checked-out one (`head`).
// `picked`: { branch, head }, the pick and the branch checked out then, so a checkout drops the pick.
export function shownName(entries, head, picked) {
  return picked?.head === head && entries.some((entry) => entry.name === picked.branch) ? picked.branch : head;
}
