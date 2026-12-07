-- =============================================================================
-- Split de Pagamentos V1 — Mercado Pago Marketplace (Zero Trust)
-- =============================================================================
-- * Schema privado: guarda tokens OAuth de locadores cifrados com AES-256
--   via Supabase Vault (mp_oauth_chave). Invisível ao PostgREST (anon/auth).
-- * public.config_tarifas_pagamento: fonte única de verdade de taxas
--   (10% fixo AlugApp + tarifas de pagamento Mercado Pago), editável via
--   RPC auditada (admin_atualizar_tarifa_pagamento) ou rotina diária.
-- * public.item: controle opt-in de parcelamento por anúncio
--   (permite_parcelamento, max_parcelas).
-- * public.transacao_aluguel / public.pagamento: decomposição completa em
--   centavos (valor_locador_centavos, taxa_alugapp_centavos,
--   taxa_gateway_estimada_centavos, taxa_gateway_real_centavos,
--   total_pago_com_juros_centavos) mantendo compatibilidade com legado.
-- * fn_solicitacao_protege_colunas (SECURITY INVOKER preservado, #187):
--   exige conta Mercado Pago conectada no aceite (pendente -> aguardando_pagamento).
-- * mp_processar_pagamento_server: valida também coerência do método pago e
--   persiste taxas reais retornadas pelo Mercado Pago.
--
-- Idempotente: pode ser executada mais de uma vez com segurança.
-- Desfazer: supabase/rollback/20261206_split_pagamentos_mp_v1_rollback.sql
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Schema privado, chave no Vault e tabela contas_recebedor
-- -----------------------------------------------------------------------------
create schema if not exists privado;
revoke all on schema privado from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'mp_oauth_chave') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'mp_oauth_chave',
      'Chave de criptografia dos tokens OAuth de pagamentos (AlugApp). Não apagar.'
    );
  end if;
end $$;

create or replace function privado.chave_mp_oauth()
returns text
language sql stable security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'mp_oauth_chave';
$$;

create or replace function privado.cifrar_token_mp(p_texto text)
returns text
language sql stable security definer
set search_path = ''
as $$
  select case
    when p_texto is null or btrim(p_texto) = '' then null
    when p_texto like 'enc:v1:%' then p_texto
    else 'enc:v1:' || replace(
      encode(
        extensions.pgp_sym_encrypt(p_texto, privado.chave_mp_oauth(), 'cipher-algo=aes256'),
        'base64'
      ),
      E'\n',
      ''
    )
  end;
$$;

create or replace function privado.decifrar_token_mp(p_cifrado text)
returns text
language sql stable security definer
set search_path = ''
as $$
  select case
    when p_cifrado is null or btrim(p_cifrado) = '' then null
    when p_cifrado like 'enc:v1:%' then extensions.pgp_sym_decrypt(
      decode(substr(p_cifrado, length('enc:v1:') + 1), 'base64'),
      privado.chave_mp_oauth()
    )
    else null
  end;
$$;

revoke all on function privado.chave_mp_oauth() from public, anon, authenticated;
revoke all on function privado.cifrar_token_mp(text) from public, anon, authenticated;
revoke all on function privado.decifrar_token_mp(text) from public, anon, authenticated;

create table if not exists privado.contas_recebedor (
  id                     bigserial primary key,
  idusuario              bigint not null references public.users(id) on delete cascade,
  gateway                text not null default 'mercadopago',
  external_account_id    text not null,
  access_token_enc       text,
  refresh_token_enc      text,
  token_expira_em        timestamptz,
  dados_bancarios_resumo jsonb not null default '{}'::jsonb,
  status                 text not null default 'ativa'
                           check (status in ('pendente', 'ativa', 'revogada', 'bloqueada')),
  criado_em              timestamptz not null default now(),
  atualizado_em          timestamptz not null default now(),
  unique (idusuario, gateway)
);

create index if not exists idx_contas_recebedor_gateway_ext
  on privado.contas_recebedor (gateway, external_account_id);

revoke all on table privado.contas_recebedor from public, anon, authenticated;
grant all on table privado.contas_recebedor to service_role;
grant usage, select on sequence privado.contas_recebedor_id_seq to service_role;

-- -----------------------------------------------------------------------------
-- 2. RPCs internas (service_role) e RPCs públicas seguras (Zero Trust)
-- -----------------------------------------------------------------------------
create or replace function public.mp_salvar_conta_recebedor_server(
  p_idusuario           bigint,
  p_gateway             text,
  p_external_account_id text,
  p_access_token        text,
  p_refresh_token       text,
  p_token_expira_em     timestamptz,
  p_resumo              jsonb default '{}'::jsonb,
  p_status              text default 'ativa'
)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_status not in ('pendente', 'ativa', 'revogada', 'bloqueada') then
    raise exception 'Status de conta recebedor inválido' using errcode = '22023';
  end if;

  insert into privado.contas_recebedor (
    idusuario, gateway, external_account_id, access_token_enc, refresh_token_enc,
    token_expira_em, dados_bancarios_resumo, status, atualizado_em
  ) values (
    p_idusuario,
    lower(trim(p_gateway)),
    trim(p_external_account_id),
    privado.cifrar_token_mp(p_access_token),
    privado.cifrar_token_mp(p_refresh_token),
    p_token_expira_em,
    coalesce(p_resumo, '{}'::jsonb),
    p_status,
    now()
  )
  on conflict (idusuario, gateway) do update
  set external_account_id    = excluded.external_account_id,
      access_token_enc       = coalesce(excluded.access_token_enc, privado.contas_recebedor.access_token_enc),
      refresh_token_enc      = coalesce(excluded.refresh_token_enc, privado.contas_recebedor.refresh_token_enc),
      token_expira_em        = coalesce(excluded.token_expira_em, privado.contas_recebedor.token_expira_em),
      dados_bancarios_resumo = coalesce(excluded.dados_bancarios_resumo, privado.contas_recebedor.dados_bancarios_resumo),
      status                 = excluded.status,
      atualizado_em          = now();
end;
$$;

create or replace function public.mp_obter_credencial_recebedor_server(
  p_idusuario bigint,
  p_gateway   text default 'mercadopago'
)
returns table (
  external_account_id text,
  access_token        text,
  refresh_token       text,
  token_expira_em     timestamptz,
  status              text
)
language sql stable security definer
set search_path = ''
as $$
  select
    c.external_account_id,
    privado.decifrar_token_mp(c.access_token_enc) as access_token,
    privado.decifrar_token_mp(c.refresh_token_enc) as refresh_token,
    c.token_expira_em,
    c.status
  from privado.contas_recebedor c
  where c.idusuario = p_idusuario
    and c.gateway = lower(trim(p_gateway))
  limit 1;
$$;

create or replace function public.mp_marcar_status_recebedor_server(
  p_idusuario bigint,
  p_gateway   text,
  p_status    text
)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_status not in ('pendente', 'ativa', 'revogada', 'bloqueada') then
    raise exception 'Status inválido' using errcode = '22023';
  end if;

  update privado.contas_recebedor
  set status = p_status,
      atualizado_em = now()
  where idusuario = p_idusuario
    and gateway = lower(trim(p_gateway));
end;
$$;

create or replace function public.mp_obter_usuario_por_mp_account_server(
  p_external_account_id text,
  p_gateway             text default 'mercadopago'
)
returns bigint
language sql stable security definer
set search_path = ''
as $$
  select c.idusuario
  from privado.contas_recebedor c
  where c.gateway = lower(trim(p_gateway))
    and c.external_account_id = trim(p_external_account_id)
  limit 1;
$$;

revoke all on function public.mp_salvar_conta_recebedor_server(bigint, text, text, text, text, timestamptz, jsonb, text) from public, anon, authenticated;
grant execute on function public.mp_salvar_conta_recebedor_server(bigint, text, text, text, text, timestamptz, jsonb, text) to service_role;

revoke all on function public.mp_obter_credencial_recebedor_server(bigint, text) from public, anon, authenticated;
grant execute on function public.mp_obter_credencial_recebedor_server(bigint, text) to service_role;

revoke all on function public.mp_marcar_status_recebedor_server(bigint, text, text) from public, anon, authenticated;
grant execute on function public.mp_marcar_status_recebedor_server(bigint, text, text) to service_role;

revoke all on function public.mp_obter_usuario_por_mp_account_server(text, text) from public, anon, authenticated;
grant execute on function public.mp_obter_usuario_por_mp_account_server(text, text) to service_role;

-- Retorna apenas resumo seguro da própria conta recebedora (nunca tokens!).
create or replace function public.minha_conta_recebedor(p_gateway text default 'mercadopago')
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_eu  bigint;
  v_row record;
begin
  v_eu := public.meu_usuario_id();
  if v_eu is null then
    return jsonb_build_object(
      'conectada', false,
      'gateway', lower(trim(coalesce(p_gateway, 'mercadopago'))),
      'status', 'nao_conectada',
      'resumo', '{}'::jsonb,
      'expira_em', null
    );
  end if;

  select c.gateway, c.status, c.dados_bancarios_resumo, c.token_expira_em
    into v_row
  from privado.contas_recebedor c
  where c.idusuario = v_eu
    and c.gateway = lower(trim(coalesce(p_gateway, 'mercadopago')))
  limit 1;

  if not found then
    return jsonb_build_object(
      'conectada', false,
      'gateway', lower(trim(coalesce(p_gateway, 'mercadopago'))),
      'status', 'nao_conectada',
      'resumo', '{}'::jsonb,
      'expira_em', null
    );
  end if;

  return jsonb_build_object(
    'conectada', (v_row.status = 'ativa'),
    'gateway', v_row.gateway,
    'status', v_row.status,
    'resumo', coalesce(v_row.dados_bancarios_resumo, '{}'::jsonb),
    'expira_em', v_row.token_expira_em
  );
end;
$$;

revoke all on function public.minha_conta_recebedor(text) from public, anon;
grant execute on function public.minha_conta_recebedor(text) to authenticated, service_role;

-- Verifica se um locador tem conta recebedora ativa (somente próprio, participante ou admin/service_role).
create or replace function public.locador_tem_conta_recebedor_ativa(
  p_idusuario bigint,
  p_gateway   text default 'mercadopago'
)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select (
    (
      current_user not in ('anon', 'authenticated')
      or public.meu_usuario_id() = p_idusuario
      or public.is_admin()
      or exists (
        select 1 from public.solicitacao_aluguel s
        where s.idlocador = p_idusuario
          and s.idlocatario = public.meu_usuario_id()
          and s.eh_moderacao = false
      )
    )
    and exists (
      select 1 from privado.contas_recebedor c
      where c.idusuario = p_idusuario
        and c.gateway = lower(trim(coalesce(p_gateway, 'mercadopago')))
        and c.status = 'ativa'
    )
  );
$$;

revoke all on function public.locador_tem_conta_recebedor_ativa(bigint, text) from public, anon;
grant execute on function public.locador_tem_conta_recebedor_ativa(bigint, text) to authenticated, service_role;

create or replace function public.locador_solicitacao_tem_conta_mp(p_idsolicitacao integer)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.solicitacao_aluguel s
    where s.idsolicitacao = p_idsolicitacao
      and s.eh_moderacao = false
      and (
        current_user not in ('anon', 'authenticated')
        or public.is_admin()
        or s.idlocador = public.meu_usuario_id()
        or s.idlocatario = public.meu_usuario_id()
      )
      and exists (
        select 1 from privado.contas_recebedor c
        where c.idusuario = s.idlocador
          and c.gateway = 'mercadopago'
          and c.status = 'ativa'
      )
  );
$$;

revoke all on function public.locador_solicitacao_tem_conta_mp(integer) from public, anon;
grant execute on function public.locador_solicitacao_tem_conta_mp(integer) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Tabela public.config_tarifas_pagamento + RPC Admin auditada
-- -----------------------------------------------------------------------------
create table if not exists public.config_tarifas_pagamento (
  id                       serial primary key,
  gateway                  text not null,
  metodo                   text not null,
  rotulo                   text not null,
  aliquota_plataforma_bps  integer not null default 1000
                             check (aliquota_plataforma_bps between 0 and 5000),
  aliquota_gateway_bps     integer not null
                             check (aliquota_gateway_bps between 0 and 3000),
  tarifa_fixa_centavos     integer not null default 0
                             check (tarifa_fixa_centavos >= 0),
  ativo                    boolean not null default true,
  ordem                    integer not null default 0,
  sincronizado_em          timestamptz,
  atualizado_em            timestamptz not null default now(),
  unique (gateway, metodo)
);

insert into public.config_tarifas_pagamento (
  gateway, metodo, rotulo, aliquota_plataforma_bps, aliquota_gateway_bps,
  tarifa_fixa_centavos, ativo, ordem
) values
  ('mercadopago', 'pix', 'Pix', 1000, 99, 0, true, 1),
  ('mercadopago', 'cartao_credito', 'Cartão de Crédito', 1000, 498, 0, true, 2)
on conflict (gateway, metodo) do nothing;

alter table public.config_tarifas_pagamento enable row level security;

revoke all on table public.config_tarifas_pagamento from anon, authenticated;
grant select on table public.config_tarifas_pagamento to anon, authenticated;
grant all on table public.config_tarifas_pagamento to service_role;
grant usage, select on sequence public.config_tarifas_pagamento_id_seq to service_role;

drop policy if exists config_tarifas_select_publico on public.config_tarifas_pagamento;
create policy config_tarifas_select_publico on public.config_tarifas_pagamento
  for select to anon, authenticated
  using (true);

create or replace function public.admin_atualizar_tarifa_pagamento(
  p_id                      integer,
  p_aliquota_gateway_bps    integer,
  p_tarifa_fixa_centavos    integer default 0,
  p_ativo                   boolean default true,
  p_aliquota_plataforma_bps integer default null
)
returns public.config_tarifas_pagamento
language plpgsql security definer
set search_path = public
as $$
declare
  v_atual     public.config_tarifas_pagamento;
  v_nova_plat integer;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  if p_aliquota_gateway_bps is null or p_aliquota_gateway_bps < 0 or p_aliquota_gateway_bps > 3000 then
    raise exception 'Alíquota do gateway inválida (permitido: 0 a 3000 bps)' using errcode = '22023';
  end if;

  if p_tarifa_fixa_centavos is null or p_tarifa_fixa_centavos < 0 or p_tarifa_fixa_centavos > 50000 then
    raise exception 'Tarifa fixa inválida' using errcode = '22023';
  end if;

  select * into v_atual
  from public.config_tarifas_pagamento
  where id = p_id
  for update;

  if not found then
    raise exception 'Configuração de tarifa #% não encontrada', p_id using errcode = 'P0002';
  end if;

  v_nova_plat := coalesce(p_aliquota_plataforma_bps, v_atual.aliquota_plataforma_bps);
  if v_nova_plat < 0 or v_nova_plat > 5000 then
    raise exception 'Alíquota da plataforma inválida (permitido: 0 a 5000 bps)' using errcode = '22023';
  end if;

  update public.config_tarifas_pagamento
  set aliquota_gateway_bps    = p_aliquota_gateway_bps,
      tarifa_fixa_centavos    = p_tarifa_fixa_centavos,
      ativo                   = coalesce(p_ativo, true),
      aliquota_plataforma_bps = v_nova_plat,
      atualizado_em           = now()
  where id = p_id
  returning * into v_atual;

  if to_regprocedure('public.registrar_audit_log_admin(text, text, text, text)') is not null then
    perform public.registrar_audit_log_admin(
      'update_tarifa_pagamento',
      v_atual.gateway || ':' || v_atual.metodo,
      format(
        'gateway=%s bps | plataforma=%s bps | fixa=%s centavos | ativo=%s',
        v_atual.aliquota_gateway_bps,
        v_atual.aliquota_plataforma_bps,
        v_atual.tarifa_fixa_centavos,
        v_atual.ativo::text
      ),
      null
    );
  end if;

  return v_atual;
end;
$$;

revoke all on function public.admin_atualizar_tarifa_pagamento(integer, integer, integer, boolean, integer) from public, anon;
grant execute on function public.admin_atualizar_tarifa_pagamento(integer, integer, integer, boolean, integer) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Parcelamento opt-in em public.item e decomposição em transacao/pagamento
-- -----------------------------------------------------------------------------
alter table public.item
  add column if not exists permite_parcelamento boolean not null default false,
  add column if not exists max_parcelas integer not null default 1;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chk_item_max_parcelas'
  ) then
    alter table public.item
      add constraint chk_item_max_parcelas
      check (max_parcelas between 1 and 12) not valid;
  end if;
end $$;

alter table public.transacao_aluguel
  add column if not exists gateway text not null default 'mercadopago',
  add column if not exists metodo_escolhido text,
  add column if not exists valor_locador_centavos bigint not null default 0,
  add column if not exists taxa_alugapp_centavos bigint not null default 0,
  add column if not exists taxa_gateway_estimada_centavos bigint not null default 0,
  add column if not exists taxa_gateway_real_centavos bigint,
  add column if not exists taxa_alugapp_real_centavos bigint,
  add column if not exists total_pago_com_juros_centavos bigint;

alter table public.pagamento
  add column if not exists gateway text not null default 'mercadopago',
  add column if not exists metodo_escolhido text,
  add column if not exists valor_locador_centavos bigint not null default 0,
  add column if not exists taxa_alugapp_centavos bigint not null default 0,
  add column if not exists taxa_gateway_estimada_centavos bigint not null default 0,
  add column if not exists taxa_gateway_real_centavos bigint,
  add column if not exists total_pago_com_juros_centavos bigint;

-- Backfill seguro para transações legadas sem decomposição gravada
update public.transacao_aluguel
set valor_locador_centavos = valor_esperado_centavos
where valor_locador_centavos = 0
  and valor_esperado_centavos > 0;

-- -----------------------------------------------------------------------------
-- 5. Máquina de estados (SECURITY INVOKER preservado #187): exige OAuth no aceite
-- -----------------------------------------------------------------------------
create or replace function public.fn_solicitacao_protege_colunas()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_eu bigint;
  v_hoje date := public.hoje_brasilia();
  v_conflito boolean;
  v_pago boolean;
begin
  if new.observacoes is not null then
    new.observacoes := public.censurar_texto(new.observacoes);
  end if;

  -- Operações internas (service_role / postgres) têm permissão controlada pelas RPCs.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if new.idsolicitacao        is distinct from old.idsolicitacao
     or new.iditem            is distinct from old.iditem
     or new.idlocador         is distinct from old.idlocador
     or new.idlocatario       is distinct from old.idlocatario
     or new.data_inicio_prevista is distinct from old.data_inicio_prevista
     or new.data_fim_prevista    is distinct from old.data_fim_prevista
     or new.valor_total_previsto is distinct from old.valor_total_previsto
     or new.codigo_referencia    is distinct from old.codigo_referencia
     or new.eh_moderacao         is distinct from old.eh_moderacao then
    raise exception 'Não é permitido alterar dados estruturais, datas ou valores da solicitação'
      using errcode = '42501';
  end if;

  if old.eh_moderacao then
    if not public.is_admin() then
      raise exception 'Canal de moderação restrito a administradores' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if old.status in ('concluido', 'cancelado', 'rejeitado') then
    raise exception 'Solicitação em estado terminal não pode ser alterada' using errcode = '42501';
  end if;

  v_eu := public.meu_usuario_id();
  if v_eu is null or (v_eu <> old.idlocador and v_eu <> old.idlocatario) then
    raise exception 'Apenas participantes podem atualizar esta solicitação' using errcode = '42501';
  end if;

  -- Locador aceita pedido -> exige conta MP conectada, entra em aguardando_pagamento (TTL 24h)
  if old.status = 'pendente' and new.status = 'aguardando_pagamento' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode aceitar a solicitação' using errcode = '42501';
    end if;
    if not public.locador_tem_conta_recebedor_ativa(old.idlocador, 'mercadopago') then
      raise exception 'Conecte sua conta Mercado Pago antes de aceitar a solicitação de aluguel'
        using errcode = '42501';
    end if;
    if old.data_inicio_prevista < v_hoje then
      raise exception 'Esta solicitação expirou pois a data de início já passou' using errcode = '22023';
    end if;

    perform pg_advisory_xact_lock(old.iditem);

    select exists (
      select 1
      from public.solicitacao_aluguel s
      where s.iditem = old.iditem
        and s.idsolicitacao <> old.idsolicitacao
        and s.eh_moderacao = false
        and s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
    ) into v_conflito;

    if v_conflito then
      raise exception 'Este item já possui outro aluguel ativo ou aguardando pagamento' using errcode = '23505';
    end if;

    new.pagamento_expira_em := now() + interval '24 hours';

    update public.solicitacao_aluguel
    set status = 'rejeitado'
    where iditem = old.iditem
      and idsolicitacao <> old.idsolicitacao
      and eh_moderacao = false
      and status = 'pendente';

    return new;
  end if;

  -- Locador rejeita pedido pendente
  if old.status = 'pendente' and new.status = 'rejeitado' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode rejeitar a solicitação' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Locatário cancela pedido pendente
  if old.status = 'pendente' and new.status = 'cancelado' then
    if v_eu <> old.idlocatario then
      raise exception 'Apenas o locatário pode cancelar a solicitação pendente' using errcode = '42501';
    end if;
    return new;
  end if;

  -- BLOQUEIO ZERO TRUST: cliente NUNCA pode confirmar pagamento (aguardando_pagamento -> aprovado)
  if old.status = 'aguardando_pagamento' and new.status = 'aprovado' then
    raise exception 'Confirmação de pagamento é exclusiva do servidor (webhook Mercado Pago)'
      using errcode = '42501';
  end if;

  -- Cancelamento em aguardando_pagamento (qualquer participante antes do pagamento)
  if old.status = 'aguardando_pagamento' and new.status = 'cancelado' then
    select exists (
      select 1 from public.transacao_aluguel t
      where t.idsolicitacao = old.idsolicitacao
        and t.status_pagamento in ('pago', 'reembolsado_parcial')
    ) into v_pago;
    if v_pago then
      raise exception 'Pagamento já aprovado; use o fluxo de estorno no servidor' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Cancelamento após pagamento e antes da entrega: exige estorno oficial no servidor
  if old.status in ('aprovado', 'aguardando_entrega') and new.status = 'cancelado' then
    select exists (
      select 1 from public.transacao_aluguel t
      where t.idsolicitacao = old.idsolicitacao
        and t.status_pagamento in ('pago', 'reembolsado_parcial')
    ) into v_pago;
    if v_pago then
      raise exception 'Aluguel pago deve ser cancelado via estorno oficial no servidor' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Locador registra foto antes da entrega
  if old.status = 'aprovado' and new.status = 'aguardando_entrega' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode registrar a foto antes da entrega' using errcode = '42501';
    end if;
    if coalesce(btrim(new.foto_antes_url), '') = '' then
      raise exception 'A foto do estado do item antes da entrega é obrigatória' using errcode = '22023';
    end if;
    return new;
  end if;

  -- Locatário confirma recebimento com foto
  if old.status = 'aguardando_entrega' and new.status = 'em_andamento' then
    if v_eu <> old.idlocatario then
      raise exception 'Apenas o locatário pode confirmar o recebimento' using errcode = '42501';
    end if;
    if coalesce(btrim(new.foto_recebimento_url), '') = '' then
      raise exception 'A foto de confirmação do recebimento é obrigatória' using errcode = '22023';
    end if;
    return new;
  end if;

  -- Locatário informa devolução -> aguardando_devolucao (M5)
  if old.status = 'em_andamento' and new.status = 'aguardando_devolucao' then
    if v_eu <> old.idlocatario then
      raise exception 'Apenas o locatário pode informar a devolução' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Locador confirma devolução/vistoria -> concluido (M5)
  if old.status = 'aguardando_devolucao' and new.status = 'concluido' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode confirmar a devolução e concluir o aluguel' using errcode = '42501';
    end if;
    return new;
  end if;

  raise exception 'Transição de status inválida (% -> %)', old.status, new.status using errcode = '42501';
end;
$$;

comment on function public.fn_solicitacao_protege_colunas() is
  'Máquina de estados do aluguel. security invoker de propósito (#187); exige conta Mercado Pago ativa ao aceitar.';

-- -----------------------------------------------------------------------------
-- 6. RPC mp_processar_pagamento_server com checagem de método e taxas reais
-- -----------------------------------------------------------------------------
drop function if exists public.mp_processar_pagamento_server(text, text, text, text, bigint, bigint, text, text, text, boolean, timestamptz, text);

create or replace function public.mp_processar_pagamento_server(
  p_external_reference           text,
  p_mp_payment_id                text,
  p_mp_status                    text,
  p_status_detail                text,
  p_amount_centavos              bigint,
  p_refunded_centavos            bigint,
  p_currency_id                  text,
  p_metodo_pagamento             text,
  p_tipo_pagamento               text,
  p_live_mode                    boolean,
  p_pago_em                      timestamptz default null,
  p_cartao_ultimos4              text default null,
  p_taxa_gateway_real_centavos   bigint default null,
  p_taxa_alugapp_real_centavos   bigint default null,
  p_total_pago_com_juros_centavos bigint default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_event_key         text;
  v_inserted_event_id bigint;
  v_sol               record;
  v_trans             record;
  v_esperado_cents    bigint;
  v_divergente        boolean := false;
  v_metodo_incompativel boolean := false;
  v_duplicado         boolean := false;
  v_novo_status_trans text;
  v_novo_status_sol   text;
  v_ultimos4          text;
  v_tipo_norm         text := lower(coalesce(p_tipo_pagamento, ''));
  v_metodo_norm       text := lower(coalesce(p_metodo_pagamento, ''));
begin
  v_ultimos4 := case when p_cartao_ultimos4 ~ '^[0-9]{4}$' then p_cartao_ultimos4 else null end;

  -- Idempotência dentro da mesma transação (payment_id + status + refunded_centavos)
  v_event_key := coalesce(p_mp_payment_id, '') || ':' || coalesce(p_mp_status, '') || ':' || coalesce(p_refunded_centavos, 0)::text;

  insert into public.webhook_eventos (
    provider, event_key, mp_payment_id, mp_status, refunded_centavos
  ) values (
    'mercadopago', v_event_key, p_mp_payment_id, p_mp_status, coalesce(p_refunded_centavos, 0)
  )
  on conflict (provider, event_key) do nothing
  returning id into v_inserted_event_id;

  if v_inserted_event_id is null then
    return jsonb_build_object('ok', true, 'idempotent_noop', true, 'event_key', v_event_key);
  end if;

  select s.*
    into v_sol
  from public.solicitacao_aluguel s
  where s.codigo_referencia::text = p_external_reference
  for update;

  if v_sol.idsolicitacao is null then
    insert into public.mp_alertas (tipo, severidade, mp_payment_id, detalhes)
    values (
      'divergencia_valor',
      'warning',
      p_mp_payment_id,
      jsonb_build_object('motivo', 'external_reference não encontrado', 'external_reference', p_external_reference, 'status_mp', p_mp_status)
    );
    return jsonb_build_object('ok', false, 'motivo', 'solicitacao_nao_encontrada');
  end if;

  v_esperado_cents := round(coalesce(v_sol.valor_total_previsto, 0) * 100)::bigint;

  insert into public.transacao_aluguel (
    idsolicitacao, iditem, idlocador, idlocatario,
    external_reference, valor_esperado_centavos, valor_locador_centavos, moeda, status_pagamento,
    data_inicio_real, data_fim_real, valor_final
  ) values (
    v_sol.idsolicitacao, v_sol.iditem, v_sol.idlocador, v_sol.idlocatario,
    p_external_reference, v_esperado_cents, v_esperado_cents, 'BRL', 'pendente',
    v_sol.data_inicio_prevista, v_sol.data_fim_prevista, v_sol.valor_total_previsto
  )
  on conflict (idsolicitacao) where idsolicitacao is not null do nothing;

  select * into v_trans
  from public.transacao_aluguel
  where idsolicitacao = v_sol.idsolicitacao
  for update;

  -- Valida valor em centavos inteiros e moeda BRL
  if upper(coalesce(p_currency_id, '')) <> 'BRL' or p_amount_centavos <> v_trans.valor_esperado_centavos then
    v_divergente := true;
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values (
      'divergencia_valor',
      'critical',
      v_sol.idsolicitacao,
      p_mp_payment_id,
      jsonb_build_object(
        'esperado_centavos', v_trans.valor_esperado_centavos,
        'recebido_centavos', p_amount_centavos,
        'moeda', p_currency_id,
        'status_mp', p_mp_status
      )
    );
  end if;

  -- Valida coerência do meio efetivamente pago com metodo_escolhido (impede pagar cartão com taxa de Pix)
  if p_mp_status = 'approved'
     and v_trans.metodo_escolhido is not null
     and (v_tipo_norm <> '' or v_metodo_norm <> '') then
    if v_trans.metodo_escolhido = 'pix'
       and not (v_tipo_norm = 'bank_transfer' or v_metodo_norm = 'pix') then
      v_metodo_incompativel := true;
    elsif v_trans.metodo_escolhido = 'cartao_credito'
       and v_tipo_norm <> 'credit_card' then
      v_metodo_incompativel := true;
    elsif v_trans.metodo_escolhido in ('saldo_mp', 'account_money')
       and v_tipo_norm <> 'account_money' then
      v_metodo_incompativel := true;
    end if;

    if v_metodo_incompativel then
      v_divergente := true;
      insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
      values (
        'divergencia_metodo',
        'critical',
        v_sol.idsolicitacao,
        p_mp_payment_id,
        jsonb_build_object(
          'metodo_esperado', v_trans.metodo_escolhido,
          'tipo_mp_recebido', p_tipo_pagamento,
          'metodo_mp_recebido', p_metodo_pagamento,
          'valor_centavos', p_amount_centavos
        )
      );
    end if;
  end if;

  -- Verifica duplicidade se o pedido já foi pago por outro mp_payment_id
  if p_mp_status = 'approved'
     and v_trans.status_pagamento in ('pago', 'reembolsado_parcial')
     and v_trans.mp_payment_id_aprovado is not null
     and v_trans.mp_payment_id_aprovado <> p_mp_payment_id then
    v_duplicado := true;
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values (
      'pagamento_duplicado',
      'critical',
      v_sol.idsolicitacao,
      p_mp_payment_id,
      jsonb_build_object(
        'payment_id_aprovado_anterior', v_trans.mp_payment_id_aprovado,
        'payment_id_duplicado', p_mp_payment_id,
        'valor_centavos', p_amount_centavos
      )
    );
  end if;

  insert into public.pagamento (
    idtransacao, idsolicitacao, idlocatario, mp_payment_id,
    gateway, metodo_escolhido,
    valor_locador_centavos, taxa_alugapp_centavos, taxa_gateway_estimada_centavos,
    taxa_gateway_real_centavos, total_pago_com_juros_centavos,
    status_mp, status_detail, valor_centavos, valor_reembolsado_centavos,
    moeda, metodo_pagamento, tipo_pagamento, cartao_ultimos4, live_mode,
    duplicidade_detectada, divergencia_detectada, pago_em, atualizado_em
  ) values (
    v_trans.idtransacao, v_sol.idsolicitacao, v_sol.idlocatario, p_mp_payment_id,
    coalesce(v_trans.gateway, 'mercadopago'), v_trans.metodo_escolhido,
    coalesce(v_trans.valor_locador_centavos, 0),
    coalesce(v_trans.taxa_alugapp_centavos, 0),
    coalesce(v_trans.taxa_gateway_estimada_centavos, 0),
    p_taxa_gateway_real_centavos, p_total_pago_com_juros_centavos,
    p_mp_status, p_status_detail, p_amount_centavos, coalesce(p_refunded_centavos, 0),
    upper(coalesce(p_currency_id, 'BRL')), p_metodo_pagamento, p_tipo_pagamento, v_ultimos4, p_live_mode,
    v_duplicado, v_divergente, p_pago_em, now()
  )
  on conflict (mp_payment_id) where mp_payment_id is not null do update
  set status_mp = excluded.status_mp,
      status_detail = excluded.status_detail,
      valor_reembolsado_centavos = excluded.valor_reembolsado_centavos,
      taxa_gateway_real_centavos = coalesce(excluded.taxa_gateway_real_centavos, public.pagamento.taxa_gateway_real_centavos),
      total_pago_com_juros_centavos = coalesce(excluded.total_pago_com_juros_centavos, public.pagamento.total_pago_com_juros_centavos),
      metodo_pagamento = coalesce(excluded.metodo_pagamento, public.pagamento.metodo_pagamento),
      tipo_pagamento = coalesce(excluded.tipo_pagamento, public.pagamento.tipo_pagamento),
      cartao_ultimos4 = coalesce(excluded.cartao_ultimos4, public.pagamento.cartao_ultimos4),
      duplicidade_detectada = public.pagamento.duplicidade_detectada or excluded.duplicidade_detectada,
      divergencia_detectada = public.pagamento.divergencia_detectada or excluded.divergencia_detectada,
      pago_em = coalesce(public.pagamento.pago_em, excluded.pago_em),
      atualizado_em = now();

  if v_divergente or v_duplicado then
    return jsonb_build_object(
      'ok', true,
      'bloqueado', true,
      'divergente', v_divergente,
      'metodo_incompativel', v_metodo_incompativel,
      'duplicado', v_duplicado,
      'idsolicitacao', v_sol.idsolicitacao
    );
  end if;

  v_novo_status_trans := v_trans.status_pagamento;
  v_novo_status_sol   := v_sol.status;

  if p_mp_status in ('pending', 'in_process', 'authorized') then
    null;

  elsif p_mp_status = 'approved' then
    if coalesce(p_refunded_centavos, 0) > 0 and coalesce(p_refunded_centavos, 0) < p_amount_centavos then
      v_novo_status_trans := 'reembolsado_parcial';
      insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
      values (
        'reembolso_parcial',
        'warning',
        v_sol.idsolicitacao,
        p_mp_payment_id,
        jsonb_build_object('valor_centavos', p_amount_centavos, 'refunded_centavos', p_refunded_centavos)
      );
    elsif v_trans.status_pagamento = 'pendente' then
      v_novo_status_trans := 'pago';
      if v_sol.status = 'aguardando_pagamento' then
        v_novo_status_sol := 'aprovado';
      end if;
    end if;

  elsif p_mp_status in ('rejected', 'cancelled') then
    null;

  elsif p_mp_status = 'in_mediation' then
    if v_trans.status_pagamento in ('pago', 'reembolsado_parcial', 'pendente') then
      v_novo_status_trans := 'em_disputa';
    end if;
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values (
      'in_mediation',
      'critical',
      v_sol.idsolicitacao,
      p_mp_payment_id,
      jsonb_build_object('status_detail', p_status_detail)
    );

  elsif p_mp_status = 'refunded' then
    if v_trans.status_pagamento in ('pago', 'reembolsado_parcial', 'em_disputa', 'pendente') then
      v_novo_status_trans := 'reembolsado';
      if v_sol.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega') then
        v_novo_status_sol := 'cancelado';
      end if;
    end if;

  elsif p_mp_status = 'charged_back' then
    v_novo_status_trans := 'chargeback';
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values (
      'charged_back',
      'critical',
      v_sol.idsolicitacao,
      p_mp_payment_id,
      jsonb_build_object('status_detail', p_status_detail, 'valor_centavos', p_amount_centavos)
    );
  end if;

  update public.transacao_aluguel
  set status_pagamento = v_novo_status_trans,
      valor_pago_centavos = case
        when p_mp_status = 'approved' then greatest(valor_pago_centavos, p_amount_centavos)
        else valor_pago_centavos
      end,
      valor_reembolsado_centavos = greatest(valor_reembolsado_centavos, coalesce(p_refunded_centavos, 0)),
      taxa_gateway_real_centavos = coalesce(p_taxa_gateway_real_centavos, taxa_gateway_real_centavos),
      taxa_alugapp_real_centavos = coalesce(p_taxa_alugapp_real_centavos, taxa_alugapp_real_centavos),
      total_pago_com_juros_centavos = coalesce(p_total_pago_com_juros_centavos, total_pago_com_juros_centavos),
      mp_payment_id_aprovado = case
        when p_mp_status = 'approved' and mp_payment_id_aprovado is null then p_mp_payment_id
        else mp_payment_id_aprovado
      end,
      atualizado_em = now()
  where idtransacao = v_trans.idtransacao;

  if v_novo_status_sol is distinct from v_sol.status then
    update public.solicitacao_aluguel
    set status = v_novo_status_sol
    where idsolicitacao = v_sol.idsolicitacao;
  end if;

  return jsonb_build_object(
    'ok', true,
    'idsolicitacao', v_sol.idsolicitacao,
    'status_solicitacao', v_novo_status_sol,
    'status_pagamento', v_novo_status_trans
  );
end;
$$;

revoke all on function public.mp_processar_pagamento_server(
  text, text, text, text, bigint, bigint, text, text, text, boolean, timestamptz, text, bigint, bigint, bigint
) from public, anon, authenticated;
grant execute on function public.mp_processar_pagamento_server(
  text, text, text, text, bigint, bigint, text, text, text, boolean, timestamptz, text, bigint, bigint, bigint
) to service_role;

notify pgrst, 'reload schema';

commit;
