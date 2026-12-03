// Worktree dialog: { space, action: "new" | "open" | "remove" } or
// { folder, machine } for a repo without a space; optional { branch, tab, argv, task }.
// With { branch, quiet: true } (the Create screen) it makes the worktree without showing anything
// or taking the keyboard, reports a failure as a notification, and sets the shared
// "conductr-worktree.done" to { overlay, error } when it is done.
// Remove checks the worktree, then hands the work to a quiet copy of itself in an invisible
// window and closes: a dialog's tasks end with it. While that copy runs the archive script,
// closes the space and removes the checkout, the shared "conductr-worktree.removing" has the
// space's id (conductr-spaces shows it disabled), and a notification reports how it went.
// With { spaces: [ids], action: "remove" } it asks once and starts a quiet copy for each, never
// forced: git keeps a worktree that has changes, and that copy's notification says so.
// Runs the repo's setup script in a Setup tab of a new worktree's space, and its archive
// script before removing one (see conductr-settings for where they come from).

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar } from "gpui-base";
import { run, props, openOverlay, closeOverlay, theme, spaces, panes, exec, home, appHome, shared, setShared, readTextFile, notify } from "herdr";
import { repoKey } from "../shared/repo-key.js";
import { repoScripts } from "../shared/scripts.js";

// { [spaceId]: startedAtMs } for each worktree that a quiet copy is removing.
const REMOVING = "conductr-worktree.removing";
// The spaces whose quiet copies are removing, in order; only the first one works. Every copy
// shares it, so removals run one after the other: several at once slow each other down on disk.
const queue = [];

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s, all = panes()) {
  if (!s) return null;
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return all.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || null;
}

// Checkouts go to <root>/<repo>/<branch, slashes as dashes>. The root is Herdr's
// worktrees.directory setting; paths belong to the space's machine, not the app.
async function root(userHome) {
  const raw = await readTextFile(`${appHome()}/settings.json`);
  const directory = (raw === null ? {} : JSON.parse(raw))?.worktrees?.directory ?? "~/.herdr/worktrees";
  if (typeof directory !== "string" || !directory.trim()) throw new Error("worktrees.directory must be a non-empty path.");
  let path = directory.replace(/\\/g, "/");
  if (path === "~" || path.startsWith("~/")) path = userHome.replace(/\\/g, "/").replace(/\/$/, "") + path.slice(1);
  if (!path.startsWith("/") && !/^[A-Za-z]:\//.test(path)) throw new Error("worktrees.directory must be an absolute path or start with ~/.");
  return path.replace(/\/+$/, "");
}
// Home as ~ (git says C:/Users/x where Windows says C:\Users\x).
const tilde = (path, userHome) => {
  const [p, h] = [path, userHome].map((s) => s.replace(/\\/g, "/"));
  return p.startsWith(h) ? `~${p.slice(h.length)}` : path;
};
const slug = (branch) => {
  const normalized = branch.normalize("NFC");
  const name = normalized.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "");
  if (name) return name;
  // Hash the original name so symbol-only branches do not share a folder.
  let hash = 2166136261;
  for (const char of normalized) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return `branch-${(hash >>> 0).toString(16).padStart(8, "0")}`;
};
const ago = (s) => {
  const d = Date.now() / 1000 - s;
  return d < 3600 ? `${Math.max(1, Math.round(d / 60))}m` : d < 86400 ? `${Math.round(d / 3600)}h` : d < 86400 * 60 ? `${Math.round(d / 86400)}d` : `${Math.round(d / 86400 / 30)}mo`;
};

// Every checkout of a repo (`git worktree list`), the main one first, then
// the most recently committed: { path, branch, main, at }.
async function checkouts(repo, on) {
  const list = await git(repo.main, ["worktree", "list", "--porcelain"], on);
  if (!list.ok) return [];
  const refs = await git(repo.main, ["for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/heads"], on);
  const when = new Map(refs.out.split("\n").map((l) => l.split("\t")).map(([b, at]) => [b, Number(at) || 0]));
  const out = [];
  for (const block of list.out.split(/\n\n+/)) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!path || lines.some((l) => l === "bare" || l.startsWith("prunable"))) continue;
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    out.push({ path, branch, main: out.length === 0, at: branch ? (when.get(branch) ?? 0) : 0 });
  }
  return out.sort((a, b) => b.main - a.main || b.at - a.at);
}

// The space showing a checkout: its first terminal is in it (the deepest checkout wins).
function spaceOf(path, all, on, spaceList, paneList) {
  const inside = (p, dir) => p === dir || p.startsWith(dir + "/");
  return spaceList.find((s) => (s.machine ?? null) === (on ?? null) && (() => {
    const at = place(s, paneList)?.replace(/\\/g, "/");
    if (!at || !inside(at, path)) return false;
    return !all.some((c) => c.path !== path && c.path.length > path.length && inside(at, c.path));
  })());
}

// A repo's setup or archive script: conductr-settings' override, else the checkout's settings.toml. "" or null: none.
async function script(kind, repo, checkout, on) {
  const key = repoKey(on, repo.common);
  const override = shared("conductr-settings.scripts")?.[key]?.[kind];
  if (override !== undefined) return override.trim() || null;
  const text = await readTextFile(`${checkout}/.conductor/settings.toml`, { on }).catch(() => null);
  return repoScripts(text)[kind]?.trim() || null;
}

// sh -c argv for a script, with HERDR_ROOT_PATH and HERDR_WORKSPACE_PATH unless already set.
const scriptArgs = (text, root, workspace) =>
  ["-c", `export HERDR_ROOT_PATH="\${HERDR_ROOT_PATH:-$1}" HERDR_WORKSPACE_PATH="\${HERDR_WORKSPACE_PATH:-$2}"\n${text}`, "sh", root, workspace];

// The same sh argv run through the person's interactive login shell, which is where version
// managers (asdf, mise) put their shims on PATH; a setup script gets that from its tab.
// Shells without sh syntax (fish) keep plain sh.
const interactive = ([, text, ...rest]) =>
  ["-c", 'case "$SHELL" in *zsh|*bash) exec "$SHELL" -lic "$@";; esac; exec sh -c "$@"', "sh", text, ...rest];

async function git(cwd, args, on, timeout) {
  const r = await exec("git", args, { cwd, on, ...(timeout === undefined ? {} : { timeout }) });
  return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? r.stdout ?? "").trim() };
}

// The submodule repos git keeps for a checkout (nested ones too, checked out
// or not): { name, dir, pinned }. `config` is the args that read its
// .gitmodules; `pinned` is the commit its parent records ("" if none).
async function modules(gitDir, config, on, out = [], parent = "") {
  const keys = await git(gitDir, ["--git-dir", gitDir, "config", ...config, "-z", "--get-regexp", "^submodule\\..*\\.path$"], on);
  if (!keys.ok) return out; // no .gitmodules, or no submodules in it
  // -z: "key\nvalue" records ended by NUL, so names and paths may hold spaces.
  for (const record of keys.out.split("\0").filter(Boolean)) {
    const at = record.indexOf("\n");
    const name = record.slice("submodule.".length, at - ".path".length);
    const dir = `${gitDir}/modules/${name}`;
    if (!(await git(gitDir, ["--git-dir", dir, "rev-parse", "--git-dir"], on)).ok) continue; // never checked out
    const pinned = await git(gitDir, ["--git-dir", gitDir, "rev-parse", `HEAD:${record.slice(at + 1)}`], on);
    // Names are only unique within their parent: nested ones carry its name.
    out.push({ name: parent + name, dir, pinned: pinned.ok ? pinned.out : "" });
    if ((await git(gitDir, ["--git-dir", dir, "cat-file", "-e", "HEAD:.gitmodules"], on)).ok) await modules(dir, ["--blob", "HEAD:.gitmodules"], on, out, `${parent + name}/`);
  }
  return out;
}

// The worktree's submodules, and the names of those with commits that exist
// nowhere else: not on a remote, and not the commit the parent pins (git
// fetches that by hash, so it is often on no remote branch here).
async function submodules(top, on) {
  const gitDir = await git(top, ["rev-parse", "--absolute-git-dir"], on);
  if (!gitDir.ok) throw new Error(gitDir.err || "git rev-parse failed.");
  const mods = await modules(gitDir.out, ["--file", `${top}/.gitmodules`], on);
  const unpushed = [];
  for (const m of mods) {
    const local = await git(gitDir.out, ["--git-dir", m.dir, "rev-list", "-n1", "--all", "--not", "--remotes", ...(m.pinned ? [m.pinned] : [])], on);
    if (!local.ok) throw new Error(local.err || `Couldn't check submodule ${m.name}.`);
    if (local.out) unpushed.push(m.name);
  }
  return { mods, unpushed };
}

// The repo a folder belongs to: its main checkout and name, and whether
// the folder is itself a linked worktree. null outside git.
async function repoOf(folder, on) {
  const top = await git(folder, ["rev-parse", "--show-toplevel"], on);
  const common = await git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"], on);
  if (!top.ok || !common.ok) return null;
  const main = common.out.endsWith("/.git") ? common.out.slice(0, -5) : common.out;
  return { top: top.out, main, common: common.out, name: main.split("/").pop(), linked: main !== top.out };
}

export default class Worktree extends View {
  init(_props, cx) {
    this.on = this.space()?.machine;
    this.userHome = this.on ? null : home();
    this.opening = props()?.action === "open";
    this.text = props()?.branch ?? "";
    this.list = undefined; // open: the checkouts, once read
    this.at = 0;
    this.input = InputState.new({ value: this.text, placeholder: this.opening ? "filter worktrees" : "branch name" });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); this.error = ""; this.at = 0; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.go(cx));
    this.inputFocused = true;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.handle = cx.focus_handle();
    this.quiet = Boolean(props()?.quiet);
    if (!this.quiet) {
      this.handle.focus(); // the root is mounted from the first frame: keep the keyboard here while loading
      if (props()?.action !== "remove") this.input.focus();
    }
    this.busy = false;
    this.error = "";
    this.repo = undefined; // undefined: looking, null: not in git
    this.dirty = false;
    this.unpushed = [];
    cx.spawn(async (cx) => {
      try {
        if (props()?.spaces) { this.repo = {}; return cx.notify(); } // each quiet copy looks its own repo up
        if (this.on) {
          let result;
          try { result = await exec("sh", ["-c", 'printf %s "$HOME"'], { on: this.on }); } catch {}
          if (!result || result.code !== 0 || !result.stdout.trim()) result = await exec("powershell.exe", ["-NoProfile", "-Command", "[Console]::Write($HOME)"], { on: this.on });
          if (result.code !== 0 || !result.stdout.trim()) throw new Error("Could not find the remote home folder.");
          this.userHome = result.stdout.trim().replace(/\\/g, "/");
        }
        if (!this.opening && props()?.action !== "remove") this.root = await root(this.userHome);
        this.folder = props()?.folder || place(this.space()) || this.userHome;
        // The repo is set last: Enter does nothing until the warnings it consents to are known.
        const repo = await repoOf(this.folder, this.on);
        if (repo && props().action === "remove") {
          if (!this.quiet) {
            this.dirty = (await git(repo.top, ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"], this.on)).out !== "";
            this.unpushed = (await submodules(repo.top, this.on)).unpushed;
          }
          if (props().deleteBranch) this.branch = (await git(repo.top, ["branch", "--show-current"], this.on)).out || null;
        }
        if (repo && this.opening) this.list = await checkouts(repo, this.on);
        this.repo = repo;
        cx.notify();
        // The list (and with it the filter input) only mounts once loading is
        // done, so the keyboard must move there now — a focus call made while
        // loading lands on nothing and the dialog stays keyboard-dead.
        if (!this.quiet) {
          this.handle.focus();
          if (props().action !== "remove") cx.timer.after(100, () => this.input.focus());
        }
        if (this.quiet || props().branch) await this.work(cx);
      } catch (error) { this.repo = null; this.error = String(error); cx.notify(); }
      if (this.quiet && (this.error || !this.repo)) {
        this.error ||= `${this.folder} is not in a git repository.`;
        this.fail();
      }
    });
  }

  space() {
    const p = props() ?? {};
    return spaces().find((s) => s.id === p.space) ?? (p.folder ? { folder: p.folder, machine: p.machine ?? null, name: "" } : undefined);
  }

  // Every finish calls this, and Herdr calls it when the window goes (on quit too).
  close() {
    if (queue.includes(props()?.space) && this.quiet) queue.splice(queue.indexOf(props().space), 1); // also when the window goes mid-removal
    if (this.quiet) setShared("conductr-worktree.done", { overlay: props().overlay, error: this.error });
    if (this.quiet && props().action === "remove") {
      const { [props().space]: _done, ...rest } = shared(REMOVING) ?? {};
      setShared(REMOVING, rest);
    }
    closeOverlay(props().overlay);
  }

  fail() {
    notify({ title: props().action === "remove" ? "Couldn't remove the worktree" : "Couldn't create the worktree", body: this.error, level: "error" });
    this.close();
  }

  go(cx) {
    if (this.busy || !this.repo) return;
    cx.spawn(async (cx) => this.work(cx));
  }

  async work(cx) {
    if (this.busy || !this.repo) return;
    this.cx = cx;
    this.busy = true;
    this.error = "";
    cx.notify();
    try { this.error = props().action === "remove" ? await this.remove() : await this.create(); }
    catch (error) { this.error = String(error); }
    this.busy = false;
    if (this.quiet && this.error) this.fail();
    else if (!this.error) this.close();
    cx.notify();
  }

  async create() {
    const branch = this.text.trim();
    if (!branch) return "Type a branch name.";
    const path = `${this.root}/${this.repo.name}/${slug(branch)}`;
    const exists = (await git(this.repo.main, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], this.on)).ok;
    const add = exists ? ["worktree", "add", path, branch] : ["worktree", "add", "-b", branch, path, "HEAD"];
    const r = await git(this.repo.top, add, this.on, 600_000);
    if (!r.ok) return r.err || "git worktree add failed.";
    const p = props();
    // Leave spaces unnamed so they follow the checkout folder and nest under the repo.
    run("space.new", { folder: path, machine: this.on ?? "", tab: p.tab, argv: p.argv, task: p.task });
    const setup = await script("setup", this.repo, path, this.on);
    if (setup) await this.runSetup(setup, path);
    return "";
  }

  // A Setup tab in the new space; its shell stays open after the script. The space shows up a moment later.
  async runSetup(setup, path) {
    for (let tries = 0; tries < 30; tries++) {
      const space = spaces().find((s) => s.folder === path && (s.machine ?? null) === (this.on ?? null));
      if (space) return run("tab.new", { space: space.id, name: "Setup", argv: ["sh", ...scriptArgs(setup, this.repo.main, path)] });
      await new Promise((resolve) => this.cx.timer.after(100, () => resolve()));
    }
  }

  shown() {
    const f = this.text.trim().toLowerCase();
    return (this.list ?? []).filter((c) => !f || `${c.branch ?? ""} ${c.path}`.toLowerCase().includes(f));
  }

  open(c) {
    if (!c) return;
    this.close();
    const s = spaceOf(c.path, this.list, this.on, spaces(), panes());
    if (s) run("space.select", { id: s.id });
    else run("space.new", { folder: c.path, machine: this.on ?? "" });
  }

  // The dialog checks, then hands off to a quiet copy (see the top).
  async remove() {
    if (this.quiet) return this.removeNow();
    if (props().spaces) return this.removeMany();
    const s = this.space();
    const status = await git(this.repo.top, ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"], this.on);
    if (!status.ok) return status.err || "git status failed.";
    // git refuses a worktree with submodules unless forced, because their
    // history goes with it. The popup already showed what's at risk; only
    // risk that appeared since it opened gets one more warning.
    const { mods, unpushed } = await submodules(this.repo.top, this.on);
    const changed = (status.out && !this.dirty) || unpushed.some((name) => !this.unpushed.includes(name));
    this.dirty ||= status.out !== "";
    this.unpushed = [...new Set([...this.unpushed, ...unpushed])];
    if (changed) return "It changed since this opened. Enter again removes it anyway.";
    setShared(REMOVING, { ...shared(REMOVING), [s.id]: Date.now() });
    openOverlay({ mod: "conductr-worktree", kind: "window", frame: "none", width: 2, height: 2, at: { x: 0, y: 0 }, // up to 1 is a share of the window
      props: { space: s.id, action: "remove", deleteBranch: props().deleteBranch, force: this.dirty || mods.length > 0, quiet: true } });
    if (s.active) run("space.next");
    return "";
  }

  removeMany() {
    const ids = props().spaces.filter((id) => spaces().some((s) => s.id === id));
    setShared(REMOVING, { ...shared(REMOVING), ...Object.fromEntries(ids.map((id) => [id, Date.now()])) });
    for (const id of ids) openOverlay({ mod: "conductr-worktree", kind: "window", frame: "none", width: 2, height: 2, at: { x: 0, y: 0 },
      props: { space: id, action: "remove", deleteBranch: props().deleteBranch, quiet: true } });
    const stays = spaces().find((s) => !ids.includes(s.id));
    if (stays && ids.includes(spaces().find((s) => s.active)?.id)) run("space.select", { id: stays.id });
    return "";
  }

  async removeNow() {
    const id = props().space;
    queue.push(id);
    // Polled: a copy that awaits a promise another copy settles never wakes.
    while (queue[0] !== id) await new Promise((resolve) => this.cx.timer.after(500, () => resolve()));
    setShared(REMOVING, { ...shared(REMOVING), [id]: Date.now() }); // the row's cover lasts from its turn, not from when it was queued
    const name = this.space()?.name || this.repo.top.split("/").pop();
    const archive = await script("archive", this.repo, this.repo.top, this.on);
    if (archive) {
      const r = await exec("sh", interactive(scriptArgs(archive, this.repo.main, this.repo.top)), { cwd: this.repo.top, on: this.on, timeout: 600_000 }).catch((error) => ({ code: 1, stderr: String(error) }));
      if (r.code !== 0) return `The archive script failed: ${((r.stderr || r.stdout) ?? "").trim().split("\n").slice(-3).join(" ")} The worktree is kept.`;
    }
    // A shell sitting in the folder keeps it busy on Windows, so close terminals first there.
    // Elsewhere the space stays (shown as removing) until the checkout is gone.
    const closeSpace = () => spaces().some((s) => s.id === id) && run("space.close", { id, confirmed: true });
    const windows = /^[A-Za-z]:[\\/]/.test(this.repo.top);
    if (windows) closeSpace();
    const r = await git(this.repo.main, ["worktree", "remove", ...(props().force ? ["--force"] : []), this.repo.top], this.on, 600_000);
    if (!r.ok) return r.err || "git worktree remove failed.";
    closeSpace();
    notify({ title: `Removed worktree ${name}`, level: "success" });
    if (!props().deleteBranch || !this.branch) return "";
    const b = await git(this.repo.main, ["branch", "-D", this.branch], this.on);
    if (!b.ok) notify({ title: `Couldn't delete branch ${this.branch}`, body: b.err, level: "error" });
    return "";
  }

  key(e, cx) {
    if (e.key === "escape") return this.close();
    if (this.opening) {
      const n = this.shown().length;
      if (e.key === "enter") this.open(this.shown()[this.at]);
      else if ((e.key === "down" || e.key === "up") && n) this.at = (this.at + (e.key === "down" ? 1 : n - 1)) % n;
      else return;
      cx.stop_propagation();
      return cx.notify();
    }
    if (e.key === "enter" && props()?.action === "remove") return this.go(cx);
  }

  renderOpen(t) {
    const r = this.repo;
    const rows = this.shown();
    const all = this.list ?? [];
    const spaceList = spaces();
    const paneList = panes();
    const row = (c, i) => {
      const on = i === this.at;
      const there = spaceOf(c.path, all, this.on, spaceList, paneList);
      return v_flex()
        .id(`wt-${i}`)
        .flex_none()
        .h(44)
        .px(10)
        .justify_center()
        .rounded(7)
        .cursor_pointer()
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click(() => this.open(c))
        .child(
          h_flex()
            .gap(8)
            .items_center()
            .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(c.branch ?? "detached"))
            .when(c.main, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("main checkout")))
            .when(Boolean(there), (el) => el.child(div().flex_none().text_size(11).text_color(t.accent).child("open")))
            .when(!there && c.at > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(ago(c.at)))),
        )
        .child(div().truncate().text_size(11.5).text_color(t.dim).child(tilde(c.path, this.userHome ?? "")));
    };
    const count = rows.length === all.length ? `${all.length} checkouts` : `${rows.length}/${all.length} checkouts`;
    return v_flex()
      .id("worktree")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().child(div().flex_1().font_semibold().text_color(t.foreground).child(`Open worktree${r ? ` of ${r.name}` : ""}`)).child(div().text_size(11).text_color(t.dim).child(r ? count : "")))
      .when(r === undefined || (r && this.list === undefined), (el) => el.child(div().text_color(t.muted).child("\u2026")))
      .when(r === null, (el) => el.child(div().text_color(t.muted).child(`${this.folder ? tilde(this.folder, this.userHome ?? "") : "This folder"} is not in a git repository.`)))
      .when(Boolean(r && this.list), (el) =>
        el
          .child(Input.new(this.input).h(32).px(10).items_center().rounded(6).border(1).border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_color(t.foreground))
          .child(
            div()
              .relative()
              .flex_1()
              .min_h(0)
              .child(
                v_flex()
                  .id("wt-list")
                  .size_full()
                  .overflow_y_scroll()
                  .children(rows.map(row))
                  .when(rows.length === 0, (el) => el.child(div().p(10).text_color(t.dim).child("No matching worktrees."))),
              )
              .child(Scrollbar.vertical("wt-list").absolute().inset_0()),
          ),
      )
      .child(h_flex().justify_end().text_size(11).text_color(t.dim).child("\u2191\u2193 choose \u00b7 \u21b5 open \u00b7 esc close"));
  }

  render(cx) {
    if (this.quiet) return div();
    const t = theme();
    if (this.opening) return this.renderOpen(t);
    const remove = props()?.action === "remove";
    const s = this.space();
    const r = this.repo;
    const dropBranch = remove && props()?.deleteBranch;
    const many = remove && props()?.spaces;
    const title = many ? `Remove ${many.length} worktrees${dropBranch ? " and their branches" : ""}?` : remove ? `Remove worktree ${s?.name ?? ""}${dropBranch ? " and its branch" : ""}?` : `New worktree${r ? ` of ${r.name}` : ""}`;
    const detail =
      many
        ? `Closes their spaces and deletes their checkouts, one after the other. ${dropBranch ? "Their local branches are deleted too." : "The branches stay."} A worktree with uncommitted or untracked files is kept.`
        : r === undefined
        ? "…"
        : r === null
          ? `${this.folder ? tilde(this.folder, this.userHome) : "This folder"} is not in a git repository.`
          : remove
            ? !r.linked
              ? "This is the repository's main checkout, not a worktree."
              : dropBranch
                ? `Closes the space, deletes ${tilde(r.top, this.userHome)} and deletes the local branch ${this.branch ?? "(detached: none)"}.`
                : `Closes the space and deletes ${tilde(r.top, this.userHome)}. The branch stays.`
            : `A new space on a checkout in ${tilde(this.root, this.userHome)}/${r.name}/. A branch that exists is checked out; a new one starts from here.`;
    const blocked = !r || (remove && !many && !r.linked);
    // Same look as conductr-confirm's buttons; the hint is the key that does the same.
    const hint = (key) => div().text_size(12).opacity(0.7).child(key);
    const button = (id, children, bg, fg, border, onClick) =>
      h_flex().id(id).h(32).px(12).gap(6).items_center().rounded(8).border_1().border_color(border).bg(bg).text_color(fg).text_size(13)
        .when(!this.busy, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick))
        .when(this.busy, (el) => el.opacity(0.6))
        .children(children);
    return v_flex()
      .id("worktree")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .child(div().font_semibold().text_color(t.foreground).child(title))
      .child(div().text_color(t.muted).child(detail))
      .when(remove && this.dirty, (el) => el.child(div().text_color(t.blocked).child("It has uncommitted changes: they will be lost.")))
      .when(remove && this.unpushed.length > 0, (el) => el.child(div().text_color(t.blocked).child(`Submodule ${this.unpushed.join(", ")} has commits that aren't pushed anywhere: they will be lost.`)))
      .when(!remove && !blocked, (el) =>
        el.child(
          Input.new(this.input)
            .h(32)
            .px(10)
            .items_center()
            .rounded(6)
            .border(1)
            .border_color(this.inputFocused ? t.accent : t.input)
            .bg(t.background)
            .text_color(t.foreground),
        ),
      )
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .child(div().flex_1())
      .child(
        h_flex()
          .justify_end()
          .gap(8)
          .child(button("no", [blocked ? "Close" : "Cancel", hint("esc")], t.background, t.foreground, t.input, () => this.close()))
          .when(!blocked, (el) => el.child(button("yes",
            [...(this.busy ? [div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)] : []), this.busy ? "Working…" : remove ? "Remove" : "Create", hint("↵")],
            remove ? t.ansi1 : t.solid, remove ? "#ffffff" : t.solid_foreground, remove ? t.ansi1 : t.solid, (_e, cx) => this.go(cx)))),
      );
  }
}
