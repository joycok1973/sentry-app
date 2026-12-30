// Builds the app with a new version number and puts it in server/wwwroot.
// The server then refuses every older copy, so users must update before they can carry on.
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('.', import.meta.url));
const source = app + 'src/app/version.ts', stamp = app + 'public/version.json', web = app + '../server/wwwroot';

const now = new Date(), two = n => String(n).padStart(2, '0');
const day = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
const version = `1.${day}.${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
const built = now.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

const original = readFileSync(source, 'utf8');   // the source keeps saying "-dev"
try {
  writeFileSync(source, `export const APP_VERSION = '${version}';\nexport const APP_BUILT = '${built}';\n`);
  writeFileSync(stamp, JSON.stringify({ version }));
  execSync('npx ng build', { cwd: app, stdio: 'inherit' });
} finally {
  writeFileSync(source, original);
  rmSync(stamp, { force: true });
}
mkdirSync(web, { recursive: true });
cpSync(app + 'dist/app/browser', web, { recursive: true });
console.log(`Released ${version}`);
