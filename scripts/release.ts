// Release helpers for the tag-triggered Release workflow.
//
//   node scripts/release.ts check <tag>   fail unless both packages are at the
//                                         tag's version and already on npm
//   node scripts/release.ts notes <tag>   print docs/releases/<tag>.md with
//                                         relative links pinned to the tag
//
// npm publishing stays a local, manual step; the tag is pushed after it, so
// `check` stops a tag pushed before the packages are on the registry.

import { readFileSync } from "node:fs";
import { posix } from "node:path";

interface PackageJson {
  name: string;
  version: string;
  repository: { url: string };
}

const packages = ["package.json", "packages/unplugin-react-fine-grained-signals/package.json"];

const [command, tag = ""] = process.argv.slice(2);
if ((command !== "check" && command !== "notes") || !/^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(tag)) {
  console.error("usage: node scripts/release.ts <check|notes> v<major>.<minor>.<patch>[-<pre>]");
  process.exit(2);
}
const version = tag.slice(1);

if (command === "check") {
  let failed = false;
  for (const file of packages) {
    const { name, version: actual } = readPackage(file);
    if (actual !== version) {
      console.error(`${file}: version is ${actual}, but the tag is ${tag}`);
      failed = true;
      continue;
    }
    if (!(await isPublished(name, version))) {
      console.error(`${name}@${version} is not on npm. Publish it first, then push the tag again.`);
      failed = true;
      continue;
    }
    console.log(`${name}@${version} is on npm`);
  }
  process.exit(failed ? 1 : 0);
}

const notesPath = `docs/releases/${tag}.md`;
const repository = readPackage("package.json")
  .repository.url.replace(/^git\+/, "")
  .replace(/\.git$/, "");
const blob = `${repository}/blob/${tag}`;
const notes = readFileSync(notesPath, "utf8").replace(/\]\((\.{1,2}\/[^)\s]+)\)/g, (_, target: string) => {
  const resolved = posix.normalize(posix.join(posix.dirname(notesPath), target));
  return `](${blob}/${resolved})`;
});
process.stdout.write(notes);

function readPackage(file: string): PackageJson {
  return JSON.parse(readFileSync(file, "utf8")) as PackageJson;
}

// The tag usually follows the publish within seconds, so allow the registry a
// couple of minutes to serve the new version before giving up.
async function isPublished(name: string, wanted: string): Promise<boolean> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const response = await fetch(`https://registry.npmjs.org/${name}/${wanted}`);
    if (response.ok) return true;
    if (response.status !== 404) throw new Error(`registry answered ${response.status} for ${name}@${wanted}`);
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
  return false;
}
