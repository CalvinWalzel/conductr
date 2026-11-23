// node issue.check.mjs: checks which issue a branch gets and how its row is named.
import assert from "node:assert/strict";
import { keyIn, keyOf, issueKey, plainTitle, branchWords, rowLabel, issueLinks } from "./issue.js";

const teams = ["COM", "POD", "PRO", "PRO2"];
assert.equal(keyIn("calvin/com-1069-load-the-member-feed", teams), "COM-1069");
assert.equal(keyIn("calvin/work-on-linear-issue-pod-898", teams), "POD-898");
assert.equal(keyIn("calvin/pod-1010-2-apple-package-status", teams), "POD-1010");
assert.equal(keyIn("feat: [PRO2-287] ignore eligibility", teams), "PRO2-287");
assert.equal(keyIn("calvin/upgrade-vite-8", teams), null);
assert.equal(keyIn("calvin/sha-256-digest", teams), null);
assert.equal(keyIn("calvin/telecom-12", teams), null);
assert.equal(keyIn("calvin/com-12abc", teams), null);
assert.equal(keyIn("calvin/com-1069", []), null);
assert.equal(keyIn("calvin/com-1069", undefined), null);

assert.equal(keyOf("web-9877"), "WEB-9877");
assert.equal(keyOf("https://linear.app/my-2-team/issue/COM-1069/load-the-member-feed"), "COM-1069");
assert.equal(keyOf(""), null);
assert.equal(keyOf(undefined), null);

assert.equal(issueKey({ override: "BEE-1", branch: "calvin/com-2-x", title: "[POD-3] y", stored: "WEB-4" }, teams), "BEE-1");
assert.equal(issueKey({ branch: "calvin/com-2-x", title: "[POD-3] y", stored: "WEB-4" }, teams), "COM-2");
assert.equal(issueKey({ branch: "calvin/portrait-video", title: "fix: [POD-3] y", stored: "WEB-4" }, teams), "POD-3");
assert.equal(issueKey({ branch: "calvin/portrait-video", title: "Fix the shape", stored: "WEB-4" }, teams), "WEB-4");
assert.equal(issueKey({ branch: "calvin/portrait-video" }, teams), null);

assert.equal(plainTitle("feat: [POD-903] Stage Apple episode video"), "Stage Apple episode video");
assert.equal(plainTitle("feat(video-gateway): [WEB-9877] block anonymous IPs"), "block anonymous IPs");
assert.equal(plainTitle("Transcribe videos from the MP3"), "Transcribe videos from the MP3");
assert.equal(plainTitle(undefined), "");

assert.equal(branchWords("calvin/com-1069-faster-feed", "calvin/", "COM-1069"), "faster-feed");
assert.equal(branchWords("calvin/work-on-linear-issue-pod-898", "calvin/", "POD-898"), "work-on-linear-issue");
assert.equal(branchWords("calvin/pod-903-2-apple-video", "calvin/", "POD-903"), "2-apple-video");
assert.equal(branchWords("fix-safari-login-button", "calvin/", null), "fix-safari-login-button");

const row = { branch: "calvin/com-1069-load-the-member-feed", prefix: "calvin/" };
assert.equal(rowLabel({ ...row, key: "COM-1069", issueTitle: "Load the member feed faster", prTitle: "feat: [COM-1069] Batch episode cards" }), "COM-1069 Load the member feed faster");
assert.equal(rowLabel({ ...row, key: "COM-1069", prTitle: "feat: [COM-1069] Batch episode cards" }), "COM-1069 Batch episode cards");
assert.equal(rowLabel({ ...row, key: "COM-1069" }), "COM-1069 load-the-member-feed");
assert.equal(rowLabel({ branch: "calvin/video-queue-arn-format", prefix: "calvin/", key: null, prTitle: "Video queue ARN format" }), "Video queue ARN format");
assert.equal(rowLabel({ branch: "calvin/fix-safari-login-button", prefix: "calvin/", key: null }), "fix-safari-login-button");
assert.equal(rowLabel({ branch: "calvin/com-1069", prefix: "calvin/", key: "COM-1069" }), "COM-1069");

assert.deepEqual(issueLinks("beehiiv", "COM-1069"), { app: "linear://beehiiv/issue/COM-1069", web: "https://linear.app/beehiiv/issue/COM-1069" });
console.log("issue ok");
