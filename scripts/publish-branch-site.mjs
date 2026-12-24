import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const build = path.join(root, 'web-admin-dist');
const assets = path.join(root, 'admin-site', 'assets');
const html = fs.readFileSync(path.join(build, 'index.html'), 'utf8');
if (!html.includes('./assets/')) throw new Error('Expected a relative Vite asset path.');
fs.rmSync(assets, { recursive: true, force: true });
fs.mkdirSync(assets, { recursive: true });
for (const file of fs.readdirSync(path.join(build, 'assets'))) {
  fs.copyFileSync(path.join(build, 'assets', file), path.join(assets, file));
}
fs.writeFileSync(path.join(root, 'index.html'), html.replaceAll('./assets/', './admin-site/assets/'));
fs.mkdirSync(path.join(root, 'admin'), { recursive: true });
fs.writeFileSync(path.join(root, 'admin', 'index.html'), html.replaceAll('./assets/', '../admin-site/assets/'));
fs.writeFileSync(path.join(root, '.nojekyll'), '');
