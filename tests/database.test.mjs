import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('Public payments, profile visibility, MFA and role checks in an empty PostgreSQL database', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const rows = async (sql, args) => (await db.query(sql, args)).rows;
  const ids = { admin: crypto.randomUUID(), staff: crypto.randomUUID(), viewer: crypto.randomUUID() };
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create function auth.jwt() returns jsonb language sql stable as
      $$select current_setting('request.jwt.claims', true)::jsonb$$;
    create function auth.uid() returns uuid language sql stable as
      $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema auth to authenticated, anon;
  `);
  for (const file of ['schema.sql', 'migrations/005_email_optional_receipts.sql',
    'migrations/006_gmail_delivery_claim.sql', 'migrations/007_membership_payments.sql',
    'migrations/008_admin_mfa.sql']) {
    await db.exec(readFileSync(new URL('../supabase/' + file, import.meta.url), 'utf8'));
  }
  for (const [role, id] of Object.entries(ids)) {
    await rows('insert into auth.users(id,email) values ($1,$2)', [id, role + '@example.invalid']);
    await rows('update public.app_users set role=$1 where user_id=$2', [role, id]);
  }
  await db.exec("insert into public.members(name) values ('Teste'); set role anon");
  const payment = { request_type: 'membership', name: 'Teste', address: 'Teste', consent: true,
    email: 'test@example.invalid', payment_method: 'Dinheiro', amount: '12.00' };
  const submit = async data => (await rows('select public.submit_public_request($1) as request',
    [JSON.stringify(data)]))[0].request;
  const request = await submit(payment);
  assert.equal(request.status, 'pending');
  const transfer = { ...payment, payment_method: 'MB WAY', payment_date: '2026-01-01', payment_reference: 'Teste' };
  const donation = await submit({ ...transfer, request_type: 'donation', amount: '25.00' });
  const quota = await submit({ ...transfer, request_type: 'quota', member_number: '1', quota_year: '2026' });
  await assert.rejects(submit({ ...payment, request_type: 'donation' }), /pagamento/);
  await assert.rejects(submit({ ...payment, consent: false }), /dados/);
  await assert.rejects(rows('select * from public.members'), { code: '42501' });
  await db.exec('reset role; set role authenticated');
  async function session(role, aal) {
    await rows("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: ids[role], aal })]);
  }
  const approve = received => rows("select public.review_public_request($1,'approve',null,true,$2) as result",
    [request.id, received]);
  for (const level of ['aal1', undefined]) {
    await session('admin', level);
    assert.deepEqual(await rows('select role from public.app_users'), [{ role: 'admin' }]);
    for (const table of ['members', 'receipts', 'public_requests']) {
      assert.equal((await rows('select * from public.' + table)).length, 0);
    }
    await assert.rejects(rows("insert into public.members(name) values ('Outro')"), { code: '42501' });
    await assert.rejects(approve(true), { code: '42501' });
    await assert.rejects(rows("select public.admin_import_members('[]')"), { code: '42501' });
    await assert.rejects(rows("select public.issue_receipt('{}')"), { code: '42501' });
    await assert.rejects(rows("select team_jm_private.issue_receipt('{}')"), { code: '42501' });
  }
  await session('viewer', 'aal1');
  assert.equal((await rows('select * from public.members')).length, 1);
  assert.equal((await rows('select * from public.public_requests')).length, 0);
  await assert.rejects(approve(true), { code: '42501' });
  await session('staff', 'aal1');
  assert.equal((await rows('select * from public.public_requests')).length, 3);
  await assert.rejects(approve(false), /dinheiro/);
  await assert.rejects(rows("select public.admin_import_members('[]')"), { code: '42501' });
  await session('admin', 'aal2');
  assert.equal((await rows('select * from public.app_users')).length, 3);
  assert.equal((await approve(true))[0].result.status, 'approved');
  assert.equal((await rows('select * from public.members')).length, 2);
  assert.equal((await rows('select * from public.receipts')).length, 1);
  await assert.rejects(approve(true), /revisto/);
  await session('staff', 'aal1');
  for (const item of [donation, quota]) {
    const [{ result }] = await rows("select public.review_public_request($1,'approve') as result", [item.id]);
    assert.ok(result.receipt_id);
  }
  assert.equal((await rows('select * from public.receipts')).length, 3);
  assert.equal((await rows('select dues from public.members where member_number = 1'))[0].dues['2026'], 'Pago');
  await session('admin', 'aal1');
  assert.equal((await rows('select * from public.receipts')).length, 0);
});
