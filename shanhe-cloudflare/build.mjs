import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const build = new URL('../shanhe/worker/build.mjs', import.meta.url);
execFileSync(process.execPath, [fileURLToPath(build)], { stdio: 'inherit' });

const bundle = readFileSync(new URL('../shanhe/dist/server/index.js', import.meta.url), 'utf8');
const assetDeclaration = /^const WEB_ASSETS = (.+);\r?\n/.exec(bundle);
if (!assetDeclaration) throw new Error('Game assets missing from the worker build');

const publicDir = new URL('public/', import.meta.url);
mkdirSync(publicDir, { recursive: true });
for (const [path, { type, body }] of Object.entries(JSON.parse(assetDeclaration[1]))) {
  if (!/^\/[a-z0-9.-]+$/.test(path)) throw new Error(`Unexpected asset path ${path}`);
  const content = type === 'image/jpeg' ? Buffer.from(body, 'base64') : body;
  writeFileSync(new URL(path.slice(1), publicDir), content);
}
writeFileSync(new URL('_headers', publicDir), `/*
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
/
  Cache-Control: no-cache
`);
writeFileSync(new URL('rooms.mjs', import.meta.url), `const WEB_ASSETS = {};\n${bundle.slice(assetDeclaration[0].length)}`);
