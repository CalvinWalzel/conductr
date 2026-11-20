// node scripts.check.mjs: checks reading setup and archive scripts.
import assert from "node:assert/strict";
import { repoScripts } from "./scripts.js";

const toml = `[env]
setup = "not this one"

[scripts]
setup = "bin/setup && echo \\"done\\""
archive = 'rm -rf tmp'
run = "ignored"

[other]
archive = "not this one"`;
assert.deepEqual(repoScripts(toml), { setup: 'bin/setup && echo "done"', archive: "rm -rf tmp" });
assert.deepEqual(repoScripts(null), {});
assert.deepEqual(repoScripts("[scripts]\nsetup = \"unclosed"), {});
console.log("scripts ok");
