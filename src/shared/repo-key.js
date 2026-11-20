// A repo's key in shared state (conductr-settings' icons and scripts, conductr-spaces' git info): the
// machine it is on (null: this computer) and its absolute git common dir, so every checkout of a
// repo shares one key.
export const repoKey = (machine, commonDir) => JSON.stringify([machine ?? null, commonDir]);
