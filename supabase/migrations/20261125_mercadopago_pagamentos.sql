-- =============================================================================
-- M12 — Arquitetura Server-Side Blindada de Pagamentos e Webhook (Mercado Pago)
-- =============================================================================
-- * Zero Trust no navegador: anon e authenticated têm apenas SELECT nas próprias
--   linhas de transacao_aluguel e pagamento; toda escrita financeira é exclusiva
--   de service_role (Edge Functions).
-- * Zona 1 (borda rápida): mp_webhook_queue
-- * Zona 2 (worker idempotente): webhook_eventos + mp_processar_pagamento_server
-- * Monitoramento: mp_alertas (visível apenas a admins)
-- * Compatibilidade: atualiza admin_delete_item/user e views insights.*
--
-- Idempotente: pode ser executada mais de uma vez com segurança.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Enriquecimento das tabelas existentes: transacao_aluguel e pagamento
-- -----------------------------------------------------------------------------
alter table public.transacao_aluguel
  add column if not exists idsolicitacao integer references public.solicitacao_aluguel(idsolicitacao) on delete cascade,
  add column if not exists iditem integer references public.item(iditem) on delete set null,
  add column if not exists idlocador bigint references public.users(id) on delete set null,
  add column if not exists idlocatario bigint references public.users(id) on delete set null,
  add column if not exists external_reference text,
  add column if not exists valor_esperado_centavos bigint not null default 0,
  add column if not exists valor_pago_centavos bigint not null default 0,
  add column if not exists valor_reembolsado_centavos bigint not null default 0,
  add column if not exists moeda text not null default 'BRL',
  add column if not exists mp_payment_id_aprovado text,
  add column if not exists status_pagamento text not null default 'pendente',
  add column if not exists atualizado_em timestamptz not null default now();

create unique index if not exists idx_transacao_idsolicitacao_unique
  on public.transacao_aluguel (idsolicitacao)
  where idsolicitacao is not null;

create unique index if not exists idx_transacao_external_ref_unique
  on public.transacao_aluguel (external_reference)
  where external_reference is not null;

create unique index if not exists idx_transacao_mp_payment_aprovado_unique
  on public.transacao_aluguel (mp_payment_id_aprovado)
  where mp_payment_id_aprovado is not null;

alter table public.pagamento
  add column if not exists idtransacao integer references public.transacao_aluguel(idtransacao) on delete cascade,
  add column if not exists idsolicitacao integer references public.solicitacao_aluguel(idsolicitacao) on delete cascade,
  add column if not exists idlocatario bigint references public.users(id) on delete set null,
  add column if not exists mp_payment_id text,
  add column if not exists mp_preference_id text,
  add column if not exists idempotency_key text,
  add column if not exists status_mp text not null default 'pending',
  add column if not exists status_detail text,
  add column if not exists valor_centavos bigint not null default 0,
  add column if not exists valor_reembolsado_centavos bigint not null default 0,
  add column if not exists moeda text not null default 'BRL',
  add column if not exists metodo_pagamento text,
  add column if not exists tipo_pagamento text,
  add column if not exists cartao_ultimos4 text,
  add column if not exists live_mode boolean not null default false,
  add column if not exists duplicidade_detectada boolean not null default false,
  add column if not exists divergencia_detectada boolean not null default false,
  add column if not exists pago_em timestamptz,
  add column if not exists atualizado_em timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chk_pagamento_cartao_ultimos4'
  ) then
    alter table public.pagamento
      add constraint chk_pagamento_cartao_ultimos4
      check (cartao_ultimos4 is null or cartao_ultimos4 ~ '^[0-9]{4}$') not valid;
  end if;
end $$;

create unique index if not exists idx_pagamento_mp_payment_id_unique
  on public.pagamento (mp_payment_id)
  where mp_payment_id is not null;

create unique index if not exists idx_pagamento_idempotency_key_unique
  on public.pagamento (idempotency_key)
  where idempotency_key is not null;

-- -----------------------------------------------------------------------------
-- 2. Novas tabelas de infraestrutura (fila durável, idempotência e alertas)
-- -----------------------------------------------------------------------------
create table if not exists public.mp_webhook_queue (
  id                   bigserial primary key,
  mp_event_id          text,
  mp_type              text not null,
  mp_action            text,
  mp_data_id           text not null,
  x_request_id         text,
  signature_ts         bigint,
  live_mode            boolean not null,
  payload              jsonb not null,
  status               text not null default 'pendente'
                         check (status in ('pendente', 'processando', 'processado', 'dlq')),
  tentativas           integer not null default 0,
  max_tentativas       integer not null default 5,
  proxima_tentativa_em timestamptz not null default now(),
  erro_ultimo          text,
  criado_em            timestamptz not null default now(),
  processado_em        timestamptz
);

create index if not exists idx_mp_webhook_queue_pending
  on public.mp_webhook_queue (status, proxima_tentativa_em)
  where status = 'pendente';

create table if not exists public.webhook_eventos (
  id                bigserial primary key,
  provider          text not null default 'mercadopago',
  event_key         text not null,
  mp_payment_id     text not null,
  mp_status         text not null,
  refunded_centavos bigint not null default 0,
  processado_em     timestamptz not null default now(),
  unique (provider, event_key)
);

create table if not exists public.mp_alertas (
  id            bigserial primary key,
  tipo          text not null,
  severidade    text not null default 'warning' check (severidade in ('info', 'warning', 'critical')),
  idsolicitacao integer references public.solicitacao_aluguel(idsolicitacao) on delete set null,
  mp_payment_id text,
  detalhes      jsonb,
  resolvido     boolean not null default false,
  criado_em     timestamptz not null default now()
);

create index if not exists idx_mp_alertas_abertos
  on public.mp_alertas (resolvido, criado_em desc);

-- -----------------------------------------------------------------------------
-- 3. RLS + REVOKE (Zero Trust: cliente nunca escreve dados financeiros)
-- -----------------------------------------------------------------------------
alter table public.transacao_aluguel enable row level security;
alter table public.pagamento         enable row level security;
alter table public.mp_webhook_queue  enable row level security;
alter table public.webhook_eventos   enable row level security;
alter table public.mp_alertas        enable row level security;

revoke all on public.mp_webhook_queue, public.webhook_eventos, public.mp_alertas from anon, authenticated;
revoke insert, update, delete on public.transacao_aluguel, public.pagamento from anon, authenticated;

-- Admin pode listar e marcar alertas como resolvidos; participantes leem seus próprios registros
grant select on public.pagamento, public.transacao_aluguel to authenticated;
grant select, update (resolvido) on public.mp_alertas to authenticated;

drop policy if exists pagamento_select_participante on public.pagamento;
create policy pagamento_select_participante on public.pagamento
  for select to authenticated
  using (
    idlocatario = (select public.meu_usuario_id())
    or exists (
      select 1 from public.solicitacao_aluguel s
      where s.idsolicitacao = pagamento.idsolicitacao
        and (s.idlocador = (select public.meu_usuario_id())
             or s.idlocatario = (select public.meu_usuario_id()))
    )
  );

drop policy if exists pagamento_select_admin on public.pagamento;
create policy pagamento_select_admin on public.pagamento
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists mp_alertas_select_admin on public.mp_alertas;
create policy mp_alertas_select_admin on public.mp_alertas
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists mp_alertas_update_admin on public.mp_alertas;
create policy mp_alertas_update_admin on public.mp_alertas
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- -----------------------------------------------------------------------------
-- 4. RPCs exclusivas de service_role (Etapas 5, 6, 7 e Expiração)
-- -----------------------------------------------------------------------------
create or replace function public.mp_reservar_fila_webhook(p_limite integer default 10)
returns setof public.mp_webhook_queue
language plpgsql security definer
set search_path = public
as $$
begin
  return query
  with selecionados as (
    select id
    from public.mp_webhook_queue
    where status = 'pendente'
      and proxima_tentativa_em <= now()
    order by id asc
    limit greatest(1, least(p_limite, 50))
    for update skip locked
  )
  update public.mp_webhook_queue q
  set status = 'processando',
      tentativas = q.tentativas + 1
  from selecionados s
  where q.id = s.id
  returning q.*;
end;
$$;

drop function if exists public.mp_processar_pagamento_server(text, text, text, text, bigint, bigint, text, text, text, boolean, timestamptz);

create or replace function public.mp_processar_pagamento_server(
  p_external_reference text,
  p_mp_payment_id      text,
  p_mp_status          text,
  p_status_detail      text,
  p_amount_centavos    bigint,
  p_refunded_centavos  bigint,
  p_currency_id        text,
  p_metodo_pagamento   text,
  p_tipo_pagamento     text,
  p_live_mode          boolean,
  p_pago_em            timestamptz default null,
  p_cartao_ultimos4    text default null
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
  v_duplicado         boolean := false;
  v_novo_status_trans text;
  v_novo_status_sol   text;
  v_ultimos4          text;
begin
  v_ultimos4 := case when p_cartao_ultimos4 ~ '^[0-9]{4}$' then p_cartao_ultimos4 else null end;

  -- Etapa 5: Idempotência dentro da mesma transação (payment_id + status + refunded_centavos)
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

  -- Etapa 6: Localiza o pedido por external_reference com SELECT ... FOR UPDATE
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
    external_reference, valor_esperado_centavos, moeda, status_pagamento,
    data_inicio_real, data_fim_real, valor_final
  ) values (
    v_sol.idsolicitacao, v_sol.iditem, v_sol.idlocador, v_sol.idlocatario,
    p_external_reference, v_esperado_cents, 'BRL', 'pendente',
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

  -- Registra ou atualiza a tentativa específica na tabela public.pagamento
  insert into public.pagamento (
    idtransacao, idsolicitacao, idlocatario, mp_payment_id,
    status_mp, status_detail, valor_centavos, valor_reembolsado_centavos,
    moeda, metodo_pagamento, tipo_pagamento, cartao_ultimos4, live_mode,
    duplicidade_detectada, divergencia_detectada, pago_em, atualizado_em
  ) values (
    v_trans.idtransacao, v_sol.idsolicitacao, v_sol.idlocatario, p_mp_payment_id,
    p_mp_status, p_status_detail, p_amount_centavos, coalesce(p_refunded_centavos, 0),
    upper(coalesce(p_currency_id, 'BRL')), p_metodo_pagamento, p_tipo_pagamento, v_ultimos4, p_live_mode,
    v_duplicado, v_divergente, p_pago_em, now()
  )
  on conflict (mp_payment_id) where mp_payment_id is not null do update
  set status_mp = excluded.status_mp,
      status_detail = excluded.status_detail,
      valor_reembolsado_centavos = excluded.valor_reembolsado_centavos,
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
      'duplicado', v_duplicado,
      'idsolicitacao', v_sol.idsolicitacao
    );
  end if;

  -- Etapa 7: Matriz de transição de status válida (não regride pedidos)
  v_novo_status_trans := v_trans.status_pagamento;
  v_novo_status_sol   := v_sol.status;

  if p_mp_status in ('pending', 'in_process', 'authorized') then
    -- Mantém pendente / aguardando_pagamento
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
    -- Tentativas múltiplas: pedido permanece em aguardando_pagamento até aprovar ou expirar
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

create or replace function public.mp_expirar_pagamentos_pendentes()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  with expiradas as (
    update public.solicitacao_aluguel
    set status = 'cancelado'
    where eh_moderacao = false
      and status = 'aguardando_pagamento'
      and pagamento_expira_em is not null
      and pagamento_expira_em < now()
    returning idsolicitacao
  )
  update public.transacao_aluguel t
  set status_pagamento = 'cancelado',
      atualizado_em = now()
  from expiradas e
  where t.idsolicitacao = e.idsolicitacao
    and t.status_pagamento = 'pendente';

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.mp_reservar_fila_webhook(integer) from public, anon, authenticated;
grant execute on function public.mp_reservar_fila_webhook(integer) to service_role;

revoke all on function public.mp_processar_pagamento_server(text, text, text, text, bigint, bigint, text, text, text, boolean, timestamptz, text) from public, anon, authenticated;
grant execute on function public.mp_processar_pagamento_server(text, text, text, text, bigint, bigint, text, text, text, boolean, timestamptz, text) to service_role;

revoke all on function public.mp_expirar_pagamentos_pendentes() from public, anon, authenticated;
grant execute on function public.mp_expirar_pagamentos_pendentes() to service_role;

-- -----------------------------------------------------------------------------
-- 5. Compatibilidade com admin_delete_item, admin_delete_user e views insights
-- -----------------------------------------------------------------------------
create or replace function public.admin_delete_item(p_iditem integer)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_sol_ids   int[];
  v_trans_ids int[];
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  select array_agg(idsolicitacao) into v_sol_ids
  from public.solicitacao_aluguel where iditem = p_iditem;

  select array_agg(idtransacao) into v_trans_ids
  from public.transacao_aluguel where iditem = p_iditem;

  if v_sol_ids is not null then
    delete from public.mp_alertas where idsolicitacao = any(v_sol_ids);
    delete from public.avaliacao  where idsolicitacao = any(v_sol_ids);
    delete from public.pagamento  where idsolicitacao = any(v_sol_ids);
    delete from public.mensagem_chat where idsolicitacao = any(v_sol_ids);
    delete from public.mensagem      where idsolicitacao = any(v_sol_ids);
  end if;
  if v_trans_ids is not null then
    delete from public.pagamento where idtransacao = any(v_trans_ids);
  end if;
  delete from public.transacao_aluguel where iditem = p_iditem;
  delete from public.solicitacao_aluguel where iditem = p_iditem;
  delete from public.fotoitem where iditem = p_iditem;
  delete from public.item     where iditem = p_iditem;
  return true;
end;
$$;

create or replace function public.admin_delete_user(p_iduser bigint)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_auth_id uuid;
  v_item_id int;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  select auth_id into v_auth_id from public.users where id = p_iduser;

  if v_auth_id is not null then
    for v_item_id in (select iditem from public.item where idlocador = v_auth_id) loop
      perform public.admin_delete_item(v_item_id);
    end loop;
  end if;

  delete from public.avaliacao      where idavaliador = p_iduser or idavaliado = p_iduser;
  delete from public.ticket_suporte where idusuario = p_iduser;
  delete from public.notificacao    where idusuario = p_iduser;
  delete from public.mp_alertas
   where idsolicitacao in (select idsolicitacao from public.solicitacao_aluguel
                           where idlocador = p_iduser or idlocatario = p_iduser);
  delete from public.pagamento      where idlocatario = p_iduser;
  delete from public.transacao_aluguel where idlocador = p_iduser or idlocatario = p_iduser;
  delete from public.mensagem_chat  where idremetente = p_iduser or iddestinatario = p_iduser;
  delete from public.mensagem
   where idsolicitacao in (select idsolicitacao from public.solicitacao_aluguel
                           where idlocador = p_iduser or idlocatario = p_iduser);
  delete from public.solicitacao_aluguel where idlocador = p_iduser or idlocatario = p_iduser;
  delete from public.users where id = p_iduser;
  return true;
end;
$$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'insights') then
    execute $v$
      create or replace view insights.v_kpi_resumo as
      with s as (
        select
          count(*) filter (where coalesce(eh_moderacao, false) = false) as total_solicitacoes,
          count(*) filter (where coalesce(eh_moderacao, false) = false and status = 'concluido') as concluidas,
          count(*) filter (where coalesce(eh_moderacao, false) = false and status = 'rejeitado') as rejeitadas,
          count(*) filter (where coalesce(eh_moderacao, false) = false and status = 'cancelado') as canceladas,
          count(*) filter (where coalesce(eh_moderacao, false) = false and status in
            ('aprovado','aguardando_entrega','em_andamento','aguardando_devolucao','concluido')) as aprovadas,
          coalesce(sum(valor_total_previsto) filter (where coalesce(eh_moderacao, false) = false and status = 'concluido'), 0) as receita_bruta,
          avg(valor_total_previsto) filter (where coalesce(eh_moderacao, false) = false and status = 'concluido') as ticket_medio,
          avg(data_fim_prevista - data_inicio_prevista) filter (where coalesce(eh_moderacao, false) = false and status = 'concluido') as media_dias_aluguel
        from public.solicitacao_aluguel
      )
      select
        (select count(*) from public.item) as itens_anunciados,
        (select count(*) from public.item where disponivel) as itens_disponiveis,
        (select count(*) from public.users) as usuarios_cadastrados,
        s.total_solicitacoes,
        s.concluidas,
        s.rejeitadas,
        s.canceladas,
        round(100.0 * s.aprovadas / nullif(s.aprovadas + s.rejeitadas, 0), 1) as taxa_aprovacao_pct,
        round(100.0 * s.concluidas / nullif(s.total_solicitacoes, 0), 1) as taxa_conclusao_pct,
        round(s.ticket_medio, 2) as ticket_medio,
        round(s.media_dias_aluguel, 1) as media_dias_aluguel,
        s.receita_bruta,
        round(s.receita_bruta * 0.10, 2) as comissao_potencial
      from s;
    $v$;

    execute $v$
      create or replace view insights.v_fato_solicitacoes as
      select
        sa.idsolicitacao as solicitacao_id,
        coalesce(sa.data_solicitacao::date, sa.data_inicio_prevista) as data_pedido,
        date_trunc('month', coalesce(sa.data_solicitacao::date, sa.data_inicio_prevista))::date as mes,
        case sa.status
          when 'pendente'             then 'Pendente'
          when 'aguardando_pagamento' then 'Aguardando pagamento'
          when 'aprovado'             then 'Aprovado'
          when 'aguardando_entrega'   then 'Aguardando entrega'
          when 'em_andamento'         then 'Em andamento'
          when 'aguardando_devolucao' then 'Aguardando devolução'
          when 'concluido'            then 'Concluído'
          when 'rejeitado'            then 'Rejeitado'
          when 'cancelado'            then 'Cancelado'
          else 'Sem status'
        end as status,
        case
          when sa.status in ('aprovado','aguardando_entrega','em_andamento','aguardando_devolucao','concluido') then 'Aceito'
          when sa.status = 'rejeitado' then 'Recusado'
          when sa.status = 'cancelado' then 'Cancelado'
          else 'Pendente'
        end as resultado,
        coalesce(c.nome_categoria, 'Sem categoria') as categoria,
        i.nome as item,
        i.valor_aluguel_diario as diaria,
        greatest(sa.data_fim_prevista - sa.data_inicio_prevista, 1) as dias,
        sa.valor_total_previsto as valor_pedido,
        case when sa.status = 'concluido' then sa.valor_total_previsto else 0 end as receita,
        1 as solicitacoes,
        case when sa.status in ('aprovado','aguardando_entrega','em_andamento','aguardando_devolucao','concluido') then 1 else 0 end as aceitas,
        case when sa.status = 'rejeitado' then 1 else 0 end as recusadas,
        case when sa.status = 'cancelado' then 1 else 0 end as canceladas,
        case when sa.status = 'concluido' then 1 else 0 end as concluidas,
        coalesce(pl.uf, 'Não informado') as uf,
        coalesce(pl.grande_regiao, 'Não informado') as grande_regiao,
        coalesce(pl.faixa_etaria, 'Não informado') as faixa_etaria,
        coalesce(pl.sexo, 'Outro / não informado') as sexo,
        coalesce(po.uf, 'Não informado') as uf_locador
      from public.solicitacao_aluguel sa
      left join public.item i on i.iditem = sa.iditem
      left join public.categoria c on c.idcategoria = i.idcategoria
      left join insights.v_perfil_usuario pl on pl.id = sa.idlocatario
      left join insights.v_perfil_usuario po on po.id = sa.idlocador
      where coalesce(sa.eh_moderacao, false) = false;
    $v$;
  end if;
end $$;

commit;

-- =============================================================================
-- Agendamento pg_cron (Etapa 8 — executar no SQL Editor após deploy das functions)
-- =============================================================================
-- Expira pagamentos vencidos a cada 5 minutos no próprio PostgreSQL:
-- select cron.schedule('mp-expirar-pagamentos', '*/5 * * * *', $$select public.mp_expirar_pagamentos_pendentes();$$);
--
-- Reconcilia pedidos em aguardando_pagamento a cada 30 minutos (requer pg_net):
-- select cron.schedule(
--   'mp-reconcile-30m',
--   '*/30 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://<SEU-PROJETO>.supabase.co/functions/v1/mp-reconcile',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-internal-secret', '<SEU_MP_WORKER_INTERNAL_SECRET>'
--     ),
--     body := '{}'::jsonb
--   );
--   $$
-- );
