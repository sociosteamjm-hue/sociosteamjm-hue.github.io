import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const config = readFileSync(new URL('../supabase-config.js', import.meta.url), 'utf8');
const url = config.match(/supabaseUrl:\s*'(https:\/\/[a-z0-9]+\.supabase\.co)'/)?.[1];
const apikey = config.match(/supabaseAnonKey:\s*'(sb_publishable_[\w-]+)'/)?.[1];
if (!url || !apikey) throw new Error('Expected the public Supabase URL and publishable key.');

async function check(path, status, field, value) {
  const response = await fetch(url + path, {
    headers: { apikey }, redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => null);
  if (response.status !== status || body?.[field] !== value) {
    throw new Error('Unexpected response for ' + path + ' (HTTP ' + response.status + ')');
  }
}

for (let attempt = 1; ; attempt++) {
  try {
    await check('/auth/v1/health', 200, 'name', 'GoTrue');
    // PostgreSQL insufficient_privilege confirms the database answered.
    // Never grant anonymous access to make this check pass.
    await check('/rest/v1/members?select=id&limit=0', 401, 'code', '42501');
    console.log('Auth responded and PostgreSQL denied anonymous member access as expected.');
    break;
  } catch (error) {
    if (attempt === 3) throw error;
    console.warn(error.message);
    await sleep(10000);
  }
}
