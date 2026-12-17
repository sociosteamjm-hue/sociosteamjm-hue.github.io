// The generated file contains the database engine and both pages. No fetch,
// service worker, installation or disk-based database is needed.
const get = id => document.getElementById(id);
const internal = get('internal');
const form = get('public');

function openPage(manage) {
  get('open-public').setAttribute('aria-pressed', String(!manage));
  get('open-internal').setAttribute('aria-pressed', String(manage));
  form.hidden = manage;
  internal.hidden = !manage;
  if (manage && !internal.srcdoc) window.restartLogin();
}

async function unpack(base64) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const gzip = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(gzip).arrayBuffer();
}

async function start() {
  const [engine, initdb, files, source] = await Promise.all(bundle.map(unpack));
  const { setup, publicPage, internalPage } = JSON.parse(new TextDecoder().decode(source));
  const db = new module.exports.PGlite({
    pgliteWasmModule: await WebAssembly.compile(engine),
    initdbWasmModule: await WebAssembly.compile(initdb),
    fsBundle: new Blob([files])
  });
  window.testSDK = await createSandbox(db, setup, () => {
    const target = internal.contentWindow;
    target.dispatchEvent(new target.Event('new-test-request'));
  });
  const session = new Map();
  window.testSession = {
    getItem: key => session.get(key) ?? null,
    setItem: (key, value) => session.set(key, value),
    removeItem: key => session.delete(key)
  };
  window.restartLogin = () => { internal.srcdoc = internalPage; };
  form.srcdoc = publicPage;
  get('open-public').onclick = () => openPage(false);
  get('open-internal').onclick = () => openPage(true);
  get('open-public').disabled = get('open-internal').disabled = false;
  get('loading').hidden = true;
  openPage(false);
}

get('reset').onclick = () => {
  if (confirm('Apagar as alterações deste separador e voltar aos dados iniciais de teste?')) location.reload();
};
start().catch(error => {
  console.error(error);
  get('loading').textContent = 'Não foi possível iniciar o teste local. Abra o ficheiro numa versão recente do Edge, Chrome ou Firefox com JavaScript e WebAssembly ativos.';
});
