// node repo-key.check.mjs: checks the repo key.
import assert from "node:assert/strict";
import { repoKey } from "./repo-key.js";

assert.equal(repoKey(null, "/Users/me/src/swarm/.git"), '[null,"/Users/me/src/swarm/.git"]');
assert.equal(repoKey(undefined, "/r/.git"), repoKey(null, "/r/.git"));
assert.equal(repoKey("vps", "/r/.git"), '["vps","/r/.git"]');
console.log("repo-key ok");
