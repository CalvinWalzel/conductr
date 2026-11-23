// Linear, with the person's API key from the macOS Keychain (conductr-settings saves it there).
// Shared state about it:
//   conductr-linear.directory  { workspace, teams: ["COM", …], at }: the workspace's URL name and team keys
//   conductr-linear.changed    a time: the key was saved or removed, read it again
//   conductr-linear.error      why Linear last said no, null when it answered
import { exec } from "herdr";

export const DIRECTORY = "conductr-linear.directory";
export const CHANGED = "conductr-linear.changed";
export const ERROR = "conductr-linear.error";
const SERVICE = "conductr-linear";

export async function linearKey() {
  const found = await exec("security", ["find-generic-password", "-s", SERVICE, "-w"]).catch(() => null);
  return found?.code === 0 ? found.stdout.trim() || null : null;
}

// An empty key removes it. The key is an argument of `security` while it runs: other programs of
// this user could read it then.
export async function saveLinearKey(key) {
  const done = key
    ? await exec("security", ["add-generic-password", "-U", "-s", SERVICE, "-a", "api-key", "-w", key])
    : await exec("security", ["delete-generic-password", "-s", SERVICE]);
  return done.code === 0 || !key;
}

export async function linear(key, query) {
  const answer = await fetch("https://api.linear.app/graphql", { method: "POST", headers: { "Content-Type": "application/json", Authorization: key }, body: JSON.stringify({ query }) });
  const body = await answer.json().catch(() => null);
  if (body?.errors?.length) throw new Error(body.errors[0].message);
  if (!answer.ok || !body?.data) throw new Error(`Linear answered ${answer.status}`);
  return body.data;
}

export async function directory(key) {
  const data = await linear(key, "{ organization { urlKey } teams(first: 250) { nodes { key } } }");
  return { workspace: data.organization.urlKey, teams: data.teams.nodes.map((team) => team.key), at: Date.now() };
}

// The issues by key, as far as Linear has them: key -> { title, url, description, state: { name, type,
// color }, assignee, project, labels: [{ name, color }] }.
export async function issues(key, keys) {
  if (!keys.length) return {};
  // Keys are letters, digits and a dash (shared/issue.js), so they go in as they are. Linear takes an
  // issue's key as its id here; an `or` of { team, number } pairs matched every issue of those teams.
  const data = await linear(key, `{ issues(first: 250, filter: { id: { in: [${keys.map((issue) => `"${issue}"`).join(", ")}] } }) { nodes { identifier title url description state { name type color } assignee { displayName } project { name } labels { nodes { name color } } } } }`);
  return Object.fromEntries(data.issues.nodes.map((issue) => [issue.identifier, { title: issue.title, url: issue.url, description: issue.description ?? "", state: issue.state,
    assignee: issue.assignee?.displayName ?? null, project: issue.project?.name ?? null, labels: issue.labels.nodes }]));
}
