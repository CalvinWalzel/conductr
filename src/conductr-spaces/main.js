// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Each space's
// tabs are listed under it with their agent's session summary and status. Click to
// fold it, right-click for its menu, drag to reorder.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, terminals, focused, run as herdrRun, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, pickFolder, readTextFile, notify } from "herdr";
import { repoKey } from "../shared/repo-key.js";
import { jobs, checkCounts, reviewers, reviewing, summary, repoOf } from "./prs.js";
import { issueKey, rowLabel } from "../shared/issue.js";
import { stackRows } from "../shared/stack.js";
import { DIRECTORY, CHANGED, ERROR, linearKey, directory, issues } from "../shared/linear.js";

const PICK_FOLDER = "conductr-menu.pick-folder";
// Spaces whose worktree conductr-worktree is removing: { [spaceId]: startedAtMs }.
const REMOVING = "conductr-worktree.removing";
// ponytail: the age limit clears an entry that a crash left behind (the archive and remove each time out at 10 min).
const removing = (id) => Date.now() - (shared(REMOVING)?.[id] ?? 0) < 30 * 60_000;
// The main area's stack: the tab ("main") or conductr-chat's Create screen ("create").
const MAIN_STACK = "main-stack";
const creating = () => find(layout(), MAIN_STACK)?.active === "create";
// Going to a space, tab or pane, or making a space, leaves the Create screen for the tab.
function run(command, args) {
  if (/^(space\.(select|new)|tab\.select|pane\.focus)$/.test(command) && creating()) herdrRun("layout.select", { stack: MAIN_STACK, child: "main" });
  return herdrRun(command, args);
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
// Space, worktree and tab rows share one height; sub-agent rows are a little shorter.
const ROW = 36, SUB_ROW = 30, FONT = 12.5;
const rowHeight = () => ROW;
const RAIL_CELL = 32;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// A saved value, or `fallback` when it is missing or damaged.
function stored(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

// A terminal title without its status glyph (a spinner, "[ ! ] "); a leading bracket or quote stays,
// and so does a path's ~ or /, which the callers test for.
const summaryOf = (title) => (title ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}~/]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// A tab's lead pane (its agent, else its first terminal) and label: a name someone gave it,
// else the agent's session summary (the terminal title behind a status glyph), else its number.
// Shells set a path or user@host as their title, which isn't a summary.
function tabLabel(tab, ps) {
  const lead = ps.find((p) => p.tab === tab.id && p.program?.agent) ?? ps.find((p) => p.tab === tab.id);
  const program = lead?.program;
  const summary = summaryOf(lead?.title);
  const telling = summary && !/^[~/]/.test(summary) && !summary.includes("@") &&
    ![program?.name?.toLowerCase(), program?.key].includes(summary.toLowerCase());
  return { lead, program, name: !tab.named && telling ? summary : tab.name };
}

// A pane's label in a split tab: a mod pane's name; a shell's folder (its title is a path,
// user@host or, at first, its address); else the agent's session summary, else the program's name.
function paneLabel(p) {
  const given = shared("conductr-spaces.pane-names")?.[p.pane];
  if (given) return given;
  // A viewer pane is named after the file it shows.
  const viewed = p.mod === "conductr-viewer" ? shared("conductr-viewer")?.[p.tab]?.file : null;
  if (viewed) return viewed.split("/").pop();
  if (!p.terminal) return p.title || p.mod;
  if (p.program?.shell) return p.cwd ? base(p.cwd) || "/" : "Shell";
  const summary = summaryOf(p.title);
  const telling = summary && summary !== p.terminal && !/^[~/]/.test(summary) && !summary.includes("@") &&
    ![p.program?.name?.toLowerCase(), p.program?.key].includes(summary.toLowerCase());
  return telling ? summary : (p.program?.name ?? "Terminal");
}

// One tree level: where a worktree's branch icon sits under its repo's space.
const INDENT = 22;
const indentOf = (level) => 8 + level * INDENT;

// Tab ids marked unread from the tab menu (conductr-menu writes it too).
const UNREAD = "conductr-spaces.unread";
const PR_EVERY = 60000;

// The store of the shown spaces' stacks, for the right panel's stack list and tabs (shared/stack-list.js) and
// conductr-tabs' header: space id -> { branch, title, rows, prs }. `rows` is the checked-out branch's stack, top
// first (shared/stack.js), read from git and Graphite's files alone; `prs` is absent until GitHub has answered,
// then the branch's PR and those of its stack, top first. Each PR:
// { number, title, url, state, isDraft, mergeable, reviewDecision, base, branch, current, checks: { failing, pending },
// jobs, tree, reviewing, summary } (prs.js makes the last four; tree.unknown: its threads couldn't be asked for). Only this mod asks GitHub; a space keeps
// what it last showed until it is shown again.
const STACKS = "conductr-spaces.stacks";
// Set to the time by a reader (the stack list's refresh) to have the shown space asked again now.
const REFRESH = "conductr-spaces.refresh";
// Set by a reader (the stack list's double-click, conductr-menu's Check out) to have a branch of a space's
// stack checked out: { space, branch, at, confirmed }.
const CHECKOUT = "conductr-spaces.checkout";
const STACK_FIELDS = "number,title,url,state,isDraft,mergeable,reviewDecision,baseRefName,statusCheckRollup";
// Only the start of each thread's first comment: a title is all that's shown, and CodeRabbit's bodies are long.
const THREADS = ".data.repository | map_values(.reviewThreads.nodes | map({id, isResolved, isOutdated, path, line} + (.comments.nodes[0] | {login: .author.login, url, body: .body[0:1000]})))";
// Linear's issues of every row's branch and of the shown stack, for the row names here and conductr-issue:
// key -> { title, url, description, state, assignee, project, labels } (shared/linear.js). Only this mod asks Linear.
const ISSUES = "conductr-spaces.issues";
// Space id -> the issue it was made for: an issue's last source (shared/issue.js). Nothing writes it yet.
const STORED = "conductr-issue.stored";
const ISSUES_EVERY = 5 * 60000;
const BRANCH_PREFIX = "conductr-settings.branch-prefix";
const mainBranches = () => new Set(shared("conductr-settings.main-branches") ?? ["main", "master", "main-dev"]);

// What a PR needs next, with the same rules and colors as conductr-tabs' PR header (less its
// uncommitted changes, which only the shown space knows). Open PRs without checks yet stay plain.
function prLook(pr, t) {
  if (pr.state === "MERGED") return { icon: "pr-merged", label: "merged", color: MARK.ansi5 };
  if (pr.state === "CLOSED") return { icon: "pr-closed", label: "closed", color: t.muted };
  const icon = pr.isDraft ? "pr-draft" : "pr-open";
  if (!pr.checks) return { icon, label: pr.isDraft ? "draft" : "open", color: pr.isDraft ? t.dim : MARK.ansi2 };
  const { failing, pending } = pr.checks;
  if (pr.mergeable === "CONFLICTING") return { icon, label: "merge conflicts", color: MARK.ansi1 };
  if (failing) return { icon, label: `${failing} failing`, color: MARK.ansi1 };
  if (pending) return { icon, label: `${pending} pending`, color: MARK.ansi3 };
  if (pr.isDraft) return { icon, label: "draft", color: t.dim };
  if (pr.reviewDecision === "CHANGES_REQUESTED") return { icon, label: "changes requested", color: MARK.ansi1 };
  if (pr.reviewDecision === "REVIEW_REQUIRED") return { icon, label: "waiting for review", color: MARK.ansi4 };
  return { icon, label: "ready to merge", color: MARK.ansi2 };
}

// "project" (spaces with their tabs) or "status" (one row per space under its status); conductr-menu sets it.
const GROUP = "conductr-spaces.group";
// Space id -> { status, pr }. Set by hand from conductr-menu's Set status; a change of the
// space's PR state moves it.
const STATUS = "conductr-spaces.status";
const STATUSES = [
  { key: "done", label: "Done", color: () => "#c9a48a" },
  { key: "in_review", label: "In review", color: () => MARK.ansi2 },
  { key: "in_progress", label: "In progress", color: (t) => t.ansi3 },
  { key: "backlog", label: "Backlog", color: (t) => t.dim },
  { key: "canceled", label: "Canceled", color: (t) => t.muted },
];
const FROM_PR = { OPEN: "in_review", MERGED: "done", CLOSED: "canceled" }; // no PR or a draft: in progress
// Space ids in the order dragged within their status; spaces not in it follow, in space order.
const STATUS_ORDER = "conductr-spaces.status-order";
const statusOf = (id) => shared(STATUS)?.[id]?.status ?? "in_progress";

// VS Code style indent guides: one line per ancestor level, through the middle of that
// level's icon (a space's 18px avatar, else a 13px icon). Rows touch, so lines join up.
function guides(level, t, first = 0) {
  return Array.from({ length: level }, (_, i) => i).filter((i) => i >= first).map((i) =>
    div().absolute().top(0).bottom(0).w(1).left(i === 0 ? 16.5 : indentOf(i) + 6).bg(t.border));
}

function programIcon(program, t) {
  return program.tint ? svg(program.icon).size(13).flex_none().text_color(t.dim) : image(program.icon).size(13).flex_none();
}

// A row's leading icon: a spinner while its agent works, else the program's icon.
function leadIcon(status, program, t) {
  if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(13).flex_none().text_color(t.working).spin(900);
  return program?.icon ? programIcon(program, t) : div().w(13).flex_none();
}


// A row's selected or hover background, inset so rows show a gap between them while the
// rows themselves still touch (the guide lines stay unbroken). Added as a row's first child.
const GAP = 3;
function highlight(color) {
  return div().absolute().top(GAP).bottom(GAP).left(0).right(0).rounded(7).bg(color);
}

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class Spaces extends View {
  init(_props, cx) {
    this.askedAt = shared(PICK_FOLDER)?.at; // the last Open project already answered
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.scroll = ScrollHandle.new(); // the list's position: the active row is brought into view through it
    this.activeAt = -1; // the active row's place among the list's children, -1 when not drawn
    this.selected = new Set(); // space ids picked with shift-click, for the menu's Remove worktrees
    this.anchor = null; // the first one shift-clicked: a range runs from it
    this.order = []; // the space rows drawn, top to bottom
    this.browsing = false; // the list was scrolled by hand since the active row last changed
    this.marks = {}; // see mark()
    this.machines = [];
    this.summaries = stored("tabs.summaries", {}); // see tabRow()
    this.reconnecting = stored("machines.reconnecting", {});
    if (typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
    for (const state of Object.values(this.reconnecting)) if (state && typeof state === "object") state.busy = false;
    const set = (key) => { const list = stored(key, []); return new Set(Array.isArray(list) ? list : []); };
    this.folded = set("machines.folded");
    this.foldedStatuses = set("status.folded");
    // Spaces folded in either view (their tabs hidden, and a main checkout's worktrees in the project
    // view) and split tabs folded (their panes hidden), by id.
    this.foldedSpaces = set("spaces.folded");
    this.prs = {}; // repo -> branch -> { number, title, state, isDraft, url }: your PRs, newest per branch
    this.linear = undefined; // the Linear API key: undefined until read, null without one
    this.linearAt = 0; // when Linear was last asked
    this.linearWait = 0; // how long to leave it alone after that: longer after a failure
    this.prAt = 0; // when PRs were last asked for
    this.prRepos = ""; // the repos asked for then
    this.checkoutAt = shared(CHECKOUT)?.at; // the last checkout asked for: one from before this start is not run again
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Refresh only when the refs could have changed (see `due`). Behind other windows, every 2 s.
    this.ticked = 0;
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    if (!window()?.active && now - this.ticked < 2000) return;
    this.ticked = now;
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const ps = panes();
    const due = this.due(now, sp, ps);
    if (due.size) this.refreshGit(due, cx);
    this.duePrs(now, sp, ps, cx);
    this.dueRows(sp, ps, cx);
    this.dueStack(now, sp, ps, cx);
    this.dueCheckout(sp, ps, cx);
    this.dueIssues(now, sp, ps, cx);
    this.syncStatus(sp, ps);
    this.shareCurrent(sp, ps);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // The shown space for conductr-tabs' header: its avatar's space (a worktree shows its main
  // checkout's, as in the status view), its git info, null outside a repo, and for conductr-issue
  // the Linear issue of its branch and of each branch in its stack (`issues`: branch -> key or null).
  shareCurrent(sp, ps) {
    const space = sp.find((s) => s.active);
    const g = space && this.git[where(space, ps)];
    const owner = g?.linked && sp.find((s) => { const o = this.git[where(s, ps)]; return o && !o.linked && o.repo === g.repo; });
    const current = space ? { space: space.id, name: space.name, avatar: { id: (owner || space).id, name: (owner || space).name }, git: g ?? null, issues: g ? this.stackIssues(space, g) : {} } : null;
    const text = JSON.stringify(current);
    if (text === this.shared) return;
    this.shared = text;
    setShared("conductr-spaces.current", current);
  }

  // Your PRs, one `gh pr list` per repo a space is in: when that set of repos
  // changes, else every PR_EVERY while the window is in front, or sooner when nudged.
  duePrs(now, sp, ps, cx) {
    // Coming back to the window or going to another space asks again, at most every 5 seconds.
    const active = Boolean(window()?.active), space = sp.find((s) => s.active)?.id;
    if ((active && !this.wasActive) || space !== this.prSpace) this.prNudged = this.stackNudged = true;
    this.wasActive = active;
    this.prSpace = space;
    if (this.prBusy) return;
    const repos = {};
    for (const s of sp) {
      const g = this.git[where(s, ps)];
      if (g) repos[g.repo] ??= { cwd: place(s, ps), on: s.machine };
    }
    const key = JSON.stringify(Object.keys(repos).sort());
    if (key === this.prRepos && !(active && now - this.prAt > (this.prNudged ? 5000 : PR_EVERY))) return;
    this.prNudged = false;
    this.prRepos = key;
    this.prAt = now;
    this.prBusy = true;
    cx.spawn(async (cx) => {
      await Promise.all(Object.entries(repos).map(async ([repo, { cwd, on }]) => {
        try {
          // Checks only for open PRs: a rollup per merged PR would make the list far heavier.
          const [r, open] = await Promise.all([
            exec("gh", ["pr", "list", "--state", "all", "--author", "@me", "--limit", "100", "--json", "number,title,headRefName,state,isDraft,url"], { cwd, on, timeout: 20000 }),
            exec("gh", ["pr", "list", "--state", "open", "--author", "@me", "--limit", "50", "--json", "number,mergeable,reviewDecision,statusCheckRollup"], { cwd, on, timeout: 20000 }).catch(() => null),
          ]);
          if (r.code !== 0) return;
          const details = {};
          if (open?.code === 0) for (const pr of JSON.parse(open.stdout)) details[pr.number] = { mergeable: pr.mergeable, reviewDecision: pr.reviewDecision, checks: checkCounts(jobs(pr.statusCheckRollup)) };
          const byBranch = {};
          for (const pr of JSON.parse(r.stdout)) byBranch[pr.headRefName] ??= { ...pr, ...details[pr.number] };
          this.prs[repo] = byBranch;
        } catch {} // gh missing, logged out or the machine away: keep what it showed.
      }));
      this.prBusy = false;
      cx.notify();
    });
  }

  // A branch's Linear issue, null without one. `g`: its place's git info.
  issueOf(g, branch, space) {
    return issueKey({ override: g.links?.[branch], branch, title: this.prs[g.repo]?.[branch]?.title, stored: shared(STORED)?.[space] }, shared(DIRECTORY)?.teams);
  }

  // The shown space's branch and those of its stack, each with its issue. A stack PR's own title
  // counts before one of your PRs on the same branch: a coworker's PR is in the stack only.
  stackIssues(space, g) {
    const out = g.branch === "(detached)" ? {} : { [g.branch]: this.issueOf(g, g.branch, space.id) };
    const stack = shared(STACKS)?.[space.id];
    for (const row of stack?.rows ?? []) if (!row.trunk) out[row.name] ??= issueKey({ override: g.links?.[row.name], branch: row.name }, shared(DIRECTORY)?.teams);
    for (const pr of stack?.prs ?? []) {
      out[pr.branch] = issueKey({ override: g.links?.[pr.branch], branch: pr.branch, title: pr.title }, shared(DIRECTORY)?.teams) ?? out[pr.branch] ?? null;
    }
    return out;
  }

  // A worktree's row is named after its branch: the issue's key and title, else its PR's title, else
  // the branch's own words. A name given by hand stays, and a main checkout keeps its repo's.
  label(w, g) {
    if (!g?.linked || w.named || g.branch === "(detached)") return w.name;
    const key = this.issueOf(g, g.branch, w.id);
    return rowLabel({ key, issueTitle: shared(ISSUES)?.[key]?.title, prTitle: this.prs[g.repo]?.[g.branch]?.title, branch: g.branch, prefix: shared(BRANCH_PREFIX) ?? "" });
  }

  // Linear, with the key conductr-settings saved: the workspace's team keys once a day, and the issues of
  // every row's branch and of the shown stack when that set changes, every ISSUES_EVERY while the
  // window is in front, and when nudged (the key changed, REFRESH).
  dueIssues(now, sp, ps, cx) {
    if (this.linearBusy) return;
    const changed = shared(CHANGED) ?? 0, refresh = shared(REFRESH) ?? 0, known = shared(DIRECTORY);
    const nudged = changed !== this.linearChanged || refresh !== this.linearRefresh;
    const keys = new Set();
    for (const s of sp) {
      const g = this.git[where(s, ps)];
      if (!g) continue;
      if (s.active) for (const key of Object.values(this.stackIssues(s, g))) keys.add(key);
      else if (g.branch !== "(detached)") keys.add(this.issueOf(g, g.branch, s.id));
    }
    keys.delete(null);
    const wanted = [...keys].sort(), asked = JSON.stringify(wanted);
    const old = !known || now - known.at > 24 * 3600_000;
    const due = this.linear === undefined || (this.linear && (old || asked !== this.linearAsked || (window()?.active && now - this.linearAt > ISSUES_EVERY)));
    if (!nudged && (!due || now - this.linearAt < this.linearWait)) return;
    const reread = this.linear === undefined || changed !== this.linearChanged;
    this.linearChanged = changed;
    this.linearRefresh = refresh;
    this.linearAt = now;
    this.linearBusy = true;
    const share = (key, value) => { if (JSON.stringify(shared(key) ?? null) !== JSON.stringify(value)) setShared(key, value); };
    cx.spawn(async (cx) => {
      try {
        if (reread) this.linear = await linearKey();
        if (!this.linear) {
          share(DIRECTORY, null);
          share(ISSUES, null);
        } else {
          if (old || reread) share(DIRECTORY, await directory(this.linear));
          // An issue Linear doesn't have is kept as { missing: true }, so conductr-issue can say so.
          share(ISSUES, { ...Object.fromEntries(wanted.map((key) => [key, { missing: true }])), ...await issues(this.linear, wanted) });
          this.linearAsked = asked;
        }
        this.linearWait = 5000;
        share(ERROR, null);
      } catch (error) {
        this.linearWait = 60000;
        share(ERROR, String(error?.message ?? error));
      }
      this.linearBusy = false;
      cx.notify();
    });
  }

  // The shown space's pull requests in full (STACKS): asked every 20 seconds while checks run or CodeRabbit
  // reviews, else every PR_EVERY, and sooner when nudged: the window is back, another space or branch, REFRESH.
  dueStack(now, sp, ps, cx) {
    const space = sp.find((s) => s.active), place = space && where(space, ps), g = place && this.git[place];
    if (!g || this.stackBusy) return;
    const key = JSON.stringify([space.id, g.repo, g.branch, shared(REFRESH) ?? 0]);
    const every = this.stackNudged ? 5000 : this.stackLive ? 20000 : PR_EVERY;
    if (key === this.stackKey && !(window()?.active && now - this.stackAt > every)) return;
    this.stackNudged = false;
    this.stackKey = key;
    this.stackAt = now;
    this.stackBusy = true;
    cx.spawn(async () => {
      try {
        const prs = await this.loadStack(g, space.machine ?? null, shared(STACKS)?.[space.id]?.prs ?? []);
        this.stackLive = prs.some((pr) => pr.summary.running || pr.summary.pending || pr.reviewing);
        // A checkout while GitHub answered: these PRs are the other branch's.
        if (this.git[place]?.branch === g.branch) this.shareStack(space.id, { branch: g.branch, prs });
      } catch {} // gh missing or logged out, the machine away: keep what it showed.
      this.stackBusy = false;
    });
  }

  // The shown space's stack rows (STACKS' title and rows), read again whenever its place's git was looked at
  // or a reader nudges: a commit, a checkout or a restack moves them, and none of them needs GitHub.
  dueRows(sp, ps, cx) {
    const space = sp.find((s) => s.active), place = space && where(space, ps), g = place && this.git[place];
    if (!g || this.rowsBusy) return;
    const key = JSON.stringify([space.id, g.repo, g.branch, this.checked[place], shared(REFRESH) ?? 0]);
    if (key === this.rowsKey) return;
    this.rowsKey = key;
    this.rowsBusy = true;
    cx.spawn(async () => {
      try {
        const { title, rows } = await this.readStack(g, space.machine ?? null);
        // Another branch's PRs go: until GitHub answers for this one, nobody knows its PRs.
        const other = (shared(STACKS)?.[space.id]?.branch ?? g.branch) !== g.branch;
        this.shareStack(space.id, { branch: g.branch, title, rows, ...(other ? { prs: undefined } : {}) });
      } catch {}
      this.rowsBusy = false;
    });
  }

  // Merges into a space's entry of STACKS as it is at the write: its rows and its PRs come from two tasks.
  shareStack(id, part) {
    const all = shared(STACKS) ?? {}, known = new Set(spaces().map((s) => s.id));
    const next = Object.fromEntries(Object.entries({ ...all, [id]: { ...all[id], ...part } }).filter(([space]) => known.has(space)));
    if (JSON.stringify(next) !== JSON.stringify(all)) setShared(STACKS, next);
  }

  // Checks out a branch of a space's stack (CHECKOUT): `gt checkout` in a Graphite stack, else `git switch`.
  // A branch that another space has checked out (a worktree) is gone to instead. It asks first while an
  // agent works there or the checkout has uncommitted changes: the files change under both.
  dueCheckout(sp, ps, cx) {
    const ask = shared(CHECKOUT);
    if (!ask || ask.at === this.checkoutAt) return;
    this.checkoutAt = ask.at;
    const space = sp.find((s) => s.id === ask.space), place = space && where(space, ps), g = place && this.git[place];
    if (!g || g.branch === ask.branch || Date.now() - ask.at > 5000) return;
    const other = sp.find((s) => { const there = this.git[where(s, ps)]; return there && there.repo === g.repo && there.branch === ask.branch; });
    if (other) return run("space.select", { id: other.id });
    const on = space.machine ?? null, tabs = new Set((space.tabs ?? []).map((tab) => tab.id));
    const working = ps.some((p) => tabs.has(p.tab) && p.status === "working");
    const graphite = shared(STACKS)?.[space.id]?.title === "Graphite";
    cx.spawn(async (cx) => {
      try {
        if (!ask.confirmed) {
          const status = await exec("git", ["--no-optional-locks", "status", "--porcelain"], { cwd: g.top, on });
          const changes = status.stdout.split("\n").filter(Boolean).length;
          if (working || changes) {
            const why = [working && "An agent works in this checkout.", changes && `It has ${changes} uncommitted ${changes === 1 ? "change" : "changes"}.`].filter(Boolean).join(" ");
            return openOverlay({ mod: "conductr-confirm", kind: "dialog", width: 540, height: 190, props: { title: "Check out this branch?", action: "Check out",
              detail: `${why} A checkout of **\`${ask.branch}\`** changes the files in this folder.`, shared: { key: CHECKOUT, value: { ...ask, confirmed: true } } } });
          }
        }
        const done = await exec(graphite ? "gt" : "git", [graphite ? "checkout" : "switch", ask.branch], { cwd: g.top, on, timeout: 60000 });
        if (done.code !== 0) notify({ title: "Checkout failed", body: (done.stderr || done.stdout).trim().slice(-400), level: "error" });
        this.refreshGit([place], cx);
      } catch (error) { notify({ title: "Checkout failed", body: String(error), level: "error" }); }
    });
  }

  // One `gh pr view` per PR of the stack and one GraphQL call for all their review threads.
  // A lookup that fails (offline, rate limit) keeps what `shown` has for that PR.
  async loadStack(g, on, shown) {
    if (g.branch === "(detached)" || mainBranches().has(g.branch)) return [];
    const gh = (args) => exec("gh", args, { cwd: g.top, on, timeout: 20000 }).catch(() => null);
    const { rows, known } = await this.readStack(g, on);
    const stack = rows.filter((row) => known[row.name]).map((row) => ({ number: known[row.name].prNumber, url: known[row.name].url, branch: row.name }));
    // A branch Graphite doesn't track (or hasn't submitted) can still have a PR.
    if (!stack.some((pr) => pr.branch === g.branch)) {
      const own = await gh(["pr", "view", g.branch, "--json", "number,url"]);
      const was = shown.find((pr) => pr.branch === g.branch);
      if (own?.code === 0) stack.unshift({ ...JSON.parse(own.stdout), branch: g.branch });
      else if (was && !/no pull requests found/i.test(own?.stderr ?? "")) stack.unshift({ number: was.number, url: was.url, branch: g.branch });
    }
    if (!stack.length) return [];
    const [owner, name] = repoOf(stack[0].url);
    // ponytail: the first 100 threads of each PR; page them if a PR ever has more.
    const query = `query{repository(owner:"${owner}",name:"${name}"){${stack.map((pr) =>
      `p${pr.number}:pullRequest(number:${pr.number}){reviewThreads(first:100){nodes{id isResolved isOutdated path line comments(first:1){nodes{author{login} url body}}}}}`).join(" ")}}}`;
    const [threads, ...views] = await Promise.all([
      gh(["api", "graphql", "-f", `query=${query}`, "--jq", THREADS]),
      ...stack.map((pr) => gh(["pr", "view", String(pr.number), "--json", STACK_FIELDS])),
    ]);
    const byPr = threads?.code === 0 ? JSON.parse(threads.stdout) : null;
    const prs = stack.map((pr, at) => {
      const was = shown.find((old) => old.number === pr.number);
      if (views[at]?.code !== 0) return was;
      const data = JSON.parse(views[at].stdout), jobList = jobs(data.statusCheckRollup), busy = reviewing(jobList);
      // Threads that couldn't be asked for and were never shown are unknown, not none.
      const tree = byPr ? reviewers(byPr[`p${pr.number}`], busy) : was?.tree ?? { ...reviewers([], busy), unknown: true };
      return { number: data.number, title: data.title, url: data.url, state: data.state, isDraft: data.isDraft, mergeable: data.mergeable,
        reviewDecision: data.reviewDecision, base: data.baseRefName, branch: pr.branch, current: pr.branch === g.branch,
        checks: checkCounts(jobList), jobs: jobList, tree, reviewing: busy, summary: summary(jobList, tree) };
    }).filter(Boolean);
    // `gt sync` deletes a merged or closed branch; its PR stays at the bottom while the rest of its stack shows.
    if (!prs.some((pr) => shown.some((old) => old.number === pr.number))) return prs;
    return [...prs, ...shown.filter((old) => old.state !== "OPEN" && !prs.some((pr) => pr.number === old.number)).map((old) => ({ ...old, current: false }))];
  }

  // A branch's stack (shared/stack.js) and the PRs Graphite knows of, by branch (`known`), in any state.
  // Read from Graphite's files: `gt state` writes under .git, which the repo's watch would see.
  async readStack(g, on) {
    if (g.branch === "(detached)") return { title: "Git", rows: [], known: {} };
    const common = JSON.parse(g.repo)[1];
    const git = (args) => exec("git", ["--no-optional-locks", ...args], { cwd: g.top, on }).catch(() => null);
    const [db, refs, info, config, origin] = await Promise.all([
      exec("sqlite3", ["-readonly", "-json", `file:${encodeURI(common)}/.graphite_metadata.db?immutable=1`,
        "select branch_name name, parent_branch_name parent, parent_branch_revision base from branch_metadata"], { on }).catch(() => null),
      git(["for-each-ref", "--format=%(refname:short)%00%(objectname)", "refs/heads"]),
      readTextFile(`${common}/.graphite_pr_info`, { on }).catch(() => null),
      readTextFile(`${common}/.graphite_repo_config`, { on }).catch(() => null),
      git(["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"]),
    ]);
    const shas = Object.fromEntries((refs?.stdout ?? "").split("\n").filter(Boolean).map((line) => line.split("\0")));
    const branches = db?.code === 0 && db.stdout.trim() ? JSON.parse(db.stdout).filter((branch) => shas[branch.name]) : [];
    // The trunk: a main branch that is checked out, else Graphite's, else origin's default, else "main".
    let trunk = mainBranches().has(g.branch) ? g.branch : null;
    if (!trunk) try { trunk = JSON.parse(config).trunk; } catch {}
    trunk ||= origin?.code === 0 && origin.stdout.trim() ? origin.stdout.trim().replace(/^origin\//, "") : "main";
    const known = {};
    try { for (const pr of JSON.parse(info).prInfos ?? []) known[pr.headRefName] = pr; } catch {}
    return { ...stackRows({ current: g.branch, branches, shas, trunk }), known };
  }

  // A worktree's icon: its PR's state, else a plain branch.
  // In a 21px box either way, so names line up; a PR's box gets a border in its state's color.
  treeIcon(w, g, t) {
    const pr = g && this.prs[g.repo]?.[g.branch];
    const look = pr && prLook(pr, t);
    const box = h_flex().size(21).flex_none().items_center().justify_center();
    if (!look) return box.child(svg("mods/conductr-spaces/branch.svg").size(15).text_color(t.foreground));
    return box.id(`pr-${w.id}`).rounded(6).border_1().border_color(look.color + "66").tooltip(`#${pr.number} · ${look.label}`)
      .child(svg(`mods/conductr-spaces/${look.icon}.svg`).size(15).text_color(look.color));
  }

  // A space's PR state: OPEN, DRAFT, MERGED, CLOSED or NONE; undefined until git and gh have answered.
  prState(w, ps) {
    const k = where(w, ps);
    if (!(k in this.git)) return undefined;
    const g = this.git[k];
    if (!g) return "NONE";
    const pr = this.prs[g.repo]?.[g.branch];
    if (!this.prs[g.repo]) return undefined;
    return !pr ? "NONE" : pr.state === "OPEN" && pr.isDraft ? "DRAFT" : pr.state;
  }

  // Moves a space's status only when its PR state changes, so one set by hand
  // stays until then. Entries of spaces that are gone stay: a machine still loading has none yet.
  syncStatus(sp, ps) {
    const all = shared(STATUS) ?? {};
    const next = { ...all };
    let changed = false;
    for (const w of sp) {
      const pr = this.prState(w, ps);
      let e = all[w.id] ?? { status: FROM_PR[pr] ?? "in_progress", pr };
      if (pr !== undefined && e.pr !== pr) e = { ...e, pr, status: FROM_PR[pr] ?? "in_progress" };
      if (e !== all[w.id]) { next[w.id] = e; changed = true; }
    }
    if (changed) setShared(STATUS, next);
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(repoKey(null, repo))) {
      this.watching.delete(repo);
      pending.cancel?.(); // 0.1.16: releases the watch; on 0.1.15 it ends at the next change
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else keeps what it showed and is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      // Issues linked to branches by hand (conductr-issue): branch -> key. After the pair, so a place never holds three runs.
      const config = await exec("git", ["config", "--get-regexp", "^branch\\..*\\.issue$"], { cwd, on });
      const links = Object.fromEntries([...(config.code === 0 ? config.stdout : "").matchAll(/^branch\.(.+)\.issue (.+)$/gm)].map((line) => [line[1], line[2]]));
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: repoKey(on, repo), linked: repo !== `${top}/.git`, top, links };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = repoKey(null, repo);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  // A press on a space row: true when the selection took it, so it is no click or drag.
  // Shift selects from the first row shift-clicked to this one; a plain press drops a selection.
  selecting(id, e, cx) {
    if (!e.modifiers.shift && !this.selected.size) return false;
    const from = this.order.indexOf(this.anchor), to = this.order.indexOf(id);
    if (!e.modifiers.shift) { this.selected = new Set(); this.anchor = null; }
    else if (from === -1) { this.selected = new Set([id]); this.anchor = id; }
    else this.selected = new Set(this.order.slice(Math.min(from, to), Math.max(from, to) + 1));
    cx.notify();
    return true;
  }

  menu(w, shift = false) {
    // A right-click inside a selection offers to remove its worktrees.
    const ps = panes();
    const selected = this.selected.has(w.id) ? spaces().filter((s) => this.selected.has(s.id) && this.git[where(s, ps)]?.linked).map((s) => s.id) : [];
    // A popup is as tall as its items; height is only the most.
    // Flyout: room on the right for Set status's submenu.
    openOverlay({ mod: "conductr-menu", kind: "popup", frame: "none", width: 400, height: 380, props: { tab: "space", target: { id: w.id }, flyout: true, shift, selected } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    if (!collapsed && shared(GROUP) === "status") return this.byStatus(t);
    const listed = this.ordered();
    const isMain = (r) => r.g && !r.g.linked;
    const worktrees = (r) => (isMain(r) ? listed.filter((k) => k.tree && k.g.repo === r.g.repo).length : 0);
    const foldedRepos = new Set(listed.filter((r) => isMain(r) && this.foldedSpaces.has(r.w.id)).map((r) => r.g.repo));
    const rows = listed.filter((r) => !(r.tree && foldedRepos.has(r.g.repo)));
    const ps = panes(), all = terminals();
    const draw = (r) => (collapsed ? [this.mark("space", r.w.active, this.compact(r, t))] : this.removable(r.w.id, [
      this.mark("space", r.w.active, this.row({ ...r, count: (r.w.tabs?.length ?? 0) + worktrees(r) }, t)),
      ...(this.foldedSpaces.has(r.w.id) ? [] : (r.w.tabs ?? []).flatMap((c) => this.tabRows(r, c, ps, all, t))),
    ], t));
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) return loading(null) && !rows.length ? [loadingRow(null)] : rows.flatMap(draw);
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) return [head];
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      return [cell(head), ...guidance, ...(folded ? [] : mine.length ? mine.flatMap(draw) : [loading(m) ? loadingRow(m) : cell(empty)])];
    });
  }

  // A space's avatar: its repo's icon from conductr-settings, else its first letter on its stable color.
  avatar(w, t, g) {
    const color = (shared("space.colors") ?? {})[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    const box = h_flex().size(18).flex_none().rounded(5).items_center().justify_center();
    const icon = g && shared("conductr-settings.icons")?.[g.repo];
    if (icon?.kind === "image") return box.child(image(`mods/conductr-settings/.images/${icon.value}`).size(18).rounded(5));
    if (icon?.kind === "emoji") return box.text_size(13).child(icon.value);
    if (icon?.kind === "icon") return box.bg(fill).text_color("#ffffff").child(svg(`mods/conductr-settings/lucide/${icon.value}.svg`).size(12));
    return box.bg(fill).text_size(10.5).font_bold().text_color("#ffffff").child([...w.name][0]?.toUpperCase() ?? "?");
  }

  // Every space as one row under its status, with its tabs as in the project view; empty
  // statuses too. A worktree shows its repo's avatar; a main checkout is named after its branch.
  // A status folds on a click on its header (remembered here) and then shows its count.
  byStatus(t) {
    const rows = this.ordered();
    const owner = (r) => (r.g?.linked && rows.find((m) => m.g && !m.g.linked && m.g.repo === r.g.repo)?.w) || r.w;
    const order = shared(STATUS_ORDER) ?? [];
    const rank = (id) => { const at = order.indexOf(id); return at === -1 ? Infinity : at; };
    // Ties (both not dragged yet) keep space order.
    const sorted = rows.map((r, n) => [r, rank(r.w.id), n]).sort((a, b) => (a[1] - b[1]) || (a[2] - b[2])).map(([r]) => r);
    const ids = sorted.map((r) => r.w.id);
    const ps = panes(), all = terminals();
    return STATUSES.flatMap((s) => {
      const mine = sorted.filter((r) => statusOf(r.w.id) === s.key);
      const group = mine.map((r) => r.w.id);
      const folded = this.foldedStatuses.has(s.key);
      const id = `status-head-${s.key}`, hovered = this.hovered === id;
      const head = h_flex().relative().id(id).h(ROW).flex_none().px(8).gap(9).items_center()
        .text_size(FONT).font_semibold().text_color(t.foreground)
        .on_hover((hovered, cx) => this.hover(id, hovered, cx))
        .when(hovered, (el) => el.child(highlight(t.hover)))
        .on_click((_e, cx) => {
          folded ? this.foldedStatuses.delete(s.key) : this.foldedStatuses.add(s.key);
          localStorage.setItem("status.folded", JSON.stringify([...this.foldedStatuses]));
          cx.notify();
        })
        .child(svg(`mods/conductr-spaces/status-${s.key}.svg`).size(15).flex_none().text_color(s.color(t)))
        .child(s.label)
        .when(folded && mine.length > 0, (el) => el.child(div().font_normal().text_size(11.5).text_color(t.muted).child(String(mine.length))))
        .when(hovered, (el) => el.child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.muted)));
      if (folded) return [head];
      return [head, ...mine.flatMap((r) => this.removable(r.w.id, [
        this.mark("space", r.w.active, this.statusRow(r, owner(r), group, ids, t)),
        // Tabs one level under the row, with guides from the row's avatar down (none under headers).
        ...(this.foldedSpaces.has(r.w.id) ? [] : (r.w.tabs ?? []).flatMap((c) => this.tabRows({ ...r, tree: "status", first: 1 }, c, ps, all, t))),
      ], t))];
    });
  }

  // Dropped on another row of its status: before it when dragged up, after it when dragged down.
  moveInStatus(drag, target, ids) {
    const order = ids.filter((id) => id !== drag);
    order.splice(order.indexOf(target) + (ids.indexOf(drag) < ids.indexOf(target) ? 1 : 0), 0, drag);
    const gone = (shared(STATUS_ORDER) ?? []).filter((id) => !ids.includes(id));
    setShared(STATUS_ORDER, [...order, ...gone]);
  }

  // `group`: the ids in its status, in order; `ids`: every row's, in order.
  statusRow({ w, g }, owner, group, ids, t) {
    const id = `status-${w.id}`;
    const at = group.indexOf(w.id), from = this.dragRow ? group.indexOf(this.dragRow) : -1;
    const picked = this.selected.has(w.id);
    this.order.push(w.id);
    return h_flex()
      .relative()
      .id(id)
      .h(ROW)
      .flex_none()
      // The avatar's middle on the level-1 guide its tabs draw.
      .pl(indentOf(1) - 2)
      .pr(8)
      .gap(7)
      .items_center()
      .text_size(FONT)
      .text_color(t.muted)
      .on_hover((hovered, cx) => this.hover(id, hovered, cx))
      .when(picked || this.hovered === id, (el) => el.child(highlight(picked ? t.selected : t.hover)))
      .when(this.dragRow === w.id && this.overRow !== w.id, (el) => el.opacity(0.5))
      .when(from !== -1 && this.overRow === w.id && from !== at, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(from < at, (line) => line.bottom(0))
          .when(from > at, (line) => line.top(0))))
      .on_mouse_down("left", (e, cx) => { if (this.selecting(w.id, e, cx)) return; this.dragRow = w.id; this.overRow = w.id; })
      .on_mouse_move((_e, cx) => {
        // Only within its status: another status's rows aren't drop targets.
        const over = this.dragRow && group.includes(this.dragRow) ? w.id : null;
        if (this.dragRow && this.overRow !== over) { this.overRow = over; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        const drag = this.dragRow, over = this.overRow;
        this.dragRow = null; this.overRow = null;
        if (drag && over === w.id && drag !== w.id) this.moveInStatus(drag, w.id, ids);
        else if (drag === w.id) this.toggleFold(w.id);
        cx.notify();
      })
      .on_mouse_down("right", (e) => this.menu(w, e.modifiers.shift))
      .child(this.avatar(owner, t, g))
      .child(g ? this.treeIcon(w, g, t) : div().w(21).flex_none())
      // A main checkout's name in italics: rows of worktrees and checkouts look alike here.
      // Herdr's Geist has no italic face (nothing slants it), so the system font's.
      .child(div().min_w(0).truncate().when(Boolean(g && !g.linked), (el) => el.font_family(".SystemUIFont").italic()).child(this.label(w, g)))
      .child(this.foldControl(w, w.tabs?.length ?? 0, this.hovered === id, t))
      .child(div().flex_1());
  }

  toggleFold(id) {
    this.foldedSpaces.has(id) ? this.foldedSpaces.delete(id) : this.foldedSpaces.add(id);
    localStorage.setItem("spaces.folded", JSON.stringify([...this.foldedSpaces]));
  }

  // A space row's fold state, after its name: its chevron while hovered, the hidden rows' count while folded.
  foldControl(w, count, hovered, t) {
    const folded = this.foldedSpaces.has(w.id);
    return h_flex().flex_none().gap(4).items_center().text_size(11.5).text_color(t.muted)
      .when(folded && count > 0, (el) => el.child(String(count)))
      .when(hovered && count > 0, (el) => el.child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
  }

  row({ w, i, g, tree, count }, t) {
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const picked = this.selected.has(w.id);
    this.order.push(w.id);
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(rowHeight({ tree })).text_size(FONT)
      .flex_none()
      .justify_center()
      .on_hover((hovered, cx) => this.hover(`space-${w.id}`, hovered, cx))
      .when(picked || this.hovered === `space-${w.id}`, (el) => el.child(highlight(picked ? t.selected : t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", (e, cx) => {
        if (this.selecting(w.id, e, cx)) return;
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) this.toggleFold(w.id);
        cx.notify();
      })
      .on_mouse_down("right", (e) => this.menu(w, e.modifiers.shift))
      .children(guides(tree ? 1 : 0, t))
      .child(
        h_flex()
          .gap(tree ? 5 : 9)
          .items_center()
          // The 21px tree icon box keeps its middle on the indent guide, names where they were.
          .when(Boolean(tree), el => el.pl(18).child(this.treeIcon(w, g, t)))
          .when(!tree, el => el.child(this.avatar(w, t, g)))
          .child(div().min_w(0).truncate().text_color(t.muted).child(this.label(w, g)))
          .child(this.foldControl(w, count ?? 0, this.hovered === `space-${w.id}`, t))
          .child(div().flex_1()),
      );
  }

  // A space whose worktree is being removed keeps its rows as they are, dimmed, under a cover
  // that takes every press and shows a spinner on the space's row.
  removable(id, rows, t) {
    if (!removing(id)) return rows;
    const stop = (_e, cx) => cx.stop_propagation();
    return [div().id(`removing-${id}`).relative().flex_none()
      .child(v_flex().opacity(0.5).children(rows))
      .child(h_flex().id(`removing-cover-${id}`).absolute().inset_0().justify_end().items_start().pr(8)
        .on_mouse_down("left", stop).on_mouse_down("right", stop).on_mouse_move(stop)
        .child(h_flex().h(ROW).items_center()
          .child(h_flex().gap(5).px(6).py(2).items_center().rounded(5).bg(t.chrome).text_size(11.5).text_color(t.muted)
            .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().spin(900))
            .child("Removing…"))))];
  }

  // Which row the pointer is on: rows draw their own inset highlight (see highlight()).
  hover(id, hovered, cx) {
    if (hovered) this.hovered = id;
    else if (this.hovered === id) this.hovered = null;
    cx.notify();
  }

  // A tab under its space, then its agents' live sub-agents one level deeper each. A split tab
  // is a row of its own with one row per pane under it, each pane's sub-agents under that.
  // Every level indents by INDENT, starting where a worktree's branch icon sits.
  tabRows(r, c, ps, all, t) {
    const level = r.tree ? 2 : 1, first = r.first ?? 0;
    const mine = ps.filter((p) => p.tab === c.id);
    const subs = (parent, depth) => all.filter((k) => k.parent === parent && k.state === "live")
      .flatMap((k) => [this.subRow(k, depth, ps, t, first), ...subs(k.address, depth + 1)]);
    // A conductr-chat tab is one chat over its hidden backend terminal: one row, not a split.
    if (mine.length < 2 || mine.some((p) => p.mod === "conductr-chat")) return [this.tabRow(r, c, ps, level, t), ...mine.filter((p) => p.terminal).flatMap((p) => subs(p.terminal, level + 1))];
    if (this.foldedSpaces.has(c.id)) return [this.tabRow(r, c, ps, level, t, mine.length)];
    return [this.tabRow(r, c, ps, level, t, mine.length), ...mine.flatMap((p) => [
      this.paneRow(r, c, p, level + 1, t),
      ...(p.terminal ? subs(p.terminal, level + 2) : []),
    ])];
  }

  // A pane of a split tab: a click goes to it.
  paneRow({ w, first }, c, p, level, t) {
    const id = `pane-${p.pane}`;
    const on = w.active && c.active && p.focused && !creating();
    // Unread: its agent finished while you weren't looking, or you marked it (pane ids share UNREAD).
    const unread = p.status === "done" || (shared(UNREAD) ?? []).includes(p.pane);
    return this.mark("row", on, h_flex()
      .relative()
      .id(id)
      .h(ROW)
      .flex_none()
      .pl(indentOf(level))
      .pr(8)
      .gap(7)
      .items_center()
      .text_size(FONT)
      .text_color(p.status === "blocked" ? t.blocked : unread ? t.foreground : t.muted)
      .when(unread, (el) => el.font_bold())
      .on_hover((hovered, cx) => this.hover(id, hovered, cx))
      .when(on || this.hovered === id, (el) => el.child(highlight(on ? t.selected : t.hover)))
      .children(guides(level, t, first))
      .on_click(() => {
        if (!w.active) run("space.select", { id: w.id });
        if (!c.active) run("tab.select", { id: c.id });
        run("pane.focus", { pane: p.pane });
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "conductr-menu", kind: "popup", width: 200, props: { tab: "split-pane", target: { pane: p.pane, name: paneLabel(p), agent: Boolean(p.program?.agent) } } });
      })
      .child(leadIcon(p.status, p.program, t))
      .child(div().flex_1().min_w(0).truncate().child(p.zoomed ? `${paneLabel(p)} Z` : paneLabel(p))));
  }

  // Remembers the row drawn for the active tab or pane ("row") or space ("space"), so the list can bring it into view.
  mark(kind, active, el) {
    if (active) this.marks[kind] = el;
    return el;
  }

  // `split`: a split tab's pane count; its row sits above the panes, which carry the focus
  // highlight and their own labels, and a click on it folds them like a space row.
  tabRow({ w, first }, c, ps, level, t, split = 0) {
    const label = tabLabel(c, ps);
    const program = split ? null : label.program;
    // A hibernated session (conductr-chrome) shows a shell that still carries its agent.session label:
    // the row keeps the summary its agent last gave, with a moon.
    // ponytail: summaries of closed terminals stay in localStorage; prune them if the list grows large.
    const terminal = label.lead?.terminal;
    // A comment page: a chat pane whose backend, once Fix with Claude starts one, is in a thread's folder
    // (its argv, and its conductr.chat label after a restore).
    const threads = (pane) => {
      const one = terminals().find((candidate) => candidate.address === pane.terminal);
      return /\/conductr-chat\/thread-/.test(`${(one?.argv ?? []).join(" ")} ${one?.labels?.["conductr.chat"] ?? ""}`);
    };
    const mine = ps.filter((p) => p.tab === c.id);
    const page = !split && mine.some((p) => p.mod === "conductr-chat") && mine.every((p) => !p.terminal || threads(p));
    const asleep = !split && Boolean(program?.shell) && Boolean(terminals().find((one) => one.address === terminal)?.labels?.["agent.session"]);
    // A starting agent's title is still its terminal's address.
    if (!split && program?.agent && !c.named && ![c.name, terminal, this.summaries[terminal]].includes(label.name)) {
      this.summaries[terminal] = label.name;
      localStorage.setItem("tabs.summaries", JSON.stringify(this.summaries));
    }
    const name = split ? (c.named ? c.name : "Split view") : asleep && !c.named ? this.summaries[terminal] ?? c.name : label.name;
    const on = w.active && c.active && !split && !creating();
    // Unread: an agent finished while you weren't looking ("done"), or you marked it unread.
    const marked = shared(UNREAD) ?? [];
    const unread = c.status === "done" || marked.includes(c.id) || (split > 0 && ps.some((p) => p.tab === c.id && marked.includes(p.pane)));
    const order = w.tabs.map((x) => x.id);
    const from = this.dragTab?.space === w.id ? order.indexOf(this.dragTab.id) : -1;
    const at = order.indexOf(c.id);
    return this.mark("row", on, h_flex()
      .relative()
      .id(`tab-${c.id}`)
      .h(ROW)
      .flex_none()
      .pl(indentOf(level))
      .pr(8)
      .gap(7)
      .items_center()
      .rounded(7)
      .text_size(FONT)
      // Blocked (an agent waits for you) turns the text red; unread makes it bold.
      .text_color(c.status === "blocked" ? t.blocked : unread ? t.foreground : t.muted)
      .when(unread, (el) => el.font_bold())
      .on_hover((hovered, cx) => this.hover(`tab-${c.id}`, hovered, cx))
      .when(on || this.hovered === `tab-${c.id}`, (el) => el.child(highlight(on ? t.selected : t.hover)))
      .children(guides(level, t, first))
      .when(this.dragTab?.id === c.id && this.overTab !== c.id, (el) => el.opacity(0.5))
      .when(from !== -1 && this.overTab === c.id && from !== at, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(from < at, (line) => line.bottom(0))
          .when(from > at, (line) => line.top(0))))
      .on_mouse_down("left", () => {
        this.dragTab = { id: c.id, space: w.id };
        this.overTab = c.id;
      })
      .on_mouse_move((_e, cx) => {
        const over = this.dragTab?.space === w.id ? c.id : null;
        if (this.dragTab && this.overTab !== over) { this.overTab = over; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        const drag = this.dragTab, over = this.overTab;
        this.dragTab = null; this.overTab = null;
        if (drag && over === c.id && drag.id !== c.id) run("tab.move", { id: drag.id, index: at + 1 });
        else if (drag?.id === c.id && split) this.toggleFold(c.id);
        else if (drag?.id === c.id) {
          if (!w.active) run("space.select", { id: w.id });
          run("tab.select", { id: c.id });
        }
        cx.notify();
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "conductr-menu", kind: "popup", width: 200, props: { tab: split ? "split" : "tab", target: { id: c.id, space: w.id, agent: ps.some((p) => p.tab === c.id && p.program?.agent) } } });
      })
      .child(split ? svg("mods/workspace-chrome/panel-right.svg").size(13).flex_none().text_color(t.dim)
        : asleep ? svg("mods/conductr-settings/lucide/moon.svg").size(13).flex_none().text_color(t.dim)
        // It keeps its comment icon with Claude in it; the spinner still shows while Claude works.
        : page && c.status !== "working" ? svg("mods/conductr-settings/lucide/message-square.svg").size(13).flex_none().text_color(t.dim) : leadIcon(c.status, program, t))
      .when(!split, (el) => el.child(div().flex_1().min_w(0).truncate()
        .child(c.zoomed && !ps.some((p) => p.tab === c.id && p.mod === "conductr-chat") ? `${name} Z` : name)))
      .when(Boolean(split), (el) => el.child(div().flex_shrink(1).min_w(0).truncate().child(name))
        .child(this.foldControl(c, split, this.hovered === `tab-${c.id}`, t))
        .child(div().flex_1())));
  }

  // A sub-agent: a kept one (with a pane) gets focus, else a peek over the tab.
  subRow(k, level, ps, t, first = 0) {
    const pane = ps.find((p) => p.terminal === k.address);
    // Without a pane its status is the core's raw word; it reports to its parent, so never "done".
    const raw = pane?.status ?? k.status;
    const status = raw === "error" ? "blocked" : raw === "done" ? "idle" : raw;
    return h_flex()
      .relative()
      .id(`sub-${k.address}`)
      .h(SUB_ROW)
      .flex_none()
      .pl(indentOf(level))
      .pr(8)
      .gap(7)
      .items_center()
      .rounded(7)
      .text_size(FONT)
      .text_color(status === "blocked" ? t.blocked : t.muted)
      .on_hover((hovered, cx) => this.hover(`sub-${k.address}`, hovered, cx))
      .when(this.hovered === `sub-${k.address}`, (el) => el.child(highlight(t.hover)))
      .children(guides(level, t, first))
      .on_click(() => (pane ? run("pane.focus", { terminal: k.address }) : run("terminal.peek", { terminal: k.address })))
      .child(leadIcon(status, k.program, t))
      .child(div().flex_1().min_w(0).truncate().child(k.name || k.template || k.program?.name || k.address));
  }

  compact({ w, i }, t) {
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(removing(w.id), (el) => el.opacity(0.5))
      .when(!removing(w.id), (el) => el.on_click(() => run("space.select", { id: w.id }))
        .when(!w.active, (el) => el.hover((s) => s.bg(t.hover))))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  // Add space's Open project (conductr-menu): the menu closes under the system's folder picker, so
  // the picker runs here. With `pick` the folder goes to the Create screen instead of a new space.
  pickFolder(cx) {
    const ask = shared(PICK_FOLDER);
    if (!ask || ask.at === this.askedAt) return;
    this.askedAt = ask.at;
    cx.spawn(async () => {
      const folder = await pickFolder({ prompt: "Select project directory" });
      if (!folder) return;
      if (ask.pick) setShared("conductr-create.add", { folder, at: Date.now() });
      else run("space.new", { folder, machine: "" });
    });
  }

  render(cx) {
    this.pickFolder(cx);
    const t = theme();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    // Going to a tab reads it. Only on arrival, so marking the shown tab unread sticks until you come back.
    const shownTab = sp.find((s) => s.active)?.tabs.find((c) => c.active)?.id;
    if (shownTab !== this.shownTab) {
      this.shownTab = shownTab;
      const marked = shared(UNREAD) ?? [];
      if (marked.includes(shownTab)) setShared(UNREAD, marked.filter((id) => id !== shownTab));
    }
    // Likewise a pane marked unread, on going to it.
    const shownPane = focused()?.pane ?? null;
    if (shownPane !== this.shownPane) {
      this.shownPane = shownPane;
      const marked = shared(UNREAD) ?? [];
      if (marked.includes(shownPane)) setShared(UNREAD, marked.filter((id) => id !== shownPane));
    }
    const create = creating();
    this.marks = {};
    this.order = [];
    for (const id of this.selected) if (!ids.has(id) || removing(id)) this.selected.delete(id);
    const list = this.grouped(t, collapsed);
    this.activeAt = list.indexOf(this.marks.row ?? this.marks.space ?? null);
    // Bring the active row into view when it changes, and when its place in the list changes
    // unless the list was scrolled by hand since; a row already in view stays put.
    const active = this.marks.row || this.marks.space ? `${focused()?.space}/${focused()?.tab}/${focused()?.pane}` : null;
    if (active !== this.revealed) this.browsing = false;
    if (active !== this.revealed || (this.activeAt !== this.revealedAt && !this.browsing)) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().id("create").h(32).mx(8).mt(6).mb(4).px(8).gap(10).items_center().rounded(7)
        .text_color(create ? t.foreground : t.muted)
        .when(create, el => el.bg(t.selected))
        .when(!create, el => el.hover(s => s.bg(t.hover).text_color(t.foreground)))
        .when(collapsed, el => el.mx(0).px(0).justify_center())
        .on_click(() => { setShared("conductr-create.opened", Date.now()); herdrRun("layout.select", { stack: MAIN_STACK, child: "create" }); })
        .child(svg("mods/workspace-chrome/plus.svg").size(14))
        .when(!collapsed, el => el.child("Create")))
      .child(div().h(1).flex_none().mt(4).mb(6).bg(t.border))
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed, el => el.child(div().flex_1().child("My Spaces"))
          .child(div().id("space-view").size(26).flex_none().flex().items_center().justify_center().rounded(6).text_size(14).hover(s => s.bg(t.hover).text_color(t.foreground))
            .tooltip("Group by")
            .on_click(() => openOverlay({ mod: "conductr-menu", kind: "popup", frame: "none", width: 520, height: 440, props: { tab: "spaces", flyout: true } }))
            .child("⋯"))))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A block above growing, or the window resizing, shrinks this list and can push the active row out.
        .on_size_change((_size, cx) => { if (this.activeAt >= 0 && !this.browsing) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
        .on_scroll_wheel(() => { this.browsing = true; })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; this.dragTab = null; this.overTab = null; this.dragRow = null; this.overRow = null; cx.notify(); })
        .children(list));
  }
}
