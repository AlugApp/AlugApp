-- =============================================================================
-- Notificações Persistentes na Plataforma (In-App + Realtime)
-- =============================================================================
-- * Tabela public.notificacoes_app gravada EXCLUSIVAMENTE por triggers/servidor
--   (SECURITY DEFINER / service_role). Clientes só podem ler e marcar como lida.
-- * Dispara notificações detalhadas para eventos de aluguel, pagamento aprovado,
--   estorno total/parcial confirmado, prazo expirado e disputas/chargebacks.
-- * Idempotente e sem operações destrutivas.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Tabela e índices
-- -----------------------------------------------------------------------------
create table if not exists public.notificacoes_app (
  id             bigserial primary key,
  idusuario      bigint not null references public.users(id) on delete cascade,
  idsolicitacao  integer references public.solicitacao_aluguel(idsolicitacao) on delete set null,
  tipo           text not null,
  titulo         text not null,
  mensagem       text not null,
  mp_payment_id  text,
  valor_centavos bigint,
  lida           boolean not null default false,
  criado_em      timestamptz not null default now()
);

create index if not exists idx_notificacoes_app_usuario
  on public.notificacoes_app (idusuario, lida, criado_em desc);

-- -----------------------------------------------------------------------------
-- 2. RLS, permissões mínimas e proteção de colunas
-- -----------------------------------------------------------------------------
alter table public.notificacoes_app enable row level security;

revoke all on public.notificacoes_app from anon, authenticated;
grant select, update (lida) on public.notificacoes_app to authenticated;

drop policy if exists notificacoes_app_select_proprio on public.notificacoes_app;
create policy notificacoes_app_select_proprio on public.notificacoes_app
  for select to authenticated
  using (idusuario = (select public.meu_usuario_id()));

drop policy if exists notificacoes_app_update_lida_proprio on public.notificacoes_app;
create policy notificacoes_app_update_lida_proprio on public.notificacoes_app
  for update to authenticated
  using (idusuario = (select public.meu_usuario_id()))
  with check (idusuario = (select public.meu_usuario_id()));

create or replace function public.fn_notificacoes_app_protege_colunas()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if new.id is distinct from old.id
       or new.idusuario is distinct from old.idusuario
       or new.idsolicitacao is distinct from old.idsolicitacao
       or new.tipo is distinct from old.tipo
       or new.titulo is distinct from old.titulo
       or new.mensagem is distinct from old.mensagem
       or new.mp_payment_id is distinct from old.mp_payment_id
       or new.valor_centavos is distinct from old.valor_centavos
       or new.criado_em is distinct from old.criado_em then
      raise exception 'Apenas o status de leitura (lida) pode ser atualizado' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_notificacoes_app_protege_colunas on public.notificacoes_app;
create trigger trg_notificacoes_app_protege_colunas
  before update on public.notificacoes_app
  for each row execute function public.fn_notificacoes_app_protege_colunas();

-- Habilita Realtime na tabela public.notificacoes_app (se publicação existir)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'notificacoes_app'
    ) then
      alter publication supabase_realtime add table public.notificacoes_app;
    end if;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 3. Função auxiliar de formatação monetária
-- -----------------------------------------------------------------------------
create or replace function public.formatar_brl_centavos(p_centavos bigint)
returns text
language sql immutable
set search_path = public
as $$
  select 'R$ ' || replace(to_char(coalesce(p_centavos, 0)::numeric / 100.0, 'FM999999990.00'), '.', ',');
$$;

-- -----------------------------------------------------------------------------
-- 4. Triggers de notificação em solicitacao_aluguel e transacao_aluguel
-- -----------------------------------------------------------------------------
create or replace function public.fn_notificar_solicitacao_insert()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_item_nome text;
  v_locatario_nome text;
begin
  if coalesce(new.eh_moderacao, false) or new.iditem is null then
    return new;
  end if;

  select nome into v_item_nome from public.item where iditem = new.iditem;
  select "fullName" into v_locatario_nome from public.users where id = new.idlocatario;

  insert into public.notificacoes_app (
    idusuario, idsolicitacao, tipo, titulo, mensagem, valor_centavos
  ) values (
    new.idlocador,
    new.idsolicitacao,
    'solicitacao_nova',
    coalesce(v_locatario_nome, 'Alguém') || ' solicitou "' || coalesce(v_item_nome, 'Item') || '"',
    'Acesse o Chat para aceitar ou recusar a solicitação.',
    round(coalesce(new.valor_total_previsto, 0) * 100)::bigint
  );

  return new;
end;
$$;

drop trigger if exists trg_notificar_solicitacao_insert on public.solicitacao_aluguel;
create trigger trg_notificar_solicitacao_insert
  after insert on public.solicitacao_aluguel
  for each row execute function public.fn_notificar_solicitacao_insert();

create or replace function public.fn_notificar_solicitacao_update()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_item_nome text;
  v_locador_nome text;
  v_locatario_nome text;
  v_valor_cents bigint;
  v_status_pag text;
begin
  if coalesce(new.eh_moderacao, false) or new.status is not distinct from old.status then
    return new;
  end if;

  select nome into v_item_nome from public.item where iditem = new.iditem;
  select "fullName" into v_locador_nome from public.users where id = new.idlocador;
  select "fullName" into v_locatario_nome from public.users where id = new.idlocatario;

  v_item_nome := coalesce(v_item_nome, 'Item');
  v_locador_nome := coalesce(v_locador_nome, 'Locador');
  v_locatario_nome := coalesce(v_locatario_nome, 'Locatário');
  v_valor_cents := round(coalesce(new.valor_total_previsto, 0) * 100)::bigint;

  if new.status = 'aguardando_pagamento' then
    insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem, valor_centavos)
    values (
      new.idlocatario,
      new.idsolicitacao,
      'solicitacao_aceita',
      'Pedido de "' || v_item_nome || '" aceito!',
      'Pague ' || public.formatar_brl_centavos(v_valor_cents) || ' pelo Mercado Pago no Chat para liberar a entrega.',
      v_valor_cents
    );

  elsif new.status = 'rejeitado' then
    insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
    values (
      new.idlocatario,
      new.idsolicitacao,
      'solicitacao_recusada',
      'Pedido de "' || v_item_nome || '" recusado',
      v_locador_nome || ' não pôde aceitar a solicitação desta vez.'
    );

  elsif new.status = 'aguardando_entrega' then
    insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
    values (
      new.idlocatario,
      new.idsolicitacao,
      'entrega_pronta',
      '"' || v_item_nome || '" está pronto para entrega!',
      'Acesse o Chat e confirme o recebimento com uma foto quando retirar o item.'
    );

  elsif new.status = 'em_andamento' then
    insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
    values (
      new.idlocador,
      new.idsolicitacao,
      'entrega_confirmada',
      v_locatario_nome || ' confirmou o recebimento de "' || v_item_nome || '"',
      'O aluguel está em andamento até a devolução combinada.'
    );

  elsif new.status = 'aguardando_devolucao' then
    insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
    values (
      new.idlocador,
      new.idsolicitacao,
      'devolucao_informada',
      v_locatario_nome || ' informou a devolução de "' || v_item_nome || '"',
      'Confira as condições do item e confirme a devolução no Chat.'
    );

  elsif new.status = 'concluido' then
    insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
    values
      (
        new.idlocatario,
        new.idsolicitacao,
        'aluguel_concluido',
        'Aluguel de "' || v_item_nome || '" concluído!',
        'Devolução confirmada! Você já pode avaliar ' || v_locador_nome || ' no Chat.'
      ),
      (
        new.idlocador,
        new.idsolicitacao,
        'aluguel_concluido',
        'Aluguel de "' || v_item_nome || '" concluído!',
        'Devolução finalizada! Você já pode avaliar ' || v_locatario_nome || ' no Chat.'
      );

  elsif new.status = 'cancelado' then
    select status_pagamento into v_status_pag
    from public.transacao_aluguel
    where idsolicitacao = new.idsolicitacao;

    -- Se já houve estorno confirmado, trg_notificar_transacao_pagamento envia a notificação detalhada
    if coalesce(v_status_pag, '') = 'reembolsado' then
      return new;
    end if;

    if old.status = 'aguardando_pagamento'
       and new.pagamento_expira_em is not null
       and new.pagamento_expira_em < now() then
      insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
      values
        (
          new.idlocatario,
          new.idsolicitacao,
          'pagamento_expirado',
          'Prazo expirado para "' || v_item_nome || '"',
          'O prazo de 24h para pagamento encerrou e o pedido foi cancelado.'
        ),
        (
          new.idlocador,
          new.idsolicitacao,
          'pagamento_expirado',
          'Prazo de pagamento expirado ("' || v_item_nome || '")',
          'O locatário não concluiu o pagamento no prazo; o item voltou a ficar disponível.'
        );
    else
      insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem)
      values
        (
          new.idlocatario,
          new.idsolicitacao,
          'aluguel_cancelado',
          'Aluguel de "' || v_item_nome || '" cancelado',
          'A solicitação foi encerrada e o item foi liberado.'
        ),
        (
          new.idlocador,
          new.idsolicitacao,
          'aluguel_cancelado',
          'Aluguel de "' || v_item_nome || '" cancelado',
          'A solicitação foi cancelada e o item voltou a ficar disponível.'
        );
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_notificar_solicitacao_update on public.solicitacao_aluguel;
create trigger trg_notificar_solicitacao_update
  after update of status on public.solicitacao_aluguel
  for each row execute function public.fn_notificar_solicitacao_update();

create or replace function public.fn_notificar_transacao_pagamento()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_status_mudou boolean;
  v_parcial_cresceu boolean;
  v_item_nome text;
  v_locatario_nome text;
  v_valor_fmt text;
  v_reembolso_fmt text;
begin
  if tg_op = 'INSERT' then
    if coalesce(new.status_pagamento, 'pendente') = 'pendente' then
      return new;
    end if;
  else
    v_status_mudou := new.status_pagamento is distinct from old.status_pagamento;
    v_parcial_cresceu :=
      new.status_pagamento = 'reembolsado_parcial'
      and coalesce(new.valor_reembolsado_centavos, 0) > coalesce(old.valor_reembolsado_centavos, 0);

    if not v_status_mudou and not v_parcial_cresceu then
      return new;
    end if;
  end if;

  select nome into v_item_nome from public.item where iditem = new.iditem;
  select "fullName" into v_locatario_nome from public.users where id = new.idlocatario;

  v_item_nome := coalesce(v_item_nome, 'Item');
  v_locatario_nome := coalesce(v_locatario_nome, 'Locatário');
  v_valor_fmt := public.formatar_brl_centavos(
    case when coalesce(new.valor_pago_centavos, 0) > 0 then new.valor_pago_centavos else new.valor_esperado_centavos end
  );
  v_reembolso_fmt := public.formatar_brl_centavos(new.valor_reembolsado_centavos);

  if new.status_pagamento = 'pago' then
    insert into public.notificacoes_app (
      idusuario, idsolicitacao, tipo, titulo, mensagem, mp_payment_id, valor_centavos
    ) values
      (
        new.idlocatario,
        new.idsolicitacao,
        'pagamento_aprovado',
        'Pagamento confirmado!',
        'Seu pagamento de ' || v_valor_fmt || ' para "' || v_item_nome || '" foi aprovado no Mercado Pago.',
        new.mp_payment_id_aprovado,
        coalesce(new.valor_pago_centavos, new.valor_esperado_centavos)
      ),
      (
        new.idlocador,
        new.idsolicitacao,
        'pagamento_aprovado',
        'Pagamento recebido!',
        v_locatario_nome || ' pagou ' || v_valor_fmt || ' por "' || v_item_nome || '". Registre a foto antes da entrega no Chat.',
        new.mp_payment_id_aprovado,
        coalesce(new.valor_pago_centavos, new.valor_esperado_centavos)
      );

  elsif new.status_pagamento = 'reembolsado' then
    insert into public.notificacoes_app (
      idusuario, idsolicitacao, tipo, titulo, mensagem, mp_payment_id, valor_centavos
    ) values
      (
        new.idlocatario,
        new.idsolicitacao,
        'estorno_confirmado',
        'Estorno confirmado!',
        'O estorno de ' || v_reembolso_fmt || ' referente a "' || v_item_nome || '" foi confirmado no Mercado Pago.',
        new.mp_payment_id_aprovado,
        new.valor_reembolsado_centavos
      ),
      (
        new.idlocador,
        new.idsolicitacao,
        'estorno_confirmado',
        'Aluguel cancelado com estorno',
        'O pagamento de ' || v_reembolso_fmt || ' para "' || v_item_nome || '" foi estornado e o item foi liberado.',
        new.mp_payment_id_aprovado,
        new.valor_reembolsado_centavos
      );

  elsif new.status_pagamento = 'reembolsado_parcial' then
    insert into public.notificacoes_app (
      idusuario, idsolicitacao, tipo, titulo, mensagem, mp_payment_id, valor_centavos
    ) values
      (
        new.idlocatario,
        new.idsolicitacao,
        'estorno_parcial',
        'Estorno parcial registrado',
        'Reembolso parcial de ' || v_reembolso_fmt || ' para "' || v_item_nome || '" confirmado no Mercado Pago.',
        new.mp_payment_id_aprovado,
        new.valor_reembolsado_centavos
      ),
      (
        new.idlocador,
        new.idsolicitacao,
        'estorno_parcial',
        'Estorno parcial registrado',
        'Reembolso parcial de ' || v_reembolso_fmt || ' aplicado no pedido de "' || v_item_nome || '".',
        new.mp_payment_id_aprovado,
        new.valor_reembolsado_centavos
      );

  elsif new.status_pagamento in ('em_disputa', 'chargeback') then
    insert into public.notificacoes_app (
      idusuario, idsolicitacao, tipo, titulo, mensagem, mp_payment_id, valor_centavos
    ) values
      (
        new.idlocatario,
        new.idsolicitacao,
        'pagamento_em_disputa',
        'Pagamento em análise/disputa',
        'Há uma contestação registrada no Mercado Pago para "' || v_item_nome || '".',
        new.mp_payment_id_aprovado,
        new.valor_pago_centavos
      ),
      (
        new.idlocador,
        new.idsolicitacao,
        'pagamento_em_disputa',
        'Alerta: pagamento em disputa',
        'O pagamento de "' || v_item_nome || '" entrou em mediação/chargeback no Mercado Pago.',
        new.mp_payment_id_aprovado,
        new.valor_pago_centavos
      );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_notificar_transacao_pagamento on public.transacao_aluguel;
create trigger trg_notificar_transacao_pagamento
  after insert or update of status_pagamento, valor_reembolsado_centavos on public.transacao_aluguel
  for each row execute function public.fn_notificar_transacao_pagamento();

commit;
