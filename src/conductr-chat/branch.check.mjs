// node branch.check.mjs: checks the Create screen's branch names.
import assert from "node:assert/strict";
import { branchBase, linearBranch, namedBranch, freeBranch } from "./branch.js";

assert.equal(branchBase("Fix the login bug on Safari, please!", "calvin/"), "calvin/fix-the-login-bug-on-safari");
assert.equal(branchBase("", "calvin/"), "calvin/work");
assert.equal(branchBase("¿¡ !!", "calvin/"), "calvin/work");
assert.equal(branchBase("a".repeat(30) + " " + "b".repeat(30), ""), "a".repeat(30) + "-" + "b".repeat(9));
assert.equal(branchBase("trailing word-break " + "x".repeat(19) + " y", "").endsWith("-"), false);
const linear = "Work on Linear issue COM-1069:\n\nSuggested branch name: calvinwalzel/com-1069-load-the-member-feed-faster-when-it\n\n<issue identifier=\"COM-1069\">";
assert.equal(linearBranch(linear, "calvin/"), "calvin/com-1069-load-the-member-feed-faster-when-it");
assert.equal(linearBranch(linear, ""), "calvinwalzel/com-1069-load-the-member-feed-faster-when-it");
assert.equal(linearBranch(linear.replace(/\n/g, " "), "calvin/"), "calvin/com-1069-load-the-member-feed-faster-when-it");
assert.equal(linearBranch("Suggested branch name: com-7-no-user", "calvin/"), "calvin/com-7-no-user");
assert.equal(linearBranch("Fix the login bug", "calvin/"), null);
assert.equal(namedBranch("fix-safari-login-button\n", "calvin/"), "calvin/fix-safari-login-button");
assert.equal(namedBranch("Fix Safari Login", "calvin/"), "calvin/fix-safari-login");
assert.equal(namedBranch("Sure! Here is a good branch name for this task: fix-login", "calvin/"), null);
assert.equal(namedBranch("", "calvin/"), null);
assert.equal(namedBranch(undefined, "calvin/"), null);
const taken = new Set(["calvin/work", "calvin/work-2"]);
assert.equal(await freeBranch("calvin/work", async (name) => taken.has(name)), "calvin/work-3");
assert.equal(await freeBranch("calvin/new", async (name) => taken.has(name)), "calvin/new");
console.log("branch ok");
