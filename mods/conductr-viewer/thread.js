// The comment page: one review thread as a timeline. The code it is about, the first comment, each
// reply, then who resolved it. Read only: a thread's actions are in its row's menu in conductr-checks.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, TextView } from "gpui-base";
import { props, settings } from "herdr";
import { ago } from "./comment.js";

// One timeline item: a dot on the line that runs down to the next item, a title, then its content.
function item(t, color, title, content, last) {
  return div().flex().w_full()
    .child(v_flex().w(20).flex_none().items_center()
      .child(div().mt(5).size(8).flex_none().rounded(4).bg(color))
      .when(!last, (rail) => rail.child(div().w(1).flex_1().bg(t.border))))
    .child(v_flex().flex_1().min_w(0).pl(8).pb(last ? 0 : 20).gap(8)
      .child(div().text_size(12).text_color(t.muted).child(title))
      .children(content));
}

// A comment's body, then its folds: closed until clicked, their state kept in the view.
function comment(view, t, body, index) {
  return [
    body.markdown && div().text_size(13).child(TextView.markdown(`thread-body-${index}`, body.markdown).selectable(true)),
    ...body.folds.map((fold, at) => {
      const key = `${index}-${at}`, open = view.openFolds.has(key);
      return v_flex().gap(6)
        .child(h_flex().id(`thread-fold-${key}`).h(24).gap(6).items_center().text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => { open ? view.openFolds.delete(key) : view.openFolds.add(key); cx.notify(); })
          .child(svg(`mods/conductr-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none())
          .child(div().min_w(0).truncate().child(fold.summary)))
        .when(open, (el) => el.child(div().pl(18).text_size(12.5).text_color(t.muted).child(TextView.markdown(`thread-fold-body-${key}`, fold.markdown).selectable(true))));
    }),
  ].filter(Boolean);
}

// `view`: the Viewer, which loaded `view.thread` (comment.js' timeline()) and `view.threadRows` for
// props().thread. Until GitHub answers, and if it doesn't, the props draw the header.
export function threadPage(view, t) {
  const from = props().thread, thread = view.thread;
  const called = (login) => (login === from.login ? from.name : login);
  const path = thread?.path ?? from.path, line = thread?.line ?? from.line;
  const severity = from.severity, tone = /critical|major/i.test(severity ?? "") ? t.ansi1 : /minor/i.test(severity ?? "") ? t.ansi3 : t.dim;
  const state = [thread && (thread.resolved ? "resolved" : "open"), thread?.outdated && "outdated", `#${from.number}`].filter(Boolean).join(" · ");
  const items = !thread ? [] : [
    thread.hunk.length > 1 && ["Code", t.dim, [div().id("thread-code").w_full().rounded(6).border_1().border_color(t.border).overflow_x_scroll()
      .font_family(settings().font_family ?? "JetBrains Mono").text_size(11)
      .child(v_flex().w_full().min_w(view.threadRows.reduce((width, row) => Math.max(width, (row.text.length + 1) * 7 + 60), 300)).py(4)
        .children(view.threadRows.map((row, index) => view.diffRow(row, index, t))))]],
    ...thread.comments.map((body, index) => [[called(body.login), ago(body.at)].filter(Boolean).join(" · "), t.accent, comment(view, t, body, index)]),
    thread.resolved && [thread.resolvedBy ? `Resolved by ${called(thread.resolvedBy)}` : "Resolved", t.ansi2, []],
  ].filter(Boolean);
  const page = v_flex().w_full().max_w(880).px(28).py(24)
    .child(h_flex().gap(8).items_center().text_size(14)
      .child(div().flex_none().font_semibold().child(from.name ?? from.login ?? ""))
      .when(Boolean(severity), (el) => el.child(div().flex_none().text_color(tone).child(severity)))
      .child(div().flex_1())
      .child(div().flex_none().text_size(12).text_color(t.dim).child(state)))
    .child(div().mt(2).mb(20).text_size(12).text_color(t.dim).truncate().child(path ? `${path}${line ? `:${line}` : ""}` : ""))
    .when(!thread, (el) => el
      .child(div().text_size(13).child(from.title ?? ""))
      .child(div().mt(8).text_size(12).text_color(t.dim).child(view.threadError ? `Cannot load this thread: ${view.threadError}` : "Loading…")))
    .children(items.map(([title, color, content], at) => item(t, color, title, content, at === items.length - 1)));
  return div().size_full().min_h(0).relative().bg(t.background).text_color(t.foreground)
    .child(v_flex().id("thread-page").absolute().inset_0().overflow_y_scroll().items_center().child(page))
    .child(Scrollbar.vertical("thread-page").absolute().inset_0());
}
