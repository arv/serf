// Paint the game's big textures ahead of time: `pnpm bake:textures`.
//
// Run it after changing a painter in src/render; paintedTextures.test.ts
// fails until the saved pictures match again. It writes the pictures to
// public/textures/, named by their contents so that a changed one is never
// answered from a cache, and lists them in src/render/paintedTextures.json.
//
// Needs python3 with Pillow 11.3 or later, which writes AVIF (encode.py).

import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, readdirSync, readFileSync, renameSync} from 'node:fs';
import {rmSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = `${root}public/textures/`;
const encoder = `${root}tools/textures/encode.py`;
const digest = data =>
  createHash('sha256').update(data).digest('hex').slice(0, 12);

// Vite only to load the painters: it reads the source as the game does.
const server = await createServer({
  root,
  configFile: false,
  logLevel: 'error',
  appType: 'custom',
  server: {middlewareMode: true, hmr: false, watch: null},
  optimizeDeps: {noDiscovery: true},
});
try {
  const {PAINTERS} = await server.ssrLoadModule(
    '/src/render/texturePainters.ts',
  );
  mkdirSync(out, {recursive: true});
  const manifest = {};
  for (const [name, paint] of Object.entries(PAINTERS)) {
    const {data, width, height} = paint();
    const draft = `${out}${name}.avif`;
    execFileSync('python3', [encoder, `${width}`, `${height}`, draft], {
      input: data,
    });
    const saved = readFileSync(draft);
    const file = `${name}-${digest(saved)}.avif`;
    renameSync(draft, `${out}${file}`);
    manifest[name] = {file, width, height, painted: digest(data)};
    console.log(`${file}  ${(saved.length / 1024).toFixed(0)} KB`);
  }
  const kept = new Set(Object.values(manifest).map(entry => entry.file));
  for (const file of readdirSync(out)) {
    if (file.endsWith('.avif') && !kept.has(file)) rmSync(`${out}${file}`);
  }
  writeFileSync(
    `${root}src/render/paintedTextures.json`,
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
} finally {
  await server.close();
}
