// The right panel's Issue tab: the Linear issue of the checked-out branch and of each other branch in
// its Graphite stack, one foldable section per issue, read-only. conductr-spaces says which branch has
// which issue (conductr-spaces.current's `issues`) and asks Linear (conductr-spaces.issues). The link
// field ties the checked-out branch to an issue by hand: `git config branch.<name>.issue`.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, InputState, Input, TextView } from "gpui-base";
import { spaces, exec, theme, shared, setShared, openOverlay } from "herdr";
import { panelTabs } from "../shared/panel-tabs.js";
import { keyOf, issueLinks } from "../shared/issue.js";
import { DIRECTORY, ERROR } from "../shared/linear.js";

const lucide = (name) => `mods/conductr-settings/lucide/${name}.svg`;
const stop = (_e, cx) => cx.stop_propagation();
// conductr-menu's Link Linear issue sets it to the time.
const LINK = "conductr-issue.link";

export default class Issue extends View {
  init() {
    this.folds = {}; // issue key -> open, once someone has folded it by hand
    this.input = null; // the link field while it shows
    this.note = "";
    this.linkSeen = shared(LINK) ?? 0;
  }

  startLink(git) {
    this.input = InputState.new({ value: git.links?.[git.branch] ?? "", placeholder: "COM-123 or the issue's URL" });
    this.input.on("submit", (_e, cx) => this.link(cx));
    this.input.focus();
    this.note = "";
  }

  // Writes the link for the checked-out branch (an empty field removes it). conductr-spaces sees it when
  // it next reads the repo: at once here, where it watches the repo.
  // ponytail: on another machine that is its 60-second look; nudge that look if the wait gets in the way.
  link(cx) {
    const git = shared("conductr-spaces.current")?.git, text = this.input?.value().trim() ?? "";
    if (!git) return;
    const key = keyOf(text);
    if (text && !key) { this.note = "Type a key such as COM-123, or paste the issue's URL."; return cx.notify(); }
    const on = spaces().find((s) => s.active)?.machine ?? null, name = `branch.${git.branch}.issue`;
    cx.spawn(async (cx) => {
      const done = await exec("git", key ? ["config", name, key] : ["config", "--unset", name], { cwd: git.top, on }).catch((error) => ({ code: 1, stderr: String(error) }));
      // Unset says 5 when there was nothing to remove.
      if (done.code !== 0 && key) this.note = done.stderr.trim() || "git did not save the link.";
      else this.input = null;
      cx.notify();
    });
  }

  open(key, issue) {
    const links = issueLinks(shared(DIRECTORY)?.workspace, key);
    exec("open", [links.app]).then((done) => { if (done.code !== 0) exec("open", [issue?.url ?? links.web]); }).catch(() => exec("open", [issue?.url ?? links.web]));
  }

  // The stack's issues, top first: [{ key, current, branches }]. Branches with the same issue share one.
  sections(git, issues) {
    const stack = shared("conductr-spaces.stacks")?.[shared("conductr-spaces.current")?.space]?.prs ?? [];
    const branches = stack.some((pr) => pr.branch === git.branch) ? stack.map((pr) => pr.branch) : [git.branch, ...stack.map((pr) => pr.branch)];
    const out = [];
    for (const branch of branches) {
      const key = issues[branch];
      if (!key) continue;
      const section = out.find((s) => s.key === key) ?? out[out.push({ key, current: false, branches: [] }) - 1];
      section.branches.push(branch);
      section.current ||= branch === git.branch;
    }
    return out;
  }

  linkField(git, t) {
    const button = (id, label, action) => div().id(id).h(28).px(10).flex().flex_none().items_center().rounded(7).border_1().border_color(t.input).text_size(12)
      .cursor_pointer().hover((s) => s.bg(t.hover)).child(label).on_click(action);
    return v_flex().flex_none().p(8).gap(6).border_b(1).border_color(t.border)
      .child(div().text_size(11.5).text_color(t.dim).truncate().child(`Linear issue for ${git.branch}`))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(7).border_1().border_color(t.accent).bg(t.background)
          .on_key_down((e, cx) => { if (e.key === "escape") { this.input = null; cx.stop_propagation(); cx.notify(); } })
          .child(Input.new(this.input).w_full().text_size(12.5).text_color(t.foreground)))
        .child(button("issue-link-save", "Save", (_e, cx) => this.link(cx)))
        .child(button("issue-link-cancel", "Cancel", (_e, cx) => { this.input = null; cx.notify(); })))
      .child(div().text_size(11.5).text_color(this.note ? t.ansi1 : t.dim).child(this.note || "Empty: the branch's name and its PR's title decide again."));
  }

  section({ key, current, branches }, many, t) {
    const all = shared("conductr-spaces.issues"), issue = all?.[key], open = this.folds[key] ?? current;
    const color = current ? t.foreground : t.muted;
    const head = h_flex().id(`issue-${key}`).h(28).flex_none().pl(4).pr(8).gap(6).items_center().rounded(7).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.folds[key] = !open; cx.notify(); })
      .child(svg(`mods/conductr-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim))
      .child(div().size(8).flex_none().rounded(4).bg(issue?.state?.color ?? t.dim))
      .child(div().flex_none().text_color(color).when(current, (el) => el.font_medium()).child(key))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(open ? issue?.state?.name ?? "" : issue?.title ?? ""))
      .child(div().id(`issue-open-${key}`).p(3).flex_none().rounded(5).text_color(t.dim).hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip("Open in Linear")
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); this.open(key, issue); })
        .child(svg("mods/conductr-tabs/arrow-up-right.svg").size(12)));
    if (!open) return [head];
    const note = (text) => div().pl(22).pr(8).py(4).text_size(12).text_color(t.dim).child(text);
    if (!issue?.title) return [head, note(issue?.missing ? `Linear has no issue ${key}.` : shared(ERROR) ? `Linear: ${shared(ERROR)}` : "Asking Linear…")];
    const facts = [issue.assignee, issue.project].filter(Boolean).join(" · ");
    return [head, v_flex().flex_none().pl(22).pr(8).pb(12).gap(6)
      .child(div().text_size(14).font_semibold().child(issue.title))
      .when(Boolean(facts), (el) => el.child(div().text_size(12).text_color(t.muted).child(facts)))
      .when(issue.labels.length > 0, (el) => el.child(h_flex().flex_wrap().gap(4).children(issue.labels.map((label) =>
        h_flex().h(20).px(7).gap(5).items_center().rounded(10).border_1().border_color(t.border).text_size(11.5).text_color(t.muted)
          .child(div().size(6).flex_none().rounded(3).bg(label.color)).child(label.name)))))
      .when(many, (el) => el.child(div().text_size(11.5).text_color(t.dim).child(branches.join(", "))))
      .when(Boolean(issue.description), (el) => el.child(div().pt(6).border_t(1).border_color(t.border).text_size(12.5)
        .child(TextView.markdown(`issue-text-${key}`, issue.description).selectable())))];
  }

  render() {
    const t = theme(), current = shared("conductr-spaces.current"), git = current?.git, connected = Boolean(shared(DIRECTORY));
    const nudge = shared(LINK) ?? 0;
    if (nudge !== this.linkSeen) {
      this.linkSeen = nudge;
      if (git && Date.now() - nudge < 5000) this.startLink(git);
    }
    if (!git) this.input = null;
    const sections = git && connected ? this.sections(git, current.issues ?? {}) : [];
    const rows = sections.flatMap((section) => this.section(section, sections.length > 1 || section.branches.length > 1, t));
    const mine = sections.some((section) => section.current);
    const action = (id, label, run) => div().id(id).mt(8).h(28).px(10).flex().items_center().rounded(7).border_1().border_color(t.input).text_size(12).text_color(t.foreground)
      .cursor_pointer().hover((s) => s.bg(t.hover)).child(label).on_click(run);
    const empty = !git ? div().p(8).text_size(12).text_color(t.dim).child(git === null ? "Not a git repository" : "Loading…")
      : !connected ? v_flex().p(8).items_start().text_size(12).text_color(t.dim).child(shared(ERROR) ? `Linear: ${shared(ERROR)}` : "Linear is not connected.")
        .child(action("issue-connect", "Open settings", () => openOverlay({ mod: "conductr-settings", kind: "dialog", width: 760, height: 560, props: { section: "general" } })))
      : mine || this.input ? null
      : v_flex().p(8).items_start().text_size(12).text_color(t.dim).child(`No Linear issue for ${git.branch}`)
        .child(action("issue-link", "Link Linear issue…", (_e, cx) => { this.startLink(git); cx.notify(); }));
    const tool = (id, icon, tip, run) => div().id(id).size(24).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_click(run).child(svg(lucide(icon)).size(13));
    return v_flex().id("issue").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().pl(8).pr(10).gap(4).items_center().border_b(1).border_color(t.border)
        .child(panelTabs(t, "issue"))
        .child(div().flex_1())
        .when(Boolean(git && connected), (el) => el.child(tool("issue-link-tool", "link", "Link this branch to a Linear issue", (_e, cx) => { this.input ? (this.input = null) : this.startLink(git); cx.notify(); })))
        .child(tool("issue-refresh", "refresh-cw", "Ask Linear again", () => setShared("conductr-spaces.refresh", Date.now()))))
      .when(Boolean(this.input && git), (el) => el.child(this.linkField(git, t)))
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      .child(div().flex_1().min_h(44).relative()
        .child(v_flex().id("issue-list").absolute().inset_0().overflow_y_scroll().p(6).children([empty, ...rows].filter(Boolean)))
        .child(Scrollbar.vertical("issue-list").absolute().inset_0()));
  }
}
