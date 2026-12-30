// Verifies the upstream pin and bundles the production native Bili runtime.
//   node scripts/build.mjs            -> plugin native worker/engine, metadata, licenses
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {buildComponent} from './component.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const upstream = path.join(root, "upstream/billion-context");
const plugin = path.join(root, "plugin");

const lock = JSON.parse(readFileSync(path.join(root, "upstream.lock.json"), "utf8"));
const manifest = JSON.parse(readFileSync(path.join(plugin, 'ghost.json'), 'utf8'));
const head = execFileSync("git", ["-C", upstream, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
if (head !== lock.commit) {
  throw new Error(`Submodule is at ${head}, but upstream.lock.json pins ${lock.commit}. Run: git submodule update --init`);
}
const kernelVersion = JSON.parse(readFileSync(path.join(upstream, "kernel/package.json"), "utf8")).version;
const upstreamInfo = { repository: "ranxianglei/billion-context", tag: lock.tag, commit: lock.commit, kernel: kernelVersion };

const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  legalComments: "inline",
  logLevel: "warning",
};

// Production native runtime: use the same pinned upstream as the isolated proof.
mkdirSync(path.join(plugin, 'node'), { recursive: true });
await build({ ...common, target:'node22', entryPoints:[path.join(root,'src/native/worker.cjs')],
  outfile:path.join(plugin,'node/worker.cjs'), mainFields:['module','main'],define:{__CANDY_BILI_PIN__:JSON.stringify(lock.commit),__CANDY_PLUGIN_VERSION__:JSON.stringify(manifest.version)} });
await build({...common,entryPoints:[path.join(root,'src/native/engine-runner.cjs')],outfile:path.join(plugin,'node/engine-runner.cjs')});
// The plugin's own engine is a fixed part of this package. It has no Bili
// version, manifest or update channel.
await build({...common,entryPoints:[path.join(root,'src/native/local-runner.mjs')],outfile:path.join(plugin,'node/local-engine.cjs')});
await buildComponent({upstream,out:path.join(plugin,'node/components/bundled'),commit:lock.commit,tag:lock.tag});
// The former combined engine is generated output, never the rollback source.
rmSync(path.join(plugin,'node/engine.cjs'),{force:true});
rmSync(path.join(plugin,'package.json'),{force:true});
rmSync(path.join(plugin,'licenses'),{recursive:true,force:true});

writeFileSync(path.join(plugin, "upstream.json"), JSON.stringify(upstreamInfo, null, 2) + "\n");
// Remove generated files from earlier two-component test builds.
rmSync(path.join(plugin,'node/components/candidate'),{recursive:true,force:true});
rmSync(path.join(plugin,'component-offer.json'),{force:true});

console.log(`verified source pin for billion-context ${lock.tag} (${lock.commit.slice(0, 7)}), kernel ${kernelVersion}`);
