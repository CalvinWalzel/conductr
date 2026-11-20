// The comment page: one review thread as a timeline. The code it is about, the first comment, each
// reply, then who resolved it. The chat (main.js) draws these rows above its conversation with Claude.
// A thread's other actions are in its row's menu in conductr-checks.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { shared, exec, settings, checking } from "herdr";
import { ago, timeline } from "./comment.js";
import { diffRows } from "../shared/diff.js";
import { languageOf } from "../shared/highlight.js";
import { diffRow } from "../shared/diff-row.js";

// ponytail: a thread's first 50 comments; page them if a thread ever has more.
const THREAD = "query($id:ID!){node(id:$id){... on PullRequestReviewThread{isResolved isOutdated path line resolvedBy{login} comments(first:50){nodes{author{login} createdAt url body diffHunk}}}}}";

// One timeline item: a dot on the line that runs down to the next item, a title, then its content.
export function timelineItem(t, color, title, content, last = false) {
  return div().flex().w_full()
    .child(v_flex().w(20).flex_none().items_center()
      .child(div().mt(5).size(8).flex_none().rounded(4).bg(color))
      .when(!last, (rail) => rail.child(div().w(1).flex_1().bg(t.border))))
    .child(v_flex().flex_1().min_w(0).pl(8).pb(last ? 0 : 20).gap(8)
      .child(div().text_size(12).text_color(t.muted).child(title))
      .children(content));
}

// `from`: the page's props().thread, { id, number, branch, login, name, severity, title, path, line, url, on }.
// Until GitHub answers, and if it doesn't, they draw the header.
export class ThreadPage {
  constructor(from) {
    this.from = from;
    this.thread = null;
    this.rows = [];
    this.openFolds = new Set();
  }

  // The thread in conductr-spaces' store: "open", "resolved", or null when no shown PR lists it.
  state() {
    for (const stack of Object.values(shared("conductr-spaces.stacks") ?? {})) for (const pr of stack?.prs ?? []) {
      if (pr.tree?.resolved.some((row) => row.id === this.from.id)) return "resolved";
      if (pr.tree?.open.some((reviewer) => reviewer.rows.some((row) => row.id === this.from.id))) return "open";
    }
    return null;
  }

  // Called on every render. No timer: the thread loads when first shown, when its row in the store goes
  // between open and resolved, and when the Checks panel asks GitHub again.
  refresh(cx) {
    const key = `${this.state()}|${shared("conductr-spaces.refresh")}`;
    if (key === this.key) return;
    this.key = key;
    this.load(cx);
  }

  // Asks GitHub for the one thread: the store keeps only the start of a thread's first comment, and a
  // tab restored after a restart has nothing else to load from. What is shown stays if the lookup fails.
  load(cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      const r = await exec("gh", ["api", "graphql", "-f", `query=${THREAD}`, "-f", `id=${this.from.id}`], { on: this.from.on, timeout: 20000 })
        .catch((e) => ({ code: 1, stderr: String(e) }));
      let node = null;
      try { node = r.code === 0 ? JSON.parse(r.stdout).data?.node : null; } catch {}
      if (node?.comments) {
        this.thread = timeline(node);
        this.language = languageOf(this.thread.path ?? "");
        this.rows = diffRows(this.thread.hunk).filter((row) => row.kind !== "@");
        this.error = null;
      } else if (!this.thread) this.error = (r.stderr || "GitHub has no such thread").trim();
      cx.notify();
    });
  }

  // A comment's body, then its folds: closed until clicked.
  comment(t, body, index) {
    return [
      body.markdown && div().text_size(13).child(TextView.markdown(`thread-body-${index}`, body.markdown).selectable(true)),
      ...body.folds.map((fold, at) => {
        const key = `${index}-${at}`, open = this.openFolds.has(key);
        return v_flex().gap(6)
          .child(h_flex().id(`thread-fold-${key}`).h(24).gap(6).items_center().text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
            .on_click((_e, cx) => { open ? this.openFolds.delete(key) : this.openFolds.add(key); cx.notify(); })
            .child(svg(`mods/conductr-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none())
            .child(div().min_w(0).truncate().child(fold.summary)))
          .when(open, (el) => el.child(div().pl(18).text_size(12.5).text_color(t.muted).child(TextView.markdown(`thread-fold-body-${key}`, fold.markdown).selectable(true))));
      }),
    ].filter(Boolean);
  }

  // The page's rows: the header, then one row per timeline item. The caller adds its own last item.
  view(t) {
    const from = this.from, thread = this.thread;
    const called = (login) => (login === from.login ? from.name : login);
    const path = thread?.path ?? from.path, line = thread?.line ?? from.line;
    const severity = from.severity, tone = /critical|major/i.test(severity ?? "") ? t.ansi1 : /minor/i.test(severity ?? "") ? t.ansi3 : t.dim;
    const state = [thread && (thread.resolved ? "resolved" : "open"), thread?.outdated && "outdated", `#${from.number}`].filter(Boolean).join(" · ");
    const header = v_flex().w_full().pt(8)
      .child(h_flex().gap(8).items_center().text_size(14)
        .child(div().flex_none().font_semibold().child(from.name ?? from.login ?? ""))
        .when(Boolean(severity), (el) => el.child(div().flex_none().text_color(tone).child(severity)))
        .child(div().flex_1())
        .child(div().flex_none().text_size(12).text_color(t.dim).child(state)))
      .child(div().mt(2).mb(20).text_size(12).text_color(t.dim).truncate().child(path ? `${path}${line ? `:${line}` : ""}` : ""))
      .when(!thread, (el) => el
        .child(div().text_size(13).child(from.title ?? ""))
        .child(div().mt(8).mb(20).text_size(12).text_color(t.dim).child(this.error ? `Cannot load this thread: ${this.error}` : "Loading…")));
    if (!thread) return [header];
    return [
      header,
      thread.hunk.length > 1 && timelineItem(t, t.dim, "Code", [div().id("thread-code").w_full().rounded(6).border_1().border_color(t.border).overflow_x_scroll()
        .font_family(settings().font_family ?? "JetBrains Mono").text_size(11)
        .child(v_flex().w_full().min_w(this.rows.reduce((width, row) => Math.max(width, (row.text.length + 1) * 7 + 60), 300)).py(4)
          .children(this.rows.map((row) => diffRow(row, t, { language: this.language }))))]),
      ...thread.comments.map((body, index) => timelineItem(t, t.accent, [called(body.login), ago(body.at)].filter(Boolean).join(" · "), this.comment(t, body, index))),
      thread.resolved && timelineItem(t, t.ansi2, thread.resolvedBy ? `Resolved by ${called(thread.resolvedBy)}` : "Resolved", []),
    ].filter(Boolean);
  }
}
