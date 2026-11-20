// A review thread as the comment page (thread.js) draws it. No herdr imports: `node comment.check.mjs` checks it.

const TAG = /<\/?[a-zA-Z][^>\n]*>/g;

// Changes the text outside fenced blocks and inline code, where a "<" is code and not HTML.
const outsideCode = (text, change) => text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/).map((part, at) => (at % 2 ? part : change(part))).join("");

// Markdown without the HTML tags left in it, and without the rules that framed a block cut out of it.
const tidy = (text) => outsideCode(text, (part) => part.replace(TAG, "").replace(/\n{3,}/g, "\n\n")).replace(/^(\s*---\s*)+|(\s*---\s*)+$/g, "").trim();

// A <details> block's inside: its summary is the fold's label, and a nested block's summary becomes a bold line.
function fold(inner) {
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(inner);
  const rest = (summary ? inner.replace(summary[0], "") : inner).replace(/<summary>([\s\S]*?)<\/summary>/g, "\n\n**$1**\n\n");
  return { summary: summary?.[1].replace(TAG, "").trim() || "Details", markdown: tidy(rest) };
}

// A comment's body as { markdown, folds }. CodeRabbit mixes markdown with HTML: its marker comments
// and <picture> icons go, and each outer <details> block ("Prompt for AI Agents", "Analysis chain")
// is cut out as a fold { summary, markdown }.
export function parts(body) {
  const text = (body ?? "").replace(/\r\n/g, "\n").replace(/<!--[\s\S]*?-->/g, "").replace(/<picture>[\s\S]*?<\/picture>\s*/g, "");
  const folds = [];
  let markdown = "", depth = 0, from = 0;
  for (const tag of text.matchAll(/<(\/?)details[^>]*>/g)) {
    const end = tag.index + tag[0].length;
    if (!tag[1]) { if (depth++ === 0) { markdown += text.slice(from, tag.index); from = end; } }
    else if (depth > 0 && --depth === 0) { folds.push(fold(text.slice(from, tag.index))); from = end; }
  }
  // A block that never closes stays in the text.
  return { markdown: tidy(markdown + text.slice(from)), folds };
}

// A comment's diffHunk ends at the line it is about: the last `count` lines, under a header that
// numbers them right for diffRows().
export function hunkTail(diffHunk, count = 8) {
  const [header, ...lines] = (diffHunk ?? "").split("\n");
  const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(header);
  if (!match) return [];
  const cut = lines.slice(0, Math.max(0, lines.length - count));
  const passed = (sign) => cut.filter((line) => line[0] === " " || line[0] === sign).length;
  return [`@@ -${+match[1] + passed("-")} +${+match[2] + passed("+")} @@`, ...lines.slice(cut.length)];
}

// "2 d ago".
export function ago(iso, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(iso)) / 60000);
  if (Number.isNaN(minutes)) return "";
  for (const [size, unit] of [[525600, "y"], [43200, "mo"], [1440, "d"], [60, "h"], [1, "min"]]) {
    if (minutes >= size) return `${Math.floor(minutes / size)} ${unit} ago`;
  }
  return "now";
}

// GitHub's answer for one PullRequestReviewThread (main.js asks for it) as the page's data.
export function timeline(node) {
  const comments = node.comments?.nodes ?? [];
  return {
    resolved: Boolean(node.isResolved),
    outdated: Boolean(node.isOutdated),
    path: node.path ?? null,
    line: node.line ?? null,
    resolvedBy: node.resolvedBy?.login.replace(/\[bot\]$/, "") ?? null,
    hunk: hunkTail(comments[0]?.diffHunk),
    comments: comments.map((comment) => ({ login: comment.author?.login ?? "ghost", at: comment.createdAt, ...parts(comment.body) })),
  };
}
