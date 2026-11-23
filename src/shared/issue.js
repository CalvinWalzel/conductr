// The Linear issue a branch belongs to, and the names made from it. Nothing here asks anyone:
// conductr-spaces passes in what it read from git, GitHub and Linear.

const patterns = {};
const pattern = (teams) => patterns[teams.join("|")] ??= new RegExp(`(^|[^a-z0-9])(${teams.filter((team) => /^[a-z0-9]+$/i.test(team)).join("|")})-(\\d+)(?![a-z0-9])`, "i");

// An issue key anywhere in `text` (a branch name, a PR title), in Linear's spelling ("COM-1069").
// Only the workspace's team keys count, so "vite-8" and "sha-256" are no issues.
export function keyIn(text, teams) {
  if (!text || !teams?.length) return null;
  const found = pattern(teams).exec(text);
  return found ? `${found[2].toUpperCase()}-${found[3]}` : null;
}

// A key someone gave by hand, as a key or as the issue's Linear URL: any team counts.
export function keyOf(text) {
  const found = /\/issue\/([a-z][a-z0-9]*)-(\d+)/i.exec(text ?? "") ?? /(?:^|[^a-z0-9])([a-z][a-z0-9]*)-(\d+)(?![a-z0-9])/i.exec(text ?? "");
  return found ? `${found[1].toUpperCase()}-${found[2]}` : null;
}

// A branch's issue, from the surest source down: a link set by hand (git config branch.<name>.issue),
// the branch's own name, its PR's title, then what was stored when its space was made.
// `stored` comes last: it is the space's first issue, which a later branch of a stack has left behind.
export function issueKey({ override, branch, title, stored }, teams) {
  return keyOf(override) ?? keyIn(branch, teams) ?? keyIn(title, teams) ?? keyOf(stored);
}

// A PR title without what the key already says: "feat: [POD-903] Stage the video" is "Stage the video".
export const plainTitle = (title) => (title ?? "").replace(/^\w+(\([^)]*\))?!?:\s*/, "").replace(/^\[[^\]]+\]\s*/, "").trim();

// A branch's own words: "calvin/com-1069-faster-feed" is "faster-feed" under the prefix "calvin/".
export function branchWords(branch, prefix, key) {
  const words = prefix && branch.startsWith(prefix) ? branch.slice(prefix.length) : branch;
  return key ? words.replace(new RegExp(key, "i"), "").replace(/-{2,}/g, "-").replace(/^-|-$/g, "") : words;
}

// A worktree row's name: the issue's key, then the best title known (Linear's, the PR's, the branch's words).
export function rowLabel({ key, issueTitle, prTitle, branch, prefix }) {
  const title = issueTitle || plainTitle(prTitle) || branchWords(branch, prefix, key);
  return key ? `${key} ${title}`.trim() : title;
}

// The issue in the Linear app, and in the browser for a computer without the app.
export const issueLinks = (workspace, key) => ({ app: `linear://${workspace}/issue/${key}`, web: `https://linear.app/${workspace}/issue/${key}` });
