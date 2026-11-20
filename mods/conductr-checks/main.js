// The right panel's Checks tab: the current branch's pull request and the rest of its Graphite stack as a
// foldable tree. Each PR lists its CI jobs (problems first, matrix shards merged) and its review threads by
// reviewer. A job's row opens GitHub; a thread's row opens its comment page (a conductr-viewer tab), and its
// right-click menu fixes it with an agent, shows its file or resolves it. The data is conductr-spaces' store
// (conductr-spaces.stacks), which alone asks GitHub; refresh nudges it through conductr-spaces.refresh.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar } from "gpui-base";
import { spaces, panes, exec, theme, shared, setShared, run, notify, openOverlay, nextCommand } from "herdr";

const lucide = (name) => `mods/conductr-settings/lucide/${name}.svg`;
const stop = (_e, cx) => cx.stop_propagation();

// The shown space's entry in the store: { branch, prs }, undefined until conductr-spaces has asked.
const stack = () => shared("conductr-spaces.stacks")?.[spaces().find((s) => s.active)?.id];

// What Fix with sends a new agent about one thread: it gives its opinion and waits for a go before it edits.
// One line: it is the agent's command line argument.
const fixPrompt = (pr, thread) => [
  `Fix this review comment on PR #${pr.number} (branch ${pr.branch}): ${thread.url}`,
  `It is about ${[thread.path && `${thread.path}${thread.line ? `:${thread.line}` : ""}`, thread.title.replace(/\.$/, "")].filter(Boolean).join(", ")}.`,
  "Read the full thread with gh first. Then give me your opinion: is the comment valid, and what would you change? Stop there and wait for my answer. Do not edit any file before I tell you to fix it. Do not post or resolve anything on GitHub.",
].join(" ");

// Files, Source Control and Checks share the right panel; these header tabs switch between them.
function panelTabs(t, current) {
  const enabled = shared("workspace.panels") ?? ["files", "changes"];
  const space = spaces().find((s) => s.active)?.id;
  // Source Control publishes its change count, and conductr-spaces the shown PR's jobs and threads.
  const changes = shared("conductr-source-control.count");
  const pr = shared("conductr-spaces.stacks")?.[space]?.prs.find((pr) => pr.current)?.summary;
  const counts = { changes: changes?.space === space ? changes?.files : 0, checks: pr ? pr.failed + pr.open : 0 };
  const tabs = [["files", "Files", "mods/files/file.svg"], ["changes", "Source Control", "mods/conductr-source-control/changes.svg"], ["checks", "Checks", "mods/conductr-settings/lucide/list-checks.svg"]]
    .filter(([id]) => id === current || id === "checks" || enabled.includes(id));
  // The open tab shows its name; the others show only their icon. Checks' icon turns while its PR's checks run.
  return h_flex().flex_none().gap(2).items_center().children(tabs.map(([id, label, icon]) =>
    h_flex().id(`panel-tab-${id}`).h(26).px(id === current ? 8 : 6).gap(6).items_center().rounded(6)
      .child(id === "checks" && (pr?.running || pr?.pending) ? svg("mods/conductr-settings/lucide/loader.svg").size(14).spin(900) : svg(icon).size(14))
      .when(id === current, (el) => el.font_semibold().bg(t.selected).text_color(t.foreground).child(label))
      .when(counts[id] > 0, (el) => el.child(div().font_normal().text_color(t.dim).child(String(counts[id]))))
      .when(id !== current, (el) => el.text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(label).on_click(() => run("layout.select", { stack: "panel-body", child: id })))));
}

const MARK = { failed: ["circle-x", "ansi1"], running: ["loader", "ansi3"], pending: ["clock", "dim"], passed: ["circle-check", "ansi2"], skipped: ["circle-dashed", "dim"] };

function mark(status, t) {
  const [name, color] = MARK[status], icon = svg(lucide(name)).size(13).flex_none().text_color(t[color]);
  return status === "running" ? icon.spin(900) : icon;
}

export default class Checks extends View {
  init(_props, cx) {
    this.folds = {};
    try { this.folds = JSON.parse(localStorage.getItem("folds") ?? "{}") ?? {}; } catch {}
    // A thread's right-click menu (conductr-menu) runs "conductr-checks.<action>" on this.target.
    cx.spawn(async () => {
      for (;;) {
        const action = await nextCommand();
        if (action === "resolve") this.resolve(this.target);
        else if (action === "go-to-file") this.goToFile(this.target);
      }
    });
  }

  // A thread's menu: Fix with (each installed agent, in a new pane), Go to file, Resolve, Open on GitHub.
  menu(pr, thread, resolved) {
    this.target = thread;
    openOverlay({ mod: "conductr-menu", kind: "popup", frame: "none", width: 400, height: 260, props: { tab: "thread", flyout: true,
      target: { id: thread.id, url: thread.url, path: thread.path, resolved, task: fixPrompt(pr, thread), machine: spaces().find((s) => s.active)?.machine ?? null,
        folder: shared("conductr-spaces.current")?.git?.top ?? null } } });
  }

  // A thread's comment page: a tab of the shown space with conductr-viewer as its only pane, which stays in
  // the sidebar until closed. A second click goes to the open one.
  // ponytail: a tab is found by its name, so two threads by one reviewer on the same line share a page;
  // tell them apart by thread id once panes() gives a mod pane's props.
  openThread(pr, thread) {
    const space = spaces().find((s) => s.active);
    if (!space || !thread.id) return;
    const reviewer = thread.name ?? thread.login, name = `${reviewer} · ${thread.where || `#${pr.number}`}`;
    const open = space.tabs.find((tab) => tab.name === name);
    if (open) return run("tab.select", { id: open.id });
    run("tab.new", { name, space: space.id, mod: "conductr-viewer", props: { thread: { id: thread.id, number: pr.number, login: thread.login, name: reviewer,
      severity: thread.severity, title: thread.title, path: thread.path, line: thread.line, url: thread.url, on: space.machine ?? null } } });
  }

  // Resolves the thread on GitHub, then has conductr-spaces ask again.
  resolve(thread) {
    if (!thread?.id) return;
    const on = spaces().find((s) => s.active)?.machine ?? null;
    exec("gh", ["api", "graphql", "-f", `query=mutation{resolveReviewThread(input:{threadId:"${thread.id}"}){thread{isResolved}}}`], { on, timeout: 20000 })
      .catch((e) => ({ code: 1, stderr: String(e) }))
      .then((r) => {
        if (r.code !== 0) notify({ title: "Resolve failed", body: (r.stderr || r.stdout).trim(), level: "error" });
        setShared("conductr-spaces.refresh", Date.now());
      });
  }

  // Shows the thread's file in the active tab's viewer pane at its line, splitting one in if the tab has none.
  goToFile(thread) {
    const space = spaces().find((s) => s.active), tab = space?.tabs.find((c) => c.active)?.id;
    const root = shared("conductr-spaces.current")?.git?.top;
    if (!thread?.path || !tab || !root) return;
    const tabs = new Set(spaces().flatMap((s) => s.tabs.map((c) => c.id)));
    const kept = Object.fromEntries(Object.entries(shared("conductr-viewer") ?? {}).filter(([id]) => tabs.has(id)));
    setShared("conductr-viewer", { ...kept, [tab]: { file: `${root}/${thread.path}`, on: space.machine ?? null, line: thread.line } });
    if (!panes().some((p) => p.tab === tab && p.mod === "conductr-viewer")) run("pane.split", { direction: "right", mod: "conductr-viewer", props: { tab } });
  }

  fold(id, fallback) { return this.folds[id] ?? fallback; }

  // A row that folds what's under it: a chevron, then whatever the caller adds.
  foldRow(id, depth, fallback, t) {
    return h_flex().id(id).h(26).flex_none().pl(4 + depth * 14).pr(8).gap(6).items_center().rounded(7).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        this.folds[id] = !this.fold(id, fallback);
        localStorage.setItem("folds", JSON.stringify(this.folds));
        cx.notify();
      })
      .child(svg(`mods/conductr-chrome/chevron-${this.fold(id, fallback) ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim));
  }

  // A row that opens a page, indented so its text lines up with a fold row's label.
  linkRow(id, depth, url, t) {
    return h_flex().id(id).h(26).flex_none().pl(22 + depth * 14).pr(8).gap(6).items_center().rounded(7)
      .when(Boolean(url), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => exec("open", [url])));
  }

  // The PR row's right side: failed jobs, a turning mark while any run, a check when all passed, open threads.
  badges(pr, t) {
    const s = pr.summary, badge = (icon, color, text) => h_flex().flex_none().gap(3).items_center().text_size(11.5).text_color(color).child(icon).children(text ? [text] : []);
    return [
      s.failed > 0 && badge(svg(lucide("circle-x")).size(12), t.ansi1, String(s.failed)),
      s.running + s.pending > 0 && badge(svg(lucide("loader")).size(12).spin(900), t.ansi3),
      !s.failed && !s.running && !s.pending && s.passed > 0 && badge(svg(lucide("circle-check")).size(12), t.ansi2),
      s.open > 0 && badge(svg(lucide("message-square")).size(12), t.muted, String(s.open)),
    ].filter(Boolean);
  }

  // A job with one check, or a passed or skipped one, opens its log; a failed or running matrix job folds its shards in that state.
  jobRows(pr, job, depth, t) {
    const id = `job-${pr.number}-${job.key}`, label = div().flex_1().min_w(0).truncate().child(job.name);
    const note = div().flex_none().text_size(11.5).text_color(t.dim).child(job.total > 1 ? `${job.counts[job.status]}/${job.total} ${job.status}` : job.status);
    if (!job.shards.length) return [this.linkRow(id, depth, job.link, t).child(mark(job.status, t)).child(label).child(note)];
    const open = job.status === "failed";
    const rows = [this.foldRow(id, depth, open, t).child(mark(job.status, t)).child(label).child(note)];
    if (this.fold(id, open)) for (const shard of job.shards) {
      rows.push(this.linkRow(`${id}-${shard.label}`, depth + 1, shard.link, t).child(mark(shard.status, t)).child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(shard.label)));
    }
    return rows;
  }

  checkRows(pr, t) {
    const s = pr.summary, id = `checks-${pr.number}`;
    const [text, color] = s.failed ? [`${s.failed} failed`, t.ansi1] : s.running ? [`${s.running} running${s.pending ? `, ${s.pending} pending` : ""}`, t.ansi3] : s.pending ? [`${s.pending} pending`, t.dim]
      : pr.jobs.length ? ["passed", t.ansi2] : ["no checks", t.dim];
    const rows = [this.foldRow(id, 1, s.failed > 0, t).child(div().flex_1().font_medium().text_color(t.muted).child("Checks")).child(div().flex_none().text_size(11.5).text_color(color).child(text))];
    if (!this.fold(id, s.failed > 0)) return rows;
    const quiet = (job) => job.status === "passed" || job.status === "skipped";
    for (const job of pr.jobs.filter((job) => !quiet(job))) rows.push(...this.jobRows(pr, job, 2, t));
    if (s.passed + s.skipped > 0) {
      const rest = `rest-${pr.number}`, parts = [s.passed && `${s.passed} passed`, s.skipped && `${s.skipped} skipped`].filter(Boolean).join(", ");
      rows.push(this.foldRow(rest, 2, false, t).child(div().flex_1().text_color(t.dim).child(parts)));
      if (this.fold(rest, false)) for (const job of pr.jobs.filter(quiet)) rows.push(...this.jobRows(pr, job, 3, t));
    }
    return rows;
  }

  threadRow(pr, id, depth, thread, t) {
    const severity = thread.severity, color = /critical|major/i.test(severity ?? "") ? t.ansi1 : /minor/i.test(severity ?? "") ? t.ansi3 : t.dim;
    return v_flex().id(id).flex_none().pl(22 + depth * 14).pr(8).py(4).rounded(7)
      .cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => this.openThread(pr, thread))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menu(pr, thread, false); })
      .child(h_flex().min_w(0).gap(6).items_center()
        .when(Boolean(severity), (el) => el.child(div().flex_none().text_size(11.5).text_color(color).child(severity)))
        .child(div().flex_1().min_w(0).truncate().child(thread.title)))
      .child(div().min_w(0).truncate().text_size(11.5).text_color(t.dim).child([thread.where, thread.outdated && "outdated"].filter(Boolean).join(" · ")));
  }

  commentRows(pr, t) {
    const tree = pr.tree, id = `comments-${pr.number}`;
    const rows = [this.foldRow(id, 1, tree.count > 0, t).child(div().flex_1().font_medium().text_color(t.muted).child("Comments"))
      .child(div().flex_none().text_size(11.5).text_color(tree.count ? t.foreground : t.dim).child(tree.unknown ? "not loaded" : tree.count ? `${tree.count} open` : "none open"))];
    if (!this.fold(id, tree.count > 0)) return rows;
    for (const reviewer of tree.open) {
      const by = `by-${pr.number}-${reviewer.login}`, busy = pr.reviewing && reviewer.login === "coderabbitai";
      rows.push(this.foldRow(by, 2, true, t).child(div().flex_none().child(reviewer.name))
        .when(busy, (el) => el.child(svg(lucide("loader")).size(12).flex_none().text_color(t.ansi3).spin(900)).child(div().flex_none().text_size(11.5).text_color(t.ansi3).child("reviewing…")))
        .child(div().flex_1())
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${reviewer.rows.length} open`)));
      if (this.fold(by, true)) reviewer.rows.forEach((thread, at) => rows.push(this.threadRow(pr, `${by}-${at}`, 3, thread, t)));
    }
    if (tree.resolved.length) {
      const done = `resolved-${pr.number}`;
      rows.push(this.foldRow(done, 2, false, t).child(div().flex_1().text_color(t.dim).child(`${tree.resolved.length} resolved`)));
      if (this.fold(done, false)) tree.resolved.forEach((thread, at) => rows.push(this.linkRow(`${done}-${at}`, 3, null, t).text_color(t.muted)
        .cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => this.openThread(pr, thread))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menu(pr, thread, true); })
        .child(mark("passed", t)).child(div().flex_1().min_w(0).truncate().child(thread.title))));
    }
    return rows;
  }

  prRows(pr, t) {
    const id = `pr-${pr.number}`, current = Boolean(pr.current), color = current ? t.foreground : t.muted;
    // Until someone folds it by hand, a group is open when it has something to do: a failed job, an open thread.
    const open = current || pr.summary.failed > 0 || pr.summary.open > 0;
    const head = this.foldRow(id, 0, open, t).when(current, (el) => el.font_medium())
      .child(div().flex_none().text_color(color).child(`#${pr.number}`))
      .child(div().flex_1().min_w(0).truncate().text_color(color).child(pr.title ?? ""))
      .children(this.badges(pr, t))
      .child(div().id(`open-${pr.number}`).p(3).flex_none().rounded(5).text_color(t.dim).hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip("Open the PR on GitHub")
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); exec("open", [pr.url]); })
        .child(svg("mods/conductr-tabs/arrow-up-right.svg").size(12)));
    return this.fold(id, open) ? [head, ...this.checkRows(pr, t), ...this.commentRows(pr, t)] : [head];
  }

  render() {
    const t = theme(), shown = stack(), rows = (shown?.prs ?? []).flatMap((pr) => this.prRows(pr, t));
    const repo = shared("conductr-spaces.current")?.git;
    const empty = shown ? `No open pull request for ${shown.branch}` : repo === null ? "Not a git repository" : "Loading checks…";
    return v_flex().id("checks").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().pl(8).pr(10).gap(8).items_center().border_b(1).border_color(t.border)
        .child(panelTabs(t, "checks"))
        .child(div().flex_1())
        .child(div().id("checks-refresh").size(24).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim)
          .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Ask GitHub again")
          .on_click(() => setShared("conductr-spaces.refresh", Date.now()))
          .child(svg(lucide("refresh-cw")).size(13))))
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      .child(div().flex_1().min_h(44).relative()
        .child(v_flex().id("checks-list").absolute().inset_0().overflow_y_scroll().p(6).children(rows)
          .when(!rows.length, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child(empty))))
        .child(Scrollbar.vertical("checks-list").absolute().inset_0()));
  }
}
