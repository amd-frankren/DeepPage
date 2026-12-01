import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export async function publish(root, directory) {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const build = JSON.parse(await fs.readFile(path.join(root, 'src-tauri/build-info.json'), 'utf8'));
  const source = path.join(root, `src-tauri/target/release/bundle/nsis/DeepPage_${pkg.version}_x64-setup.exe`);
  if ((await fs.stat(source)).mtimeMs < build.timestamp) throw new Error('Installer predates this build. Run npm run package.');
  const bytes = await fs.readFile(source);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const installer = `DeepPage_${pkg.version}_${build.id.slice(0, 16)}-setup.exe`;
  await fs.mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `${installer}.${process.pid}.tmp`);
  await fs.writeFile(temporary, bytes); await fs.rename(temporary, path.join(directory, installer));
  const manifest = { product: 'DeepPage', target: 'windows-x86_64', version: pkg.version, build, installer, sha256, size: bytes.length };
  const pending = path.join(directory, `latest.${process.pid}.tmp`);
  await fs.writeFile(pending, JSON.stringify(manifest, null, 2));
  await fs.rename(pending, path.join(directory, 'latest.json'));
  return manifest;
}
async function fingerprint(root) {
  const hash = createHash('sha256');
  async function visit(name) {
    const full = path.join(root, name), stat = await fs.lstat(full);
    if (stat.isSymbolicLink()) throw new Error(`Build input must not be a symlink: ${name}`);
    if (stat.isDirectory()) { for (const file of (await fs.readdir(full)).sort()) await visit(`${name}/${file}`); }
    else { hash.update(`${name}\0`); hash.update(await fs.readFile(full)); hash.update('\0'); }
  }
  for (const item of ['src', 'public', 'src-tauri/src', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'src-tauri/build.rs', 'src-tauri/tauri.conf.json', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json', 'index.html', 'app-icon.svg']) await visit(item);
  return hash.digest('hex');
}
async function main() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build local Windows updates on Windows x64.');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const argument = process.argv.indexOf('--update-dir');
  const configured = argument < 0 ? process.env.DEEPPAGE_UPDATE_DIR : process.argv[argument + 1];
  if (argument >= 0 && !configured) throw new Error('--update-dir requires a directory');
  const directory = path.resolve(configured || path.join(process.env.LOCALAPPDATA, 'DeepPage', 'updates'));
  const lockPath = path.join(root, '.local-build.lock');
  const lock = await fs.open(lockPath, 'wx');
  try {
    const build = { id: await fingerprint(root), timestamp: Date.now() };
    await fs.writeFile(path.join(root, 'src-tauri/build-info.json'), JSON.stringify(build));
    const code = await new Promise((resolve, reject) => {
      const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm run tauri -- build --bundles nsis'], { cwd: root, stdio: 'inherit', windowsHide: true });
      child.once('error', reject); child.once('exit', resolve);
    });
    if (code !== 0) throw new Error(`Desktop build failed (${code}); no update was published.`);
    const manifest = await publish(root, directory);
    console.log(`Local update published: ${manifest.version} (${manifest.build.id.slice(0, 12)})\n${directory}`);
  } finally { await lock.close(); await fs.unlink(lockPath); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
