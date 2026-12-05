import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { root } from "./harness.mjs";

// A throwaway "upstream" repo with two releases and a parent repo pinned to the first one.
function fixture() {
  const dir = mkdtempSync(path.join(tmpdir(), "candy-update-"));
  const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid",
    "-c", "protocol.file.allow=always", ...a], { encoding: "utf8" }).trim();
  const upstream = path.join(dir, "upstream-src");
  mkdirSync(upstream);
  git(upstream, "init", "-q", "-b", "master");
  writeFileSync(path.join(upstream, "VERSION"), "1\n");
  git(upstream, "add", ".");
  git(upstream, "commit", "-qm", "r1");
  git(upstream, "tag", "v1.0.0");
  const first = git(upstream, "rev-parse", "HEAD");
  writeFileSync(path.join(upstream, "VERSION"), "2\n");
  git(upstream, "commit", "-qam", "r2");
  git(upstream, "tag", "v1.1.0");
  const second = git(upstream, "rev-parse", "HEAD");

  const parent = path.join(dir, "parent");
  mkdirSync(path.join(parent, "plugin"), { recursive: true });
  cpSync(path.join(root, "scripts"), path.join(parent, "scripts"), { recursive: true });
  git(parent, "init", "-q");
  git(parent, "submodule", "add", "-q", upstream, "upstream/billion-context");
  git(path.join(parent, "upstream/billion-context"), "checkout", "-q", "--detach", first);
  git(parent, "add", "upstream/billion-context");
  writeFileSync(path.join(parent, "upstream.lock.json"), JSON.stringify({ tag: "v1.0.0", commit: first }));
  writeFileSync(path.join(parent, "plugin/ghost.json"), JSON.stringify({ id: "billion-candy", version: "0.1.0" }));
  const releaseFile = path.join(dir, "release.json");
  writeFileSync(releaseFile, JSON.stringify({ tag_name: "v1.1.0", published_at: "2027-01-01T00:00:00Z", draft: false, prerelease: false }));
  const run = (verifyCmd, extra = []) => spawnSync(process.execPath, ["scripts/update.mjs", "--json", ...extra], {
    cwd: parent, encoding: "utf8",
    env: { ...process.env, BC_RELEASE_JSON: releaseFile, BC_VERIFY_CMD: verifyCmd, GIT_ALLOW_PROTOCOL: "file",
      GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "protocol.file.allow", GIT_CONFIG_VALUE_0: "always" },
  });
  const gitlink = () => git(parent, "ls-files", "-s", "upstream/billion-context").split(/\s+/)[1];
  return { dir, parent, first, second, run, gitlink, releaseFile };
}

test("upstream updates are read-only until verification and roll back on failure", () => {
  const f = fixture();
  try {
    let result = f.run("exit 0", ["--check"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).action, "none");
    assert.equal(f.gitlink(), f.first);

    writeFileSync(f.releaseFile, JSON.stringify({ tag_name: "v1.1.0-rc1", prerelease: true }));
    assert.notEqual(f.run("exit 0").status, 0);
    assert.equal(f.gitlink(), f.first);
    writeFileSync(f.releaseFile, JSON.stringify({ tag_name: "v1.1.0", published_at: "2027-01-01T00:00:00Z", draft: false, prerelease: false }));

    result = f.run("exit 1");
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).action, "rolled-back");
    assert.equal(f.gitlink(), f.first);
    assert.equal(JSON.parse(readFileSync(path.join(f.parent, "upstream.lock.json"))).tag, "v1.0.0");
    assert.equal(JSON.parse(readFileSync(path.join(f.parent, "plugin/ghost.json"))).version, "0.1.0");

    result = f.run("exit 0");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).action, "updated");
    assert.equal(f.gitlink(), f.second);
    assert.equal(JSON.parse(readFileSync(path.join(f.parent, "upstream.lock.json"))).tag, "v1.1.0");
    assert.equal(JSON.parse(readFileSync(path.join(f.parent, "plugin/ghost.json"))).version, "0.1.1");
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});
