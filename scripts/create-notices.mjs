import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const metadata = JSON.parse(readFileSync('package.json', 'utf8'));
const sections = [`DeepPage ${metadata.version} — Open-source notices\n\nDeepPage: MIT License\n` + readFileSync('LICENSE', 'utf8')];
function add(name, version, license, folder, source) {
  const files = readdirSync(folder).filter(file => /^(licen[sc]e|copying|notice)([._-]|$)/i.test(file));
  const texts = files.flatMap(file => { try { return [`${file}\n${readFileSync(join(folder, file), 'utf8')}`]; } catch { return []; } });
  sections.push(`${name} ${version}\nLicense: ${license || 'See upstream license'}\nSource: ${source || ''}\n\n${texts.join('\n\n')}`);
}
const npmNames = new Set();
function addNpm(name) {
  if (npmNames.has(name)) return;
  npmNames.add(name);
  const folder = join('node_modules', name);
  if (!existsSync(join(folder, 'package.json'))) return;
  const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
  add(name, pkg.version, pkg.license, folder, pkg.homepage);
  for (const dependency of Object.keys(pkg.dependencies || {})) addNpm(dependency);
}
for (const name of Object.keys(metadata.dependencies)) addNpm(name);
const crates = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--manifest-path', 'src-tauri/Cargo.toml'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
for (const pkg of crates.packages.filter(pkg => pkg.source).sort((a, b) => a.name.localeCompare(b.name))) {
  const folder = dirname(pkg.manifest_path);
  if (existsSync(folder)) add(pkg.name, pkg.version, pkg.license, folder, pkg.repository || `https://crates.io/crates/${pkg.name}/${pkg.version}`);
}
writeFileSync('public/THIRD_PARTY_NOTICES.txt', sections.join('\n\n' + '='.repeat(78) + '\n\n'));
console.log(`Wrote notices for ${sections.length - 1} third-party components. Bundled fonts and decoders carry additional licenses in pdfjs/.`);
