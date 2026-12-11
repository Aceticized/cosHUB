import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'compiled');
const ENV_FILE = path.join(ROOT, '.env');
const EXAMPLE_ENV = path.join(ROOT, '.env.example');

const OVERRIDES = {
  HOST: '127.0.0.1',
  OPEN_BROWSER: '1',
  AUTO_PORT: '1',
  NODE_ENV: 'production',
};

function readEnv() {
  const file = fs.existsSync(ENV_FILE) ? ENV_FILE : EXAMPLE_ENV;
  const text = fs.readFileSync(file, 'utf8');
  const values = {};
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match) values[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }

  return { text, values };
}

function buildEnvText(text) {
  const lines = text.split(/\r?\n/);
  const seen = new Set();
  const output = lines.map((line) => {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=/);
    if (!match || !Object.hasOwn(OVERRIDES, match[1])) return line;
    seen.add(match[1]);
    return `${match[1]}=${OVERRIDES[match[1]]}`;
  });

  for (const [key, value] of Object.entries(OVERRIDES)) {
    if (!seen.has(key)) output.push(`${key}=${value}`);
  }

  return output.join('\n');
}

function copyCredentials(values) {
  const configured = String(values.GOOGLE_SERVICE_ACCOUNT_FILE || '').trim();
  const candidates = [];

  if (configured && !configured.startsWith('{')) {
    candidates.push(path.isAbsolute(configured) ? configured : path.join(ROOT, configured));
  }

  for (const name of fs.readdirSync(ROOT)) {
    if (/^(old-scona-.*\.json|service-account.*\.json|google-credentials.*\.json)$/i.test(name)) {
      candidates.push(path.join(ROOT, name));
    }
  }

  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const name = path.basename(candidate);
    fs.copyFileSync(candidate, path.join(OUT, name));
    return name;
  }

  return '';
}

function copyRuntime() {
  const source = process.execPath;
  const name = path.basename(source);
  if (!/^node(\.exe)?$/i.test(name)) return '';

  fs.copyFileSync(source, path.join(OUT, name));
  return name;
}

const NODE_LICENSE = `Node.js
Copyright Node.js contributors. All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
`;

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'server'), { recursive: true });

  console.log('[build] bundling server…');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'server/index.js')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: path.join(OUT, 'server/index.cjs'),
    legalComments: 'none',
    logLevel: 'warning',
  });

  console.log('[build] copying public and data…');
  fs.cpSync(path.join(ROOT, 'public'), path.join(OUT, 'public'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'data'), path.join(OUT, 'data'), { recursive: true });

  console.log('[build] bundling Node runtime…');
  const runtimeName = copyRuntime();
  console.log(
    runtimeName ? `[build] bundled ${runtimeName}` : '[build] no Node runtime found to bundle',
  );
  fs.writeFileSync(path.join(OUT, 'NODE-LICENSE.txt'), NODE_LICENSE, 'utf8');

  const { text, values } = readEnv();
  const credentialName = copyCredentials(values);
  let envText = buildEnvText(text);

  if (credentialName) {
    if (values.GOOGLE_SERVICE_ACCOUNT_FILE) {
      envText = envText.replace(
        /^\s*GOOGLE_SERVICE_ACCOUNT_FILE\s*=.*$/m,
        `GOOGLE_SERVICE_ACCOUNT_FILE=${credentialName}`,
      );
    } else {
      envText += `\nGOOGLE_SERVICE_ACCOUNT_FILE=${credentialName}`;
    }
  }

  fs.writeFileSync(path.join(OUT, '.env'), envText, 'utf8');

  const launcher = [
    '@echo off',
    'setlocal',
    'cd /d "%~dp0"',
    'title cosHUB',
    '',
    'set "NODE=%~dp0node.exe"',
    'if exist "%NODE%" goto run',
    '',
    'where node >nul 2>nul',
    'if errorlevel 1 (',
    '  echo.',
    '  echo cosHUB is missing its bundled node.exe and no system Node.js was found.',
    '  echo Rebuild the app or install Node.js 20 or newer.',
    '  echo.',
    '  pause',
    '  exit /b 1',
    ')',
    'set "NODE=node"',
    '',
    ':run',
    'echo Starting cosHUB...',
    'echo Close this window to stop the app.',
    'echo.',
    '"%NODE%" server\\index.cjs',
    '',
    'if errorlevel 1 (',
    '  echo.',
    '  echo cosHUB stopped with an error.',
    '  pause',
    ')',
  ].join('\r\n');

  fs.writeFileSync(path.join(OUT, 'Start cosHUB.cmd'), launcher, 'utf8');

  const readme = [
    'cosHUB - local scholarship dashboard',
    '',
    'Double-click "Start cosHUB.cmd".',
    '',
    'The dashboard opens in your default browser at http://127.0.0.1:3000',
    '(or the next free port if 3000 is busy).',
    '',
    'It is bound to 127.0.0.1, so other computers on the network cannot',
    'connect to it. Close the console window to stop the app.',
    '',
    'Node.js is included in this folder, so no installation is needed.',
    'It runs on 64-bit Windows (Windows 10 or newer).',
    '',
    'The included .env and Google service account file are local secrets.',
    'Do not share this folder with anyone who should not edit the sheet.',
    '',
  ].join('\r\n');

  fs.writeFileSync(path.join(OUT, 'README.txt'), readme, 'utf8');

  console.log('[build] done → compiled/');
  console.log('[build] double-click "compiled/Start cosHUB.cmd" to run it.');
}

main().catch((error) => {
  console.error('[build] failed:', error);
  process.exitCode = 1;
});
