-- Run after 008. A missing donation address means no receipt was requested.
-- A quota uses the member record only during authenticated review.
begin;

alter table public.public_requests
  alter column name drop not null,
  alter column address drop not null,
  add constraint public_requests_identity_by_type check (
    (request_type = 'quota' or name is not null)
    and (request_type <> 'membership' or address is not null)
  );

create or replace function public.submit_public_request(payload jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  kind public.public_request_type;
  payer text;
  street text;
  mail text := pg_catalog.lower(nullif(pg_catalog.btrim(payload ->> 'email'), ''));
  method text := nullif(pg_catalog.btrim(payload ->> 'payment_method'), '');
  reference text;
  paid_on date;
  total numeric;
  number_text text;
  member_no bigint;
  dues_year integer;
  submitted public.public_requests%rowtype;
begin
  if payload is null or pg_catalog.jsonb_typeof(payload) <> 'object'
    or nullif(pg_catalog.btrim(payload ->> 'website'), '') is not null then
    raise exception 'Não foi possível validar o pedido.' using errcode = '22023';
  end if;
  if (payload -> 'consent') is distinct from 'true'::jsonb then
    raise exception 'É necessário aceitar o tratamento dos dados para enviar o pedido.' using errcode = '22023';
  end if;
  if mail is null or pg_catalog.strpos(mail, '@') < 2 or pg_catalog.length(mail) > 320 then
    raise exception 'Indique um email válido.' using errcode = '22023';
  end if;
  if (select count(*) from public.public_requests r where pg_catalog.lower(r.email) = mail
      and r.submitted_at >= pg_catalog.clock_timestamp() - interval '1 hour') >= 5 then
    raise exception 'Foram enviados demasiados pedidos para este email. Tente novamente mais tarde.';
  end if;

  begin
    kind := pg_catalog.btrim(coalesce(payload ->> 'request_type', ''))::public.public_request_type;
  exception when invalid_text_representation then
    raise exception 'Selecione um tipo de pedido válido.' using errcode = '22023';
  end;

  if kind = 'quota' then
    -- Do not reveal whether the number or email exists to anonymous callers.
    number_text := pg_catalog.btrim(coalesce(payload ->> 'member_number', ''));
    if number_text !~ '^[1-9][0-9]*$' then
      raise exception 'Indique um número de sócio válido.' using errcode = '22023';
    end if;
    member_no := number_text::bigint;
    if coalesce(payload ->> 'quota_year', '') !~ '^[0-9]{4}$' then
      raise exception 'Selecione um ano de quota válido.' using errcode = '22023';
    end if;
    dues_year := (payload ->> 'quota_year')::integer;
    if dues_year not between 1900 and 2200 then
      raise exception 'O ano da quota está fora do intervalo permitido.' using errcode = '22023';
    end if;
  else
    payer := nullif(pg_catalog.btrim(payload ->> 'name'), '');
    street := nullif(pg_catalog.btrim(payload ->> 'address'), '');
    if payer is null or pg_catalog.length(payer) > 200 then
      raise exception 'Indique o nome da pessoa ou entidade.' using errcode = '22023';
    end if;
    if kind = 'membership' then
      dues_year := extract(year from current_date)::integer;
    end if;
    if (kind = 'membership' or payload ? 'address') and
       (street is null or pg_catalog.length(street) > 500) then
      raise exception 'Indique a morada completa.' using errcode = '22023';
    end if;
  end if;

  if method is null or (method not in ('Transferência bancária', 'MB WAY')
      and not (kind = 'membership' and method = 'Dinheiro')) then
    raise exception 'Selecione um método de pagamento válido.' using errcode = '22023';
  end if;
  if method <> 'Dinheiro' then
    reference := nullif(pg_catalog.btrim(payload ->> 'payment_reference'), '');
    if reference is null or pg_catalog.length(reference) > 120 then
      raise exception 'Indique a referência ou descrição do pagamento.' using errcode = '22023';
    end if;
    paid_on := nullif(payload ->> 'payment_date', '')::date;
    if paid_on is null or not pg_catalog.isfinite(paid_on) or paid_on > current_date then
      raise exception 'Indique uma data de pagamento válida.' using errcode = '22023';
    end if;
  end if;
  total := (payload ->> 'amount')::numeric;
  if total is null or total < 0.01 or total > 9999999999.99 then
    raise exception 'Indique um valor válido.' using errcode = '22023';
  end if;

  insert into public.public_requests (
    request_type, member_number, quota_year, name, address, email,
    amount, payment_method, payment_date, payment_reference
  ) values (kind, member_no, dues_year, payer, street, mail, total, method, paid_on, reference)
  returning * into submitted;

  return pg_catalog.jsonb_build_object('id', submitted.id, 'request_number', submitted.request_number,
    'status', submitted.status);
exception
  when invalid_datetime_format or datetime_field_overflow then
    raise exception 'Indique uma data de pagamento válida.' using errcode = '22023';
  when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Os dados enviados não são válidos.' using errcode = '22023';
end;
$$;

-- Retain the MFA gate and delegate the atomic decision to the private function
-- installed by 008. The receipt RPC falls back to the member's name and address.
create or replace function public.review_public_request(
  p_request_id uuid, p_decision text, p_review_notes text default null,
  p_issue_receipt boolean default true, p_cash_received boolean default false
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  item public.public_requests%rowtype;
begin
  if not public.internal_access_allowed() or public.current_app_role() not in ('admin','staff') then
    raise exception 'Acesso não autorizado.' using errcode = '42501';
  end if;
  if p_decision is null then
    raise exception 'Indique uma decisão.' using errcode = '22023';
  end if;
  if pg_catalog.lower(pg_catalog.btrim(p_decision)) = 'approve' then
    select * into item from public.public_requests
      where id = p_request_id and status = 'pending' for update;
    if item.request_type = 'quota' and item.name is null then
      perform 1 from public.members m where m.member_number = item.member_number and not m.removed
        and pg_catalog.lower(pg_catalog.btrim(m.email)) = item.email for update;
      if not found then
        raise exception 'Confirme o número de sócio e o email na ficha do sócio antes de aprovar.';
      end if;
    elsif item.request_type = 'donation' and item.address is null then
      p_issue_receipt := false;
    end if;
  end if;
  return team_jm_private.review_public_request(
    p_request_id, p_decision, p_review_notes, p_issue_receipt, p_cash_received
  );
end;
$$;

notify pgrst, 'reload schema';
commit;
