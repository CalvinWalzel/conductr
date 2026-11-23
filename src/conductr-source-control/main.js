import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar } from "gpui-base";
import { spaces, panes, exec, watchFolder, theme, shared, setShared, run, openOverlay, nextCommand, notify } from "herdr";
import { panelTabs } from "../shared/panel-tabs.js";
import { shownBranch, stackList } from "../shared/stack-list.js";

// The right panel's Source Control tab, for the branch picked in the stack list above the tabs
// (shared/stack-list.js). The checked-out branch shows its uncommitted changes with the commit field, and
// under them, folded, the files it changed against its parent in the stack (Committed). Another branch
// shows only that Committed list: its files are not in the folder.

const icon = (name) => `mods/conductr-settings/lucide/${name}.svg`;
const MARKS = { A: ["square-plus", "ansi2"], D: ["square-minus", "ansi1"], U: ["square-x", "ansi1"] };

// The active space's worktree, as conductr-spaces places it: its first terminal's live folder,
// else where it was made. Focus within the space doesn't change it.
function location() {
  const space = spaces().find((s) => s.active);
  const tabs = new Set((space?.tabs ?? []).map((c) => c.id));
  return { cwd: panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || space?.folder, on: space?.machine ?? null };
}
const key = () => JSON.stringify(location());
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];

export default class SourceControl extends View {
  init(_props, cx) {
    this.files = []; this.message = ""; this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
    // The right-click menu (conductr-menu) and the discard dialog run "conductr-source-control.<action>" on this.target.
    cx.spawn(async (cx) => { for (;;) { const action = await nextCommand(); await this.act(action, cx); cx.notify(); } });
  }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    cx.spawn(async (cx) => {
      try {
        while (this.watched === root) {
          await watchFolder(root);
          if (this.watched === root) this.refresh(cx);
        }
      } catch { this.watched = null; }
    });
  }

  refresh(cx) {
    if (this.loading || this.busy) return;
    const { cwd, on } = location(), context = key();
    if (context !== this.context) {
      this.context = context; this.root = null; this.files = []; this.open = null;
      this.committed = null; this.rangeAsked = undefined; this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.watched = null; this.limited = false;
    }
    if (!cwd) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (key() !== context) return;
        if (top.code !== 0) { this.root = null; this.files = []; this.open = null; this.error = "Not a git repository"; return; }
        const root = top.stdout.trim(), git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
        const status = await git(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]);
        if (status.code !== 0) throw new Error(status.stderr);
        const head = await git(["rev-parse", "--verify", "HEAD"]);
        const stats = {};
        const results = head.code === 0 ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])] : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
        for (const result of results) {
          if (result.code !== 0) throw new Error(result.stderr);
          for (const entry of result.stdout.split("\0")) {
            const [a, d, ...parts] = entry.split("\t");
            if (!parts.length) continue;
            const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0 };
            stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
          }
        }
        const files = [];
        const entries = status.stdout.split("\0").filter(Boolean);
        for (const entry of entries.slice(0, 1000)) {
          const xy = entry.slice(0, 2), path = entry.slice(3), fresh = xy === "??";
          const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
          const s = conflict ? "U" : xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
          const stat = stats[path] ?? { add: 0, del: 0 };
          files.push({ path, status: s, fresh, ...stat });
        }
        // git diff leaves out untracked files, so count their lines directly.
        const fresh = files.filter((f) => f.fresh).slice(0, 200);
        if (fresh.length) {
          const counts = await exec("wc", ["-l", "--", ...fresh.map((f) => f.path)], { cwd: root, on });
          const byPath = Object.fromEntries(counts.stdout.split("\n").map((line) => /^\s*(\d+) (.+)$/.exec(line)).filter(Boolean).map((m) => [m[2], +m[1]]));
          for (const f of fresh) f.add = byPath[f.path] ?? 0;
        }
        if (key() !== context) return;
        this.root = root; this.on = on; this.hasHead = head.code === 0; this.files = files;
        const space = spaces().find((s) => s.active)?.id, published = shared("conductr-source-control.count");
        if (published?.space !== space || published?.files !== files.length) setShared("conductr-source-control.count", { space, files: files.length }); this.limited = entries.length > 1000; this.error = null;
        this.rangeAsked = undefined; // a commit moved the range's end: render asks for the Committed list again
        this.watch(root, cx);
        if (this.open && !files.some((f) => f.path === this.open)) this.open = null;
      } catch (e) { if (key() === context) this.error = String(e); }
      finally { this.loading = false; cx.notify(); }
    });
  }

  // The files `range` ("parent...branch") changed, for the Committed list: { range, files } or { range, error }.
  // What it showed stays until the answer, so a refresh doesn't blink.
  loadCommitted(range, cx) {
    this.rangeAsked = range;
    if (this.committed?.range !== range) this.committed = null;
    if (!range) return;
    const root = this.root, on = this.on, diff = (how) => exec("git", [...READ, "diff", how, "-z", "--no-renames", range], { cwd: root, on });
    cx.spawn(async (cx) => {
      const [stat, names] = await Promise.all([diff("--numstat"), diff("--name-status")]).catch((error) => [{ code: 1, stderr: String(error) }]);
      if (this.rangeAsked !== range || this.root !== root) return;
      if (stat.code !== 0 || names?.code !== 0) this.committed = { range, error: (stat.stderr || names?.stderr || "").trim().split("\n")[0] || "git could not compare the branches" };
      else {
        // --name-status -z: a status, then its path. --numstat -z: added, deleted and the path, tab separated.
        const status = {}, parts = names.stdout.split("\0");
        for (let at = 0; at + 1 < parts.length; at += 2) status[parts[at + 1]] = parts[at][0];
        this.committed = { range, files: stat.stdout.split("\0").filter(Boolean).map((entry) => {
          const [add, del, ...rest] = entry.split("\t"), path = rest.join("\t");
          return { path, status: status[path] ?? "M", add: Number(add) || 0, del: Number(del) || 0 };
        }) };
      }
      cx.notify();
    });
  }

  async act(action, cx) {
    const file = this.files.find((f) => f.path === this.target);
    if (!file) return;
    if (action === "view") return this.view(file);
    if (action === "ask-discard") return this.askDiscard(file);
    if (action === "discard") return this.discard(file, cx);
  }

  // Shows the file's changes in the active tab's viewer pane, splitting one in if the tab has none:
  // its uncommitted ones, or with `range` what that range changed in it.
  // Entries for tabs that are gone are dropped on the way.
  view(file, range) {
    const tab = spaces().find((s) => s.active)?.tabs.find((c) => c.active)?.id;
    if (!tab || !this.root) return;
    this.open = range ? null : file.path;
    this.openCommitted = range ? `${range} ${file.path}` : null;
    const tabs = new Set(spaces().flatMap((s) => s.tabs.map((c) => c.id)));
    const kept = Object.fromEntries(Object.entries(shared("conductr-viewer") ?? {}).filter(([id]) => tabs.has(id)));
    const diff = range ? { root: this.root, path: file.path, range } : { root: this.root, path: file.path, head: this.hasHead, fresh: file.fresh || (!this.hasHead && file.status === "A") };
    setShared("conductr-viewer", { ...kept, [tab]: { file: `${this.root}/${file.path}`, on: this.on, diff } });
    if (!panes().some((p) => p.tab === tab && p.mod === "conductr-viewer")) run("pane.split", { direction: "right", mod: "conductr-viewer", props: { tab } });
  }

  menu(file) {
    this.target = file.path;
    openOverlay({ mod: "conductr-menu", kind: "popup", width: 220, height: 200,
      props: { tab: "change", target: { file: `${this.root}/${file.path}`, relative: file.path } } });
  }

  askDiscard(file) {
    this.target = file.path;
    const path = `**\`${file.path}\`**`;
    openOverlay({ mod: "conductr-confirm", kind: "dialog", width: 540, height: 190, props: { title: "Discard file changes?", action: "Discard", danger: true,
      detail: !file.fresh ? `Discard all changes to ${path}? This action cannot be undone.`
        : this.on ? `Delete the new file ${path}? This action cannot be undone.` : `Move the new file ${path} to the Trash?`,
      command: { name: "conductr-source-control.discard" } } });
  }

  // New files go to the Trash (another machine's are removed); the rest go back to HEAD, staged or not.
  async discard(file, cx) {
    const root = this.root, on = this.on, full = `${root}/${file.path}`;
    const remove = () => on ? exec("rm", ["-f", full], { on }) : exec("trash", [full]);
    let r;
    if (file.fresh) r = await remove();
    else if (file.status === "A") { r = await exec("git", ["rm", "-q", "--cached", "--", file.path], { cwd: root, on }); if (r.code === 0) r = await remove(); }
    else r = await exec("git", ["restore", "--source=HEAD", "--staged", "--worktree", "--", file.path], { cwd: root, on });
    if (r.code !== 0) notify({ title: "Discard failed", body: (r.stderr || r.stdout).trim(), level: "error" });
    this.refresh(cx);
  }

  commit(cx) {
    if (!this.message.trim() || !this.root || this.busy || this.loading || this.context !== key()) return;
    const root = this.root, on = this.on, context = this.context, message = this.message.trim();
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A"], ["commit", "-m", message]]) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (key() === context) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (key() === context) this.note = `Commit failed: ${e}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  // A file's folder (dim) and name, then its counts and its mark at the right end.
  fileName(f, t) {
    const parts = f.path.split("/"), name = parts.pop();
    return h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name));
  }

  fileMarks(f, t) {
    const [mark, color] = MARKS[f.status] ?? ["square-dot", "ansi3"];
    return [f.add > 0 && div().text_size(11).text_color(t.ansi2).child(`+${f.add}`), f.del > 0 && div().text_size(11).text_color(t.ansi1).child(`−${f.del}`),
      svg(icon(mark)).size(13).flex_none().text_color(t[color])].filter(Boolean);
  }

  changeRow(f, t) {
    const hovered = this.hovered === f.path;
    return h_flex().id(`change-${f.path}`).h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer()
      .when(this.open === f.path, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_hover((over, cx) => { if (over) this.hovered = f.path; else if (hovered) this.hovered = null; cx.notify(); })
      .on_click(() => this.view(f))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menu(f); })
      .child(this.fileName(f, t))
      .when(hovered, (e) => e.child(div().id(`discard-${f.path}`).p(3).rounded(5).hover((s) => s.bg(t.raised)).text_color(t.muted)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.askDiscard(f); })
        .child(svg(icon("undo-2")).size(14))))
      .when(!hovered, (e) => e.children(this.fileMarks(f, t)));
  }

  // A file of the Committed list: read-only, a click shows what the range changed in it.
  committedRow(f, range, t) {
    return h_flex().id(`committed-${f.path}`).h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer()
      .when(this.openCommitted === `${range} ${f.path}`, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.view(f, range); cx.notify(); })
      .child(this.fileName(f, t)).children(this.fileMarks(f, t));
  }

  // A section's head: its name with its file count, and the lines added and deleted in it.
  sectionHead(label, files, t) {
    return [div().text_size(13).font_medium().text_color(t.muted).child(`${label} (${files.length})`),
      h_flex().gap(6).text_size(11).child(div().text_color(t.ansi2).child(`+${files.reduce((n, f) => n + f.add, 0)}`)).child(div().text_color(t.ansi1).child(`−${files.reduce((n, f) => n + f.del, 0)}`))];
  }

  render(cx) {
    if (key() !== this.context) this.refresh(cx);
    const t = theme(), shown = shownBranch(), parent = shown.entry?.parent;
    // Without a stack (not read yet, a detached HEAD) the tab shows the folder, as for the checked-out branch.
    const mine = shown.checkedOut || !shown.entry;
    const range = this.root && parent && !shown.entry.gone ? `${parent}...${shown.branch}` : null;
    if (range !== this.rangeAsked) this.loadCommitted(range, cx);
    const committed = this.committed?.files ?? [];
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading);
    const scroll = (id, rows, note) => div().flex_1().min_h(44).relative()
      .child(v_flex().id(id).absolute().inset_0().overflow_y_scroll().px(6).pb(6).children(rows)
        .when(!rows.length, (e) => e.child(div().p(8).text_color(t.dim).child(note))))
      .child(Scrollbar.vertical(id).absolute().inset_0());
    const card = v_flex().id("changes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      })
      .children([stackList(t)].filter(Boolean))
      .child(h_flex().h(42).flex_none().pl(8).pr(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(panelTabs(t, "changes")));
    const committedNote = this.committed?.error ?? (!range ? (shown.entry?.gone ? "Its branch is deleted" : "No parent branch to compare with") : this.committed ? "No committed changes" : "Loading…");
    if (!mine) return card
      .child(h_flex().flex_none().px(14).pt(12).h(36).items_center().justify_between().children(this.sectionHead("Committed", committed, t)))
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      .child(scroll("committed-list", committed.map((f) => this.committedRow(f, range, t)), committedNote));
    return card
      .child(h_flex().flex_none().px(14).pt(12).h(36).items_center().justify_between().children(this.sectionHead("Changes", this.files, t)))
      .child(scroll("changes-list", this.files.map((f) => this.changeRow(f, t)), this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder")))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files")))
      .when(Boolean(range), (e) => e
        .child(h_flex().id("committed-fold").flex_none().h(34).pl(8).pr(14).gap(6).items_center().border_t(1).border_color(t.border).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.committedOpen = !this.committedOpen; cx.notify(); })
          .child(svg(`mods/conductr-chrome/chevron-${this.committedOpen ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim))
          .child(h_flex().flex_1().items_center().justify_between().children(this.sectionHead("Committed", committed, t))))
        .when(Boolean(this.committedOpen), (e) => e.child(v_flex().id("committed-list").flex_none().max_h(240).overflow_y_scroll().px(6).pb(6)
          .children(committed.map((f) => this.committedRow(f, range, t)))
          .when(!committed.length, (e) => e.child(div().p(8).text_color(t.dim).child(committedNote))))))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)))
      .child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy ? "Committing…" : "Commit")));
  }
}
