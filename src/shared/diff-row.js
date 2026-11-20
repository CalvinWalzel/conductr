// One row of a diff, as conductr-viewer and the comment page (conductr-chat) draw it.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { tokens, colors } from "./highlight.js";

// A diff line's text as colored tokens (worked out once per row). The selection (`range`, in
// characters) is a rectangle painted behind the text, so the text never re-flows while it moves; past
// the line break it covers one more character.
function highlighted(row, t, language, range, characterWidth) {
  if (!row.kind) return div().truncate().child(row.text);
  const palette = colors(t);
  row.tokens ??= language ? tokens(row.text, language) : [{ text: row.text, kind: null }];
  const text = h_flex().whitespace_nowrap().children(row.tokens.map((token) => div().flex_none().text_color(token.kind ? palette[token.kind] : t.foreground).child(token.text)));
  const width = range ? Math.min(range.end, row.text.length + 1) - range.start : 0;
  return div().relative().h_full().flex().items_center()
    .when(width > 0, (line) => line.child(div().absolute().top(0).bottom(0).left(range.start * characterWidth).w(width * characterWidth).bg(t.selection)))
    .child(text);
}

// `row`: one of diffRows(), or a fold row. `language`: languageOf() its file, for the syntax colors.
export function diffRow(row, t, { language = null, range = null, characterWidth = 6.6 } = {}) {
  const { kind, number } = row;
  if (kind === "fold") return h_flex().w_full().h(20).flex_none().items_center().bg(t.raised).text_color(t.dim)
    .cursor_pointer().hover((s) => s.text_color(t.foreground))
    .child(div().w(42).flex_none().flex().justify_center().child(svg("mods/conductr-chrome/chevron-down.svg").size(12)))
    .child(div().pl(10).child(`${row.count} unmodified lines`));
  // Added and removed lines, measured from Conductor's diff: a 4px bar, the line number on a ~11%
  // tint, a 2px untinted break, then the content on a ~16% tint.
  const tint = kind === "+" ? t.ansi2 : kind === "-" ? t.ansi1 : null;
  const shade = (el, alpha) => (tint ? el.bg(tint + alpha) : el);
  return h_flex().w_full().h(20).flex_none()
    .child(div().w(4).h_full().flex_none().when(Boolean(tint), (e) => e.bg(tint)))
    .child(shade(div().w(36).h_full().pr(8).flex_none().flex().items_center().justify_end(), "1c")
      .text_color(tint ? t.foreground : t.dim).child(number === undefined ? "" : String(number)))
    .child(div().w(2).h_full().flex_none())
    .child(shade(div().flex_1().min_w(0).h_full().pl(10).flex().items_center(), "28").child(highlighted(row, t, language, range, characterWidth)));
}
