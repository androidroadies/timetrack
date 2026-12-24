import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const build = path.join(root, 'web-admin-dist');
const builtAssets = path.join(build, 'admin-site', 'assets');
const assets = path.join(root, 'admin-site', 'assets');
const html = fs.readFileSync(path.join(build, 'index.html'), 'utf8');
if (!html.includes('./admin-site/assets/')) {
  throw new Error('Expected a relative Vite asset path under ./admin-site/assets/.');
}
fs.rmSync(assets, { recursive: true, force: true });
fs.mkdirSync(assets, { recursive: true });
for (const file of fs.readdirSync(builtAssets)) {
  fs.copyFileSync(path.join(builtAssets, file), path.join(assets, file));
}
fs.writeFileSync(path.join(root, 'index.html'), html);
fs.mkdirSync(path.join(root, 'admin'), { recursive: true });
fs.writeFileSync(path.join(root, 'admin', 'index.html'), html.replaceAll('./admin-site/assets/', '../admin-site/assets/'));
fs.writeFileSync(path.join(root, '.nojekyll'), '');
