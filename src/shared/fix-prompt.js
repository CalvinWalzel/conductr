// What Fix with sends an agent about one review thread: it gives its opinion and waits for a go before
// it edits. One line: it is the agent's command line argument in a terminal (conductr-checks' menu),
// and the first message of the chat on the comment page (conductr-chat).
// `pr`: { number, branch }. `thread`: { url, path, line, title }.
export const fixPrompt = (pr, thread) => [
  `Fix this review comment on PR #${pr.number} (branch ${pr.branch}): ${thread.url}`,
  `It is about ${[thread.path && `${thread.path}${thread.line ? `:${thread.line}` : ""}`, (thread.title ?? "").replace(/\.$/, "")].filter(Boolean).join(", ")}.`,
  "Read the full thread with gh first. Then give me your opinion: is the comment valid, and what would you change? Stop there and wait for my answer. Do not edit any file before I tell you to fix it. Do not post or resolve anything on GitHub.",
].join(" ");
