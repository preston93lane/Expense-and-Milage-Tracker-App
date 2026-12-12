#!/usr/bin/env node
// Builds the self-contained app folder that the Windows installer ships:
//
//   dist/app/
//     server.mjs        the whole server in one file (esbuild bundle)
//     web/              the built interface
//     node_modules/     only better-sqlite3 (a native module can't be bundled)
//     node.exe          (Windows) the Node.js runtime this was built with, so no Node install is needed
//     launch.vbs        (Windows) starts the app with no console window
//
// Run `npm run build:web` first. Then on Windows, Inno Setup turns dist/app into
// "Expense Tracker Setup.exe" (installer/ExpenseTracker.iss; CI does this).
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist', 'app');
const require = createRequire(join(root, 'server', 'package.json'));
const esbuild = createRequire(join(root, 'package.json'))('esbuild');

if (!existsSync(join(root, 'web', 'dist', 'index.html'))) {
  console.error('Build the interface first: npm run build:web');
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Bundled dependencies written as CommonJS still call require()/__dirname.
const banner = [
  "import { createRequire as __etRequire } from 'node:module';",
  "import { fileURLToPath as __etPath } from 'node:url';",
  "import { dirname as __etDir } from 'node:path';",
  'const require = __etRequire(import.meta.url);',
  'const __filename = __etPath(import.meta.url);',
  'const __dirname = __etDir(__filename);',
].join(' ');

await esbuild.build({
  entryPoints: [join(root, 'server', 'src', 'main.ts')],
  outfile: join(out, 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['better-sqlite3'],
  banner: { js: banner },
  logLevel: 'warning',
});

cpSync(join(root, 'web', 'dist'), join(out, 'web'), { recursive: true });

// Install just the native SQLite module for this OS and Node version.
const sqliteVersion = require('better-sqlite3/package.json').version;
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
writeFileSync(
  join(out, 'package.json'),
  JSON.stringify(
    { name: 'expense-tracker-app', version, private: true, type: 'module', dependencies: { 'better-sqlite3': sqliteVersion } },
    null,
    2,
  ),
);
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
execFileSync(npm, ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'], {
  cwd: out,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (process.platform === 'win32') {
  copyFileSync(process.execPath, join(out, 'node.exe'));
  copyFileSync(join(root, 'installer', 'launch.vbs'), join(out, 'launch.vbs'));
}
copyFileSync(join(root, 'installer', 'app-icon.ico'), join(out, 'app-icon.ico'));
console.log(`App folder ready: ${out} (version ${version})`);
