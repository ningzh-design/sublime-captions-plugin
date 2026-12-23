// Writes plugin/THIRD_PARTY_LICENSES.txt: the licences of every package bundled into plugin/dist.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const { metafile } = await build({
  entryPoints: ['src/index.ts', 'editor/main.tsx'],
  bundle: true,
  write: false,
  metafile: true,
  outdir: 'out',
  platform: 'node',
  loader: { '.svg': 'file', '.woff2': 'file' },
});

const packages = new Set();
for (const input of Object.keys(metafile.inputs)) {
  const match = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
  if (match) packages.add(match[1]);
}

const sections = [...packages].sort().map((folder) => {
  const { name, version, license } = JSON.parse(readFileSync(`${folder}/package.json`, 'utf8'));
  const file = readdirSync(folder).find((entry) => /^licen[cs]e/i.test(entry));
  if (!file || !existsSync(`${folder}/${file}`)) throw new Error(`No licence file in ${folder}`);
  return `${name} ${version} (${license})\n\n${readFileSync(`${folder}/${file}`, 'utf8').trim()}\n`;
});
writeFileSync('plugin/THIRD_PARTY_LICENSES.txt', sections.join(`\n${'-'.repeat(80)}\n\n`));
console.log(`Licences of ${sections.length} packages written.`);
