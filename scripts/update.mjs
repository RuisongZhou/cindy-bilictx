// Tracks billion-context's official releases for the pinned submodule.
//
//   node scripts/update.mjs --check     report the pinned and latest release, change nothing
//   node scripts/update.mjs             move to the latest release only if it builds and the
//                                       synthetic suite passes; otherwise restore the old pin
//   node scripts/update.mjs --tag vX.Y.Z   same, for a specific release tag
//
// Only GitHub "latest" releases are followed (drafts and pre-releases are excluded by the API).
// On success the new gitlink and upstream.lock.json are staged, never committed or pushed.
// Test hooks: BC_RELEASE_JSON (release JSON file instead of the API), BC_VERIFY_CMD (verification command).
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SUBMODULE = "upstream/billion-context";
const sub = path.join(root, SUBMODULE);
const LOCK = path.join(root, "upstream.lock.json");
const MANIFEST = path.join(root, "plugin/ghost.json");
const RELEASES = "https://api.github.com/repos/ranxianglei/billion-context/releases";
const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const json = args.includes("--json");
const tagArg = args.includes("--tag") ? args[args.indexOf("--tag") + 1] : undefined;

const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const log = message => { if (!json) console.log(message); };

async function release(tag) {
  if (process.env.BC_RELEASE_JSON) return JSON.parse(readFileSync(process.env.BC_RELEASE_JSON, "utf8"));
  const url = tag ? `${RELEASES}/tags/${encodeURIComponent(tag)}` : `${RELEASES}/latest`;
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "billion-candy-update" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`GitHub releases API returned ${response.status}`);
  return response.json();
}

function verify() {
  const command = process.env.BC_VERIFY_CMD;
  const steps = command ? [["sh", ["-c", command]]] : [["npm", ["test"]]]; // npm test rebuilds first
  for (const [bin, argv] of steps) {
    const run = spawnSync(bin, argv, { cwd: root, stdio: json ? "ignore" : "inherit" });
    if (run.status !== 0) return false;
  }
  return true;
}

function rebuild() {
  if (process.env.BC_VERIFY_CMD) return;
  spawnSync(process.execPath, ["scripts/build.mjs"], { cwd: root, stdio: json ? "ignore" : "inherit" });
}

function bumpPatch(version) {
  const [major, minor, patch] = version.split(".").map(Number);
  return `${major}.${minor}.${patch + 1}`;
}

const lock = JSON.parse(readFileSync(LOCK, "utf8"));
const latest = await release(tagArg);
if (latest.draft || latest.prerelease) throw new Error(`${latest.tag_name} is not a stable release`);
const report = { pinned: lock.tag, pinnedCommit: lock.commit, latest: latest.tag_name, publishedAt: latest.published_at,
  updateAvailable: latest.tag_name !== lock.tag };

if (checkOnly || !report.updateAvailable) {
  if (json) console.log(JSON.stringify({ ...report, action: "none" }));
  else log(report.updateAvailable ? `Update available: ${lock.tag} -> ${latest.tag_name}` : `Pinned ${lock.tag} is the latest release.`);
  process.exit(0);
}

const previous = git(sub, "rev-parse", "HEAD");
if (git(sub, "status", "--porcelain")) throw new Error(`${SUBMODULE} has local changes; refusing to move it`);
log(`Fetching ${latest.tag_name}...`);
git(sub, "fetch", "--quiet", "origin", "tag", latest.tag_name, "--no-tags");
const commit = git(sub, "rev-parse", `${latest.tag_name}^{commit}`);
git(sub, "checkout", "--quiet", "--detach", commit);
const nextLock = { tag: latest.tag_name, commit, publishedAt: latest.published_at };
writeFileSync(LOCK, JSON.stringify(nextLock, null, 2) + "\n");

if (!verify()) {
  git(sub, "checkout", "--quiet", "--detach", previous);
  writeFileSync(LOCK, JSON.stringify(lock, null, 2) + "\n");
  rebuild();
  if (json) console.log(JSON.stringify({ ...report, action: "rolled-back" }));
  else console.error(`Verification failed for ${latest.tag_name}; kept ${lock.tag} (${previous.slice(0, 7)}).`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
manifest.version = bumpPatch(manifest.version);
writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
git(root, "add", SUBMODULE, "upstream.lock.json", "plugin/ghost.json");
if (json) console.log(JSON.stringify({ ...report, action: "updated", commit, pluginVersion: manifest.version }));
else log(`Updated to ${latest.tag_name} (${commit.slice(0, 7)}); plugin version ${manifest.version}. Changes are staged, not committed.`);
