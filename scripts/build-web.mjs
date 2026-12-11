import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const web = realpathSync(join(root, 'Web'));
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--out' || !args[1])) {
  throw new Error('Usage: node scripts/build-web.mjs [--out <directory>]');
}
const destination = args.length ? resolve(args[1]) : join(root, 'dist');
if (destination === web || destination.startsWith(web + sep)) {
  throw new Error('Deploy to a separate output directory, not to Web/.');
}
mkdirSync(destination, { recursive: true });
const output = realpathSync(destination);
if (output === web || output.startsWith(web + sep)) {
  throw new Error('Deploy to a separate output directory, not to Web/.');
}
const git = (...options) => execFileSync('git', options, { cwd: root, encoding: 'utf8' }).trim();
const commit = git('rev-parse', 'HEAD');
const dirty = Boolean(git('status', '--porcelain', '--', 'Web', 'scripts/build-web.mjs'));

for (const file of ['index.html', 'app.js', 'style.css']) {
  copyFileSync(join(web, file), join(output, file));
}
writeFileSync(join(output, 'build-info.json'), JSON.stringify({ commit, dirty }, null, 2) + '\n');
console.log(`Staged Evergreen web assets from ${commit.slice(0, 7)}${dirty ? ' (working copy)' : ''}.`);
