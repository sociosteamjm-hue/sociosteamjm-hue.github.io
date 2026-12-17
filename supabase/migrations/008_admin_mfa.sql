-- Apply once after 007, only when every client of this database supports MFA.
-- An administrator needs to read their own role at aal1 to start enrollment.
begin;

create function public.internal_access_allowed()
returns boolean
language sql stable
set search_path = ''
as $$
  select case public.current_app_role()
    when 'admin' then coalesce(auth.jwt() ->> 'aal' = 'aal2', false)
    when 'staff' then true
    when 'viewer' then true
    else false
  end
$$;
revoke all on function public.internal_access_allowed() from public, anon;
grant execute on function public.internal_access_allowed() to authenticated;

-- Restrictive policies are combined with the existing role-specific policies.
create policy profile_mfa on public.app_users as restrictive for select to authenticated
  using (user_id = (select auth.uid()) or (select public.internal_access_allowed()));
create policy members_mfa on public.members as restrictive for all to authenticated
  using ((select public.internal_access_allowed()))
  with check ((select public.internal_access_allowed()));
create policy receipts_mfa on public.receipts as restrictive for all to authenticated
  using ((select public.internal_access_allowed()));
create policy requests_mfa on public.public_requests as restrictive for all to authenticated
  using ((select public.internal_access_allowed()));

-- SECURITY DEFINER operations do not inherit RLS. Keep their existing role checks
-- and transaction bodies private and enforce the additional check at each entry.
create schema team_jm_private;
revoke all on schema team_jm_private from public, anon, authenticated;
alter function public.admin_import_members(jsonb, boolean) set schema team_jm_private;
alter function public.issue_receipt(jsonb) set schema team_jm_private;
alter function public.review_public_request(uuid, text, text, boolean, boolean) set schema team_jm_private;
revoke all on all functions in schema team_jm_private from public, anon, authenticated;

create function public.admin_import_members(payload jsonb, replace_existing boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not public.internal_access_allowed() then
    raise exception 'Autenticação adicional necessária.' using errcode = '42501';
  end if;
  return team_jm_private.admin_import_members(payload, replace_existing);
end;
$$;

create function public.issue_receipt(payload jsonb)
returns public.receipts language plpgsql security definer set search_path = ''
as $$
begin
  if not public.internal_access_allowed() then
    raise exception 'Autenticação adicional necessária.' using errcode = '42501';
  end if;
  return team_jm_private.issue_receipt(payload);
end;
$$;

create function public.review_public_request(
  p_request_id uuid, p_decision text, p_review_notes text default null,
  p_issue_receipt boolean default true, p_cash_received boolean default false
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not public.internal_access_allowed() then
    raise exception 'Autenticação adicional necessária.' using errcode = '42501';
  end if;
  return team_jm_private.review_public_request(
    p_request_id, p_decision, p_review_notes, p_issue_receipt, p_cash_received
  );
end;
$$;

revoke all on function public.admin_import_members(jsonb, boolean),
  public.issue_receipt(jsonb), public.review_public_request(uuid, text, text, boolean, boolean)
  from public, anon;
grant execute on function public.admin_import_members(jsonb, boolean),
  public.issue_receipt(jsonb), public.review_public_request(uuid, text, text, boolean, boolean)
  to authenticated;
notify pgrst, 'reload schema';
commit;
