import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, shared, run } from "herdr";
import { shownBranch } from "./stack-list.js";

// Files, Source Control, Checks and Issue share the right panel; these header tabs switch between them,
// under the stack list (stack-list.js), whose picked branch the last three show.
export function panelTabs(t, current) {
  const enabled = shared("workspace.panels") ?? ["files", "changes"];
  const space = spaces().find((s) => s.active)?.id;
  // Source Control publishes its change count, and conductr-spaces the shown branch's PR with its jobs and threads.
  const changes = shared("conductr-source-control.count");
  const pr = shownBranch().pr?.summary;
  const counts = { changes: changes?.space === space ? changes?.files : 0, checks: pr ? pr.failed + pr.open : 0 };
  const tabs = [["files", "Files", "mods/files/file.svg"], ["changes", "Source Control", "mods/conductr-source-control/changes.svg"], ["checks", "Checks", "mods/conductr-settings/lucide/list-checks.svg"],
    ["issue", "Issue", "mods/conductr-settings/lucide/circle-dot.svg"]]
    .filter(([id]) => id === current || id === "checks" || id === "issue" || enabled.includes(id));
  // The open tab shows its name; the others show only their icon. Checks' icon turns while its PR's checks run.
  return h_flex().flex_none().gap(2).items_center().children(tabs.map(([id, label, icon]) =>
    h_flex().id(`panel-tab-${id}`).h(26).px(id === current ? 8 : 6).gap(6).items_center().rounded(6)
      .child(id === "checks" && (pr?.running || pr?.pending) ? svg("mods/conductr-settings/lucide/loader.svg").size(14).spin(900) : svg(icon).size(14))
      .when(id === current, (el) => el.font_semibold().bg(t.selected).text_color(t.foreground).child(label))
      .when(counts[id] > 0, (el) => el.child(div().font_normal().text_color(t.dim).child(String(counts[id]))))
      .when(id !== current, (el) => el.text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(label).on_click(() => run("layout.select", { stack: "panel-body", child: id })))));
}
