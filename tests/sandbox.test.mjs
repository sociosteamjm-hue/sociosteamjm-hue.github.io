import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { PGlite } from '@electric-sql/pglite';
import { JSDOM, VirtualConsole } from 'jsdom';
import { setup } from './test-db.mjs';
import { createSandbox, code, password } from './sandbox/database.mjs';
import { buildPage } from './sandbox/pages.mjs';

async function waitFor(predicate) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail('Timed out waiting for ' + predicate);
}

function page(t, testSDK, internal) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', e => errors.push(e));
  const { window } = new JSDOM(buildPage(internal), {
    runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole, url: 'https://test.invalid/',
    beforeParse(w) {
      w.testSDK = testSDK;
      const store = new Map();
      w.testSession = {
        getItem: key => store.get(key) ?? null,
        setItem: (key, value) => store.set(key, value),
        removeItem: key => store.delete(key)
      };
      w.fetch = () => { throw new Error('Unexpected network request'); };
    }
  });
  t.after(() => {
    assert.equal(window.localStorage.length, 0);
    assert.equal(window.sessionStorage.length, 0);
    window.close();
    assert.deepEqual(errors, []);
  });
  assert.equal(window.document.querySelector('a[href]:not([href^="#"]),script[src],link[href]'), null);
  return id => window.document.getElementById(id);
}

test('Offline BETA form → admin review → member and receipt, with no email delivery', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  let submitted;
  const sdk = await createSandbox(db, setup, request => { submitted = request; });
  const form = page(t, sdk, false);
  await waitFor(() => !form('public-submit-button').disabled);
  form('theme-toggle').click();
  form('sample').click();
  assert.equal(form('public-consent').checked, false);
  form('public-consent').click();
  form('public-request-form').requestSubmit();
  await waitFor(() => !form('public-success').hidden);
  assert.equal(form('public-request-reference').textContent, 'PED-' + submitted.request_number);
  assert.match(form('public-email-status').textContent, /Nenhum email/);

  const get = page(t, sdk, true);
  await waitFor(() => !get('login-screen').hidden && get('login-password').value === password);
  assert.ok(get('login-email').readOnly && get('login-password').readOnly);
  get('login-form').requestSubmit();
  await waitFor(() => !get('mfa-form').hidden);
  get('mfa-code').value = code;
  get('mfa-form').requestSubmit();
  await waitFor(() => !get('app-shell').hidden);
  assert.equal(get('pending-request-count').textContent, '3');
  get('public-requests-table').querySelector('[data-review-public-request="' + submitted.id + '"]').click();
  assert.equal(get('request-review-modal').hidden, false);
  get('approve-public-request').click();
  get('request-send-response').value = 'yes';
  get('request-send-receipt').value = 'yes';
  get('confirm-request-decision').click();
  await waitFor(() => get('request-review-modal').hidden);
  assert.equal(get('pending-request-count').textContent, '2');
  assert.equal(get('total-members').textContent, '7');
  assert.equal(get('receipt-count').textContent, '4');
  assert.match(get('members-table').textContent, /Sofia Exemplo/);
  assert.match(get('email-delivery-status').textContent, /Nenhum email/);
  assert.match(get('receipt-print-sheet').textContent, /SEM VALOR FISCAL/);
  const viewer = sdk.createClient();
  viewer.auth.signInWithPassword({ email: 'viewer@example.invalid', password });
  assert.equal((await viewer.from('members').select().range(0, 10)).data.length, 7);
  assert.deepEqual((await viewer.from('public_requests').select().range(0, 10)).data, []);
  await assert.rejects(viewer.from('members').insert({ name: 'Sem acesso' }).single(), { code: '42501' });
});
