import { JSDOM, VirtualConsole } from 'jsdom';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { webcrypto } from 'node:crypto';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const encode = data => Buffer.from(JSON.stringify(data)).toString('base64url');
const origin = 'https://test.invalid/';
const api = 'https://mock.supabase.invalid';

// Keep the real vendored SDK. All HTTP calls terminate here, including token refresh.
async function page(t, name, { role = 'admin', enrolled = true, search = '', verifier, saved } = {}) {
  const errors = [];
  const calls = [];
  const console = new VirtualConsole();
  console.on('jsdomError', e => { if (e.type !== 'not-implemented' || !e.message.includes('navigation')) errors.push(e); });
  const dom = new JSDOM(read(name + '.html'), {
    url: origin + name + '.html' + search, runScripts: 'outside-only', virtualConsole: console
  });
  const w = dom.window;
  const get = id => w.document.getElementById(id);
  const user = { id: crypto.randomUUID(), email: 'member@example.invalid', aud: 'authenticated' };
  const factor = { id: crypto.randomUUID(), status: 'verified', factor_type: 'totp' };
  if (enrolled && role === 'admin') user.factors = [factor];
  const token = aal => ({
    access_token: [encode({ alg: 'HS256', typ: 'JWT' }),
      encode({ sub: user.id, aal, exp: Math.floor(Date.now()/1000) + 3600 }), encode('test')].join('.'),
    refresh_token: 'mock-refresh', token_type: 'bearer', expires_in: 3600, user
  });
  Object.assign(w, { TextEncoder, TextDecoder, Headers, Request, Response, structuredClone,
    matchMedia: () => ({ matches: false, addEventListener() {} }), scrollTo() {} });
  Object.defineProperty(w, 'crypto', { value: webcrypto });
  w.fetch = async (input, options = {}) => {
    const url = new URL(input.url || input);
    const body = options.body ? JSON.parse(options.body) : {};
    const path = url.pathname;
    calls.push({ path, body, url });
    const json = (v, status = 200) => Response.json(v, { status });
    assert.equal(url.origin, api);
    if (path === '/functions/v1/submit-public-request') return json({ request_number: 54, email_status: 'failed' });
    if (path === '/auth/v1/token') return json(token('aal1'));
    if (path === '/auth/v1/user') return json(user);
    if (path === '/auth/v1/logout' || path === '/auth/v1/recover') return json({});
    if (path === '/auth/v1/factors') return json({ id: factor.id, type: 'totp',
      totp: { qr_code: '<svg/>', secret: 'mock-secret' } });
    if (path.endsWith('/challenge')) return json({ id: crypto.randomUUID() });
    if (path.endsWith('/verify')) {
      if (body.code !== '123456') return json({ message: 'invalid' }, 422);
      user.factors = [factor];
      return json(token('aal2'));
    }
    if (path === '/rest/v1/app_users') return json([{ user_id: user.id, role }]);
    if (path.startsWith('/rest/v1/')) return json([]);
    errors.push(new Error('Unexpected request ' + path));
    return json({}, 404);
  };
  if (verifier) w.localStorage.setItem('team-jm-internal-v1-code-verifier', verifier);
  if (saved) {
    w.sessionStorage.setItem('team-jm-internal-v1', JSON.stringify({ ...token(saved.level), expires_at: Date.now()/1000+3600 }));
    w.sessionStorage.setItem('team-jm-internal-v1-activity', String(Date.now()-saved.age));
  }
  const ids = Array.from(w.document.querySelectorAll('[id]'), el => el.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const label of w.document.querySelectorAll('label[for]')) assert.ok(label.control, label.htmlFor);
  assert.ok(!w.document.querySelector('a[href*="' + (name === 'public' ? 'index' : 'public') + '.html"]'));
  w.TEAM_JM_UAT_CONFIG = { supabaseUrl: api, supabaseAnonKey: 'offline', annualFee: 12, startYear: 2026, maxImportRows: 100 };
  w.XLSX = { utils: {}, read() {} };
  w.eval(read('vendor/supabase-2.112.4.min.js'));
  w.eval(read('theme.js'));
  if (name === 'index') w.eval(read('access.js'));
  w.eval(read(name === 'index' ? 'app.js' : 'public.js'));
  t.after(() => { w.close(); assert.deepEqual(errors, []); });
  const wait = async predicate => {
    for (let i=0; i<100; i++) {
      if (predicate()) return;
      await delay(5);
    }
    assert.fail(String(predicate) + ' ' + ['setup-message', 'login-error', 'public-form-message']
      .map(id => get(id)?.textContent).join(' ') + ' ' + calls.map(c => c.path));
  };
  const login = async () => {
    await wait(() => !get('login-screen').hidden);
    get('login-email').value = user.email;
    get('login-password').value = ' mock password ';
    get('show-password').click();
    assert.equal(get('login-password').type, 'text');
    get('login-form').requestSubmit();
    await wait(() => get('login-form')?.getAttribute('aria-busy') !== 'true');
    assert.equal(calls.find(c => c.path.endsWith('/token')).body.password, ' mock password ');
  };
  return { w, get, wait, login, calls };
}

for (const enrolled of [false, true]) {
  test('Admin waits for verified MFA, enrolled=' + enrolled, async t => {
    const { get, login, calls, wait, w } = await page(t, 'index', { enrolled });
    await login();
    assert.equal(get('mfa-form').hidden, false);
    assert.equal(get('app-shell').hidden, true);
    assert.equal(w.sessionStorage.getItem('team-jm-internal-v1'), null);
    if (!enrolled) {
      get('mfa-enroll').click();
      await wait(() => !get('mfa-challenge').hidden);
      assert.equal(get('mfa-secret').textContent, 'mock-secret');
    }
    get('mfa-code').value = '000000';
    get('mfa-form').requestSubmit();
    await wait(() => get('login-error').textContent.length > 0);
    assert.ok(!calls.some(c => c.path === '/rest/v1/members'));
    get('mfa-code').value = '123456';
    get('mfa-form').requestSubmit();
    await wait(() => !get('app-shell').hidden);
    assert.equal(get('mfa-secret').textContent, '');
    assert.ok(!get('import-button').hidden);
    assert.ok(w.sessionStorage.getItem('team-jm-internal-v1'));
    assert.equal(w.localStorage.getItem('team-jm-internal-v1'), null);
    w.Date.now = () => Date.now() + 16 * 60 * 1000;
    w.dispatchEvent(new w.Event('pageshow'));
    assert.equal(get('app-shell'), null);
    assert.equal(w.sessionStorage.getItem('team-jm-internal-v1'), null);
    await wait(() => calls.some(c => c.path.endsWith('/logout')));
  });
}

for (const role of ['staff', 'viewer']) {
  test('Role permissions for ' + role, async t => {
    const { get, login, calls } = await page(t, 'index', { role });
    await login();
    assert.ok(!get('app-shell').hidden);
    assert.ok(get('import-button').hidden);
    assert.equal(get('new-member-button').hidden, role === 'viewer');
    assert.equal(calls.some(c => c.path.endsWith('/public_requests')), role === 'staff');
    get('logout-button').click();
    assert.equal(get('app-shell'), null);
  });
}

test('Expired sessions do not reload private records', async t => {
  const { get, wait, calls } = await page(t, 'index', { saved: { age: 901000, level: 'aal2' } });
  await wait(() => !get('login-screen').hidden);
  assert.ok(!calls.some(c => c.path.startsWith('/rest')));
});

test('A restored admin session still requires the second factor', async t => {
  const { get, wait, calls } = await page(t, 'index', { saved: { age: 1000, level: 'aal1' } });
  await wait(() => !get('mfa-form').hidden);
  assert.ok(get('app-shell').hidden);
  assert.ok(!calls.some(c => c.path.endsWith('/members')));
});

test('Unrecognised roles cannot open the dashboard', async t => {
  const { login, get, calls } = await page(t, 'index', { role: 'unknown' });
  await login();
  assert.equal(get('app-shell'), null);
  assert.ok(!calls.some(c => c.path.endsWith('/members')));
});

test('A recovery link without its verifier fails closed', async t => {
  const { get, wait, calls } = await page(t, 'index', { search: '?code=mock-code' });
  await wait(() => get('app-shell') === null);
  assert.ok(!calls.some(c => c.path.startsWith('/rest')));
});

test('Password recovery requires a browser verifier and never opens the dashboard', async t => {
  const start = await page(t, 'index', { role: 'staff' });
  await start.wait(() => !start.get('login-screen').hidden);
  start.get('forgot-password').click();
  start.get('recovery-email').value = 'test@example.invalid';
  start.get('recovery-form').requestSubmit();
  await start.wait(() => start.get('login-status').textContent !== '');
  const recover = start.calls.find(c => c.path.endsWith('/recover'));
  assert.equal(recover.url.searchParams.get('redirect_to'), origin + 'index.html');
  assert.ok(recover.body.code_challenge);
  const verifier = start.w.localStorage.getItem('team-jm-internal-v1-code-verifier');
  const admin = await page(t, 'index', { verifier, search: '?code=mock-admin-code' });
  await admin.wait(() => !admin.get('mfa-form').hidden);
  assert.ok(admin.get('new-password-form').hidden);
  admin.get('mfa-code').value = '123456';
  admin.get('mfa-form').requestSubmit();
  await admin.wait(() => !admin.get('new-password-form').hidden);
  assert.ok(!admin.calls.some(c => c.path.endsWith('/members')));
  const { w, get, wait, calls } = await page(t, 'index', { role: 'staff', verifier, search: '?code=mock-code' });
  await wait(() => !get('new-password-form').hidden);
  assert.equal(w.location.search, '');
  get('new-password').value = 'new-test-12345';
  get('confirm-password').value = 'wrong-value-1234';
  get('new-password-form').requestSubmit();
  await wait(() => !!get('login-error').textContent);
  assert.ok(!calls.some(c => c.body.password));
  get('confirm-password').value = 'new-test-12345';
  get('new-password-form').requestSubmit();
  await wait(() => calls.some(c => c.path.endsWith('/logout')));
  assert.equal(calls.filter(c => c.body.password).length, 1);
  assert.ok(!calls.some(c => c.path.endsWith('/members')));
});

test('All request types, cash, correct fields, IBAN, confirmations and reset', async t => {
  const { w, get, wait, calls } = await page(t, 'public');
  await wait(() => !get('public-submit-button').disabled);
  const change = (id, value) => {
    get(id).value = value;
    get(id).dispatchEvent(new w.Event('change'));
  };
  let clipboard;
  w.navigator.clipboard = { writeText: async value => { clipboard = value; } };
  get('copy-iban').click();
  assert.equal(clipboard, get('public-iban').textContent.replace(/\s/g, ''));
  assert.equal(clipboard.length, 25);
  for (const field of ['optional', 'postal', 'locality', 'contact', 'nif', 'message']) {
    assert.equal(get('public-' + field), null);
  }
  for (const [type, method, caption, receipt = false] of [
    ['membership','Dinheiro','Pedir adesão'], ['membership','Transferência bancária','Pedir adesão'],
    ['quota','MB WAY','Comunicar pagamento'], ['donation','Transferência bancária','Comunicar donativo'],
    ['donation','MB WAY','Comunicar donativo',true]
  ]) {
    change('public-payment-method','Dinheiro');
    change('public-request-type',type);
    if (type !== 'membership') assert.notEqual(get('public-payment-method').value,'Dinheiro');
    change('public-payment-method',method);
    assert.equal(get('public-submit-button').textContent,caption);
    assert.equal(get('public-payment-fields').hidden,method === 'Dinheiro');
    assert.equal(get('public-amount').required,type === 'donation');
    assert.equal(get('public-member-number').required,type === 'quota');
    assert.equal(get('public-name-field').hidden, type === 'quota');
    assert.equal(get('public-name').required, type !== 'quota');
    assert.equal(get('public-address-field').hidden, type !== 'membership');
    assert.equal(get('public-donation-receipt').hidden, type !== 'donation');
    assert.equal(get('public-transfer').hidden,method !== 'Transferência bancária');
    assert.equal(get('public-mbway').hidden,method !== 'MB WAY');
    const form = get('public-request-form');
    assert.ok(!form.checkValidity());
    if (type !== 'quota') get('public-name').value = 'Teste';
    if (type === 'membership') get('public-address').value = 'Teste';
    get('public-email').value = 'example@example.invalid';
    get('public-member-number').value = '33';
    get('public-payment-reference').value = 'Ref';
    if (type === 'donation') get('public-amount').value = '32';
    get('public-consent').checked = true;
    assert.ok(form.checkValidity());
    if (type === 'donation') {
      get('public-donation-receipt').click();
      assert.equal(get('public-address-field').hidden, false);
      assert.equal(get('public-address').required, true);
      assert.ok(!form.checkValidity());
      get('public-address').value = 'Teste';
      if (!receipt) get('public-donation-receipt').click();
      assert.ok(form.checkValidity());
    }
    form.requestSubmit();
    await wait(() => !get('public-success').hidden);
    const payload = calls.at(-1).body.payload;
    assert.equal(payload.payment_method,method);
    assert.equal('name' in payload, type !== 'quota');
    assert.equal('address' in payload, type === 'membership' || receipt);
    for (const key of ['postal', 'locality', 'contact', 'nif', 'message']) assert.ok(!(key in payload));
    assert.equal(payload.amount,type === 'donation' ? '32' : '12.00');
    assert.equal(payload.member_number,type === 'quota' ? '33' : undefined);
    assert.equal(payload.payment_date === null, method === 'Dinheiro');
    assert.equal(get('public-request-reference').textContent,'PED-54');
    assert.match(get('public-email-status').textContent,/guardado/);
    get('public-new-request').click();
    assert.equal(get('public-request-type').value,'membership');
    assert.ok(!get('public-consent').checked);
  }
  assert.equal(calls.length, 5);
});
