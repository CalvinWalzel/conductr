// The stack list, a card of its own above the right panel's tabs: the checked-out branch's stack
// from conductr-spaces' store (conductr-spaces.stacks), one row per branch. A click picks a branch, and
// Source Control, Checks and Issue then show that branch; a double-click has conductr-spaces check it
// out. Each panel mod draws it, so it keeps no state of its own: the pick is shared state.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, shared, setShared, openOverlay } from "herdr";
import { rowLabel, issueLinks } from "./issue.js";
import { DIRECTORY } from "./linear.js";
import { stackEntries, shownName } from "./stack.js";

const lucide = (name) => `mods/conductr-settings/lucide/${name}.svg`;
// Space id -> { branch, head }: the branch picked there and the one checked out then.
const PICKED = "conductr-stack.picked";

// The shown space's stack and the branch its tabs show (shared/stack.js): { space, git, head, stack,
// entries, branch, entry, pr, issue, checkedOut }. `stack` is undefined until conductr-spaces has read
// this branch's; `pr` and `issue` are null without one.
export function shownBranch() {
  const space = spaces().find((s) => s.active)?.id, current = shared("conductr-spaces.current");
  const git = current && current.space === space ? current.git : null, head = git?.branch ?? null;
  const stored = shared("conductr-spaces.stacks")?.[space], stack = stored?.branch === head ? stored : undefined;
  const entries = stackEntries(stack), branch = shownName(entries, head, shared(PICKED)?.[space]);
  const entry = entries.find((row) => row.name === branch) ?? null;
  return { space, git, head, stack, entries, branch, entry, pr: entry?.pr ?? null, issue: (branch && current?.issues?.[branch]) ?? null, checkedOut: branch === head };
}

function pick(view, entry) {
  const known = new Set(spaces().map((s) => s.id));
  const kept = Object.fromEntries(Object.entries(shared(PICKED) ?? {}).filter(([id]) => known.has(id)));
  setShared(PICKED, { ...kept, [view.space]: { branch: entry.name, head: view.head } });
}

const canCheckOut = (view, entry) => !entry.gone && entry.name !== view.head;

function menu(view, entry, key) {
  const workspace = shared(DIRECTORY)?.workspace;
  openOverlay({ mod: "conductr-menu", kind: "popup", width: 230, height: 200, props: { tab: "branch", target: { space: view.space, branch: entry.name, head: view.head,
    checkout: canCheckOut(view, entry), link: Boolean(workspace) && !entry.trunk && !entry.gone, pr: entry.pr?.url ?? null, issue: key && workspace ? issueLinks(workspace, key) : null } } });
}

// A fixed-width slot, empty when there is nothing to show, so the columns line up.
export function slot(icon, color, text) {
  return h_flex().w(30).flex_none().gap(3).items_center().text_size(11.5)
    .when(Boolean(icon), (el) => el.text_color(color).child(icon)).children(text ? [text] : []);
}

// A PR's checks (`summary`: conductr-spaces' counts): failed, else running, else passed.
export function checkSlot(summary, t) {
  return summary.failed > 0 ? slot(svg(lucide("circle-x")).size(12), t.ansi1, String(summary.failed))
    : summary.running + summary.pending > 0 ? slot(svg(lucide("loader")).size(12).spin(900), t.ansi3)
    : summary.passed > 0 ? slot(svg(lucide("circle-check")).size(12), t.ansi2) : slot();
}

export function commentSlot(count, t) {
  return count > 0 ? slot(svg(lucide("message-square")).size(12), t.muted, String(count)) : slot();
}

// A row is named as its worktree is in the sidebar (shared/issue.js): the issue's key and title, else
// the PR's title, else the branch's own words. The trunk keeps its name. Rows of one issue would read
// the same, so each of those shows its key and its PR's title.
function row(view, entry, index, t) {
  const head = entry.name === view.head, shown = entry.name === view.branch, pr = entry.pr;
  const issues = shared("conductr-spaces.current")?.issues ?? {}, key = issues[entry.name] ?? null;
  const alone = !view.entries.some((other) => other !== entry && issues[other.name] === key);
  const label = entry.trunk ? entry.name : rowLabel({ key, issueTitle: alone ? shared("conductr-spaces.issues")?.[key]?.title : null, prTitle: pr?.title, branch: entry.name, prefix: shared("conductr-settings.branch-prefix") ?? "" });
  const prColor = !pr ? t.dim : pr.state === "MERGED" ? t.ansi5 : pr.state === "CLOSED" || pr.isDraft ? t.dim : t.ansi2;
  const count = view.entries.length;
  return h_flex().id(`stack-${entry.name}`).h(26).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer()
    .when(shown, (el) => el.bg(t.selected)).when(!shown, (el) => el.hover((s) => s.bg(t.hover)))
    .tooltip(head ? `${entry.name} · checked out` : canCheckOut(view, entry) ? `${entry.name} · double-click to check out` : `${entry.name} · its branch is deleted`)
    .on_click((event) => {
      if (event.click_count > 1) { if (canCheckOut(view, entry)) setShared("conductr-spaces.checkout", { space: view.space, branch: entry.name, at: Date.now() }); }
      else pick(view, entry);
    })
    .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); menu(view, entry, key); })
    .child(div().relative().w(9).h_full().flex_none()
      .when(index > 0, (el) => el.child(div().absolute().left(4).top(0).h(13).w(1).bg(t.border)))
      .when(index < count - 1, (el) => el.child(div().absolute().left(4).top(13).bottom(0).w(1).bg(t.border)))
      .child(div().absolute().left(1).top(9.5).w(7).h(7).rounded(4).bg(head ? t.ansi2 : t.dim)))
    .child(h_flex().flex_1().min_w(0).gap(4)
      .child(div().min_w(0).truncate().text_color(entry.gone ? t.dim : head || shown ? t.foreground : t.muted).when(head, (el) => el.font_medium()).child(label))
      .when(Boolean(entry.trunk), (el) => el.child(div().flex_none().text_color(t.dim).child("(trunk)"))))
    .when(Boolean(entry.restack), (el) => el.child(div().flex_none().text_size(12).text_color(t.blocked).child("⚠")))
    .when(Boolean(pr), (el) => el.child(div().flex_none().text_size(11).text_color(prColor).child(`#${pr.number}`))
      .child(checkSlot(pr.summary, t)).child(commentSlot(pr.summary.open, t)));
}

// The list's card, or null where there is no stack to show (no repo, a detached HEAD, not read yet).
function stackList(t) {
  const view = shownBranch();
  if (!view.entries.length) return null;
  return v_flex().id("stack").flex_none().max_h(240).overflow_y_scroll().p(6).rounded(10).bg(t.background).border_1().border_color(t.border)
    .text_color(t.foreground).text_size(13).children(view.entries.map((entry, index) => row(view, entry, index, t)));
}

// An icon button of the strip between the panel's two cards.
export function tool(t, id, icon, tip, run) {
  return div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim)
    .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_click(run).child(svg(lucide(icon)).size(13));
}

// The right panel's body: the stack list's card, a strip of actions (the open tab's `tools`, then the
// one that has conductr-spaces ask GitHub and Linear again), and `tab`, the open tab's card.
export function panelCards(t, tab, tools = []) {
  const list = stackList(t);
  if (!list) return v_flex().size_full().min_h(0).child(tab);
  return v_flex().size_full().min_h(0).gap(4).child(list)
    .child(h_flex().flex_none().h(22).px(6).gap(2).justify_end().children(tools)
      .child(tool(t, "panel-refresh", "refresh-cw", "Ask GitHub and Linear again", () => setShared("conductr-spaces.refresh", Date.now()))))
    .child(tab);
}
