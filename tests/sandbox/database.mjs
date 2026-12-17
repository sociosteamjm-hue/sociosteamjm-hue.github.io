// Only bundled in the offline test file. Nothing here contacts Supabase.
export const profiles = ['admin', 'staff', 'viewer'];
export const password = 'Teste-JM-2026';
export const code = '123456';

export async function createSandbox(db, setup, onSubmit = () => {}) {
  for (const sql of setup) await db.exec(sql);
  const accounts = new Map();
  for (const role of profiles) {
    const user = { id: crypto.randomUUID(), email: role + '@example.invalid' };
    accounts.set(user.email, user);
    await db.query('insert into auth.users(id,email) values ($1,$2)', [user.id, user.email]);
    await db.query('update public.app_users set role=$1 where user_id=$2', [role, user.id]);
  }

  // Set a transaction-local identity for each operation. In particular a public
  // request must always run as anon even when the other screen is signed in.
  function run(user, aal, sql, args) {
    return db.transaction(async tx => {
      await tx.exec(user ? 'set local role authenticated' : 'set local role anon');
      await tx.query("select set_config('request.jwt.claims', $1, true)",
        [JSON.stringify(user ? { sub: user.id, aal } : {})]);
      const { rows } = await tx.query(sql, args);
      return rows.map(row => row.result);
    });
  }

  // Use Postgres JSON for the API boundary, preserving dates and sub-millisecond
  // updated_at values for optimistic concurrency checks in the member editor.
  function createClient() {
    let user = null;
    let aal = 'aal1';
    const current = () => ({ data: { session: user ? { user, access_token: aal } : null } });
    const query = (sql, args) => run(user, aal, sql, args);
    const one = async (sql, args) => ({ data: (await query(sql, args))[0] ?? null });

    const auth = {
      getSession: current,
      onAuthStateChange() {},
      signOut() { user = null; aal = 'aal1'; },
      signInWithPassword(input) {
        const account = accounts.get(input.email.toLowerCase());
        if (!account || input.password !== password) return { error: { code: 'invalid_credentials' } };
        user = account;
        aal = 'aal1';
        return current();
      },
      mfa: {
        getAuthenticatorAssuranceLevel: () => ({ data: { currentLevel: aal, nextLevel: 'aal2' } }),
        listFactors: () => ({ data: { totp: [{ id: 'demo', friendly_name: 'Teste local' }] } }),
        challengeAndVerify(input) {
          if (!user || input.factorId !== 'demo' || input.code !== code) return { error: true };
          aal = 'aal2';
          return current();
        }
      }
    };

    // Implement only the query shapes used by app.js and access.js. Never put
    // form values or client-supplied identifiers in SQL text.
    function from(table) {
      const reads = {
        members: 'select to_jsonb(m) as result from public.members m order by member_number',
        receipts: 'select to_jsonb(r) as result from public.receipts r order by receipt_number desc',
        public_requests: 'select to_jsonb(p) as result from public.public_requests p order by submitted_at desc'
      };
      const filters = {};
      let insert = false;
      let changes;
      return {
        select() { return this; },
        order() { return this; },
        eq(key, value) { filters[key] = value; return this; },
        update(data) { changes = data; return this; },
        insert(data) { insert = true; changes = data; return this; },
        async range(first, last) {
          if (!Object.hasOwn(reads, table)) throw new Error('Tabela inválida.');
          return { data: await query(reads[table] + ' limit $1 offset $2', [last - first + 1, first]) };
        },
        single() { return this.maybeSingle(); },
        maybeSingle() {
          if (table === 'app_users') {
            return one('select to_jsonb(u) as result from public.app_users u where user_id=$1', [filters.user_id]);
          }
          if (table !== 'members' || !changes) throw new Error('Operação inválida.');
          const fields = ['name', 'contact', 'nif', 'locality', 'address', 'postal', 'email',
            'payment_mode', 'registration_date', 'notes', 'dues', 'removed']
            .filter(key => Object.hasOwn(changes, key));
          const values = fields.map(key => key === 'dues' ? JSON.stringify(changes[key]) : changes[key]);
          const params = fields.map((_, i) => '$' + (i + 1));
          const returning = ' returning to_jsonb(m) as result';
          if (insert) {
            return one(`insert into public.members as m (${fields}) values (${params})` + returning, values);
          }
          const assignments = fields.map((field, i) => field + '=' + params[i]);
          const id = values.push(filters.id);
          const timestamp = values.push(filters.updated_at);
          return one(`update public.members as m set ${assignments} where id=$${id} and updated_at=$${timestamp}`
            + returning, values);
        }
      };
    }

    function rpc(name, data) {
      switch (name) {
        case 'review_public_request':
          return one('select public.review_public_request($1,$2,$3,$4,$5) as result', [
            data.p_request_id, data.p_decision, data.p_review_notes, data.p_issue_receipt, data.p_cash_received
          ]);
        case 'issue_receipt':
          return one('select to_jsonb(public.issue_receipt($1)) as result', [JSON.stringify(data.payload)]);
        case 'admin_import_members':
          return one('select public.admin_import_members($1,$2) as result',
            [JSON.stringify(data.payload), data.replace_existing]);
        default: throw new Error('Operação inválida.');
      }
    }

    async function invoke(name, { body }) {
      if (name === 'send-email') return { data: { ok: true, simulated: true } };
      if (name !== 'submit-public-request') throw new Error('Operação inválida.');
      const [request] = await run(null, null, 'select public.submit_public_request($1) as result',
        [JSON.stringify(body.payload)]);
      onSubmit(request);
      return { data: { ...request, email_status: 'simulated' } };
    }
    return { auth, from, rpc, functions: { invoke } };
  }

  await db.exec(`
    insert into public.members(name,email,address,locality,registration_date,dues)
    select name, address_id || '@example.invalid', 'Rua de Exemplo, ' || n, town, current_date - n * 7,
      jsonb_build_object(extract(year from current_date)::int::text, 'Pendente')
    from (values (1,'Leonor Silva','leonor','Batalha'), (2,'Diogo Lopes','diogo','Leiria'),
      (3,'Matilde Alves','matilde','Porto de Mós'), (4,'Tomás Rocha','tomas','Fátima'),
      (5,'Ana Duarte','ana','Marinha Grande'), (6,'Afonso Costa','afonso','Ourém'))
      as sample(n,name,address_id,town) order by n;
  `);
  const staff = accounts.get('staff@example.invalid');
  const today = new Date().toISOString().slice(0, 10);
  const payment = { payment_method: 'Transferência bancária', amount: '12.00',
    payment_date: today, payment_reference: 'TESTE', consent: true, address: 'Rua de Exemplo, 7' };
  const submit = async data => (await run(null, null, 'select public.submit_public_request($1) as result',
    [JSON.stringify({ ...payment, ...data })]))[0];
  const approve = id => run(staff, 'aal1', "select public.review_public_request($1,'approve') as result", [id]);
  const members = await run(staff, 'aal1', 'select to_jsonb(m) as result from public.members m order by member_number');
  for (const member of members.slice(1, 4)) {
    const request = await submit({ request_type: 'quota', member_number: member.member_number,
      quota_year: today.slice(0, 4), name: member.name, address: member.address, email: member.email });
    await approve(request.id);
  }
  await submit({ request_type: 'membership', name: 'Dinis Sousa', email: 'dinis@example.invalid',
    payment_method: 'Dinheiro', payment_date: null, payment_reference: null });
  await submit({ request_type: 'donation', name: 'Clube Exemplo', email: 'clube@example.invalid',
    payment_method: 'MB WAY', amount: '25.00' });
  return { createClient };
}
