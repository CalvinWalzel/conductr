// A new worktree's branch from the Create screen's message.

// The first `most` words of `text`, joined by dashes, 40 characters at most.
const slug = (text, most) => text.toLowerCase().match(/[a-z0-9]+/g)?.slice(0, most).join("-").slice(0, 40).replace(/-+$/, "") ?? "";

// The message's first words, else "work".
export function branchBase(message, prefix) {
  return prefix + (slug(message, 6) || "work");
}

// Linear's own branch name from a prompt copied there ("Suggested branch name: you/com-1069-…"),
// under `prefix` in place of Linear's user name. null for any other message.
export function linearBranch(message, prefix) {
  const name = /(?:^|\s)Suggested branch name:\s*(\S+)/.exec(message)?.[1];
  if (!name) return null;
  return prefix ? prefix + name.slice(name.indexOf("/") + 1) : name;
}

// A model's answer as a branch: a few words, else null (an empty answer, or a sentence instead of a name).
export function namedBranch(reply, prefix) {
  const words = reply?.trim().match(/[a-z0-9]+/gi) ?? [];
  return words.length && words.length <= 6 ? prefix + slug(reply, 6) : null;
}

// The first of base, base-2, base-3, … that `taken` says is free.
export async function freeBranch(base, taken) {
  let branch = base;
  for (let n = 2; await taken(branch); n++) branch = `${base}-${n}`;
  return branch;
}
