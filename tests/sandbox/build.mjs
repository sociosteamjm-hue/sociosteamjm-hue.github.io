import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { setup } from '../test-db.mjs';
import { buildPage } from './pages.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const packageBase = new URL('.', import.meta.resolve('@electric-sql/pglite'));
const pglite = file => readFileSync(new URL(file, packageBase));
const bundle = [
  pglite('pglite.wasm'), pglite('initdb.wasm'), pglite('pglite.data'),
  JSON.stringify({ setup, publicPage: buildPage(false), internalPage: buildPage(true) })
].map(data => gzipSync(data).toString('base64'));

// The pinned single-file CommonJS build includes all the browser JS chunks.
// Supply its binary assets directly so even a file:// tab runs fully offline.
const script = `
/* PGlite and SheetJS · Apache-2.0
${pglite('../LICENSE')}
*/
const module = { exports: {} };
(function (module) {
${pglite('index.cjs')}
})(module);
const bundle = ${JSON.stringify(bundle)};
${read('database.mjs')}
${read('start.js')}
`;
const html = read('shell.html').replace('<!-- BUNDLE -->', () =>
  '<script type="module">' + script.replace(/<\/script/gi, '<\\/script') + '</script>');
const output = new URL('../Team-JM-BETA.html', import.meta.url);
writeFileSync(output, html);
console.log('Open in a browser:', fileURLToPath(output));
