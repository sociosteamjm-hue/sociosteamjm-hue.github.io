import { readFileSync } from 'node:fs';

// Keep the interactive sandbox and the database tests on the same migrations.
const files = [
  'schema.sql',
  'migrations/005_email_optional_receipts.sql',
  'migrations/006_gmail_delivery_claim.sql',
  'migrations/007_membership_payments.sql',
  'migrations/008_admin_mfa.sql',
  'migrations/009_minimal_public_requests.sql'
];

export const setup = [`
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
`, ...files.map(file => readFileSync(new URL('../supabase/' + file, import.meta.url), 'utf8'))];
