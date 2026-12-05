-- =============================================================================
-- Issue #199 — Chat: apagar e silenciar conversa
-- =============================================================================
-- Cada pessoa pode apagar ou silenciar a conversa com outra pessoa no Chat.
-- Nada é apagado no banco: mensagens, pedidos e conversas continuam guardados
-- (histórico, pagamentos, moderação). Fica só a preferência de quem apagou:
--
--   1. public.conversa_preferencia: uma linha por (pessoa, outra pessoa) com
--      oculta, apagada_em, ultima_solicitacao, ultima_conversa e silenciada;
--   2. RLS: cada pessoa lê e grava só as próprias preferências;
--   3. gatilho fn_conversa_preferencia_blindagem (SECURITY INVOKER, ver
--      DOCUMENTACAO 3.4): a linha é sempre do usuário da sessão; não apaga
--      com pedido pendente ou aluguel em andamento com a pessoa; ao apagar, o
--      servidor marca a hora e até qual pedido e conversa a conversa foi
--      apagada (o app esconde o que veio antes);
--   4. a conversa reaparece (como no WhatsApp) quando chega mensagem, pedido
--      ou conversa nova entre as duas pessoas, mostrando só o que é novo.
--      Gatilhos SECURITY DEFINER, porque gravam a preferência da outra pessoa.
--
-- Silenciar não muda o banco das mensagens: o app só deixa de mostrar o aviso
-- de mensagem nova daquela pessoa.
--
-- Depende de 20261205_conversa_antes_do_aluguel.sql (conversa_item,
-- mensagem_conversa) e de public.meu_usuario_id().
-- Pode rodar mais de uma vez. Desfazer: supabase/rollback/20261210_conversa_apagar_silenciar_rollback.sql
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Tabela
-- -----------------------------------------------------------------------------
create table if not exists public.conversa_preferencia (
  idusuario          bigint  not null references public.users(id) on delete cascade,
  idoutro            bigint  not null references public.users(id) on delete cascade,
  oculta             boolean not null default false,
  apagada_em         timestamptz,
  ultima_solicitacao integer,
  ultima_conversa    integer,
  silenciada         boolean not null default false,
  atualizado_em      timestamptz not null default now(),
  primary key (idusuario, idoutro),
  constraint conversa_preferencia_outra_pessoa check (idusuario <> idoutro)
);

comment on table public.conversa_preferencia is
  'Conversa apagada ou silenciada no Chat (#199). Só a preferência de quem apagou; as mensagens continuam no banco.';
comment on column public.conversa_preferencia.oculta is
  'true = some da lista. Volta a false quando chega mensagem, pedido ou conversa nova entre as duas pessoas.';
comment on column public.conversa_preferencia.apagada_em is
  'Última vez que apagou: mensagens até essa hora não aparecem mais para a pessoa.';
comment on column public.conversa_preferencia.ultima_solicitacao is
  'Maior idsolicitacao com a outra pessoa quando apagou: pedidos até ele não aparecem mais.';
comment on column public.conversa_preferencia.ultima_conversa is
  'Maior idconversa (conversa antes do aluguel) com a outra pessoa quando apagou.';

-- -----------------------------------------------------------------------------
-- 2. RLS
-- -----------------------------------------------------------------------------
alter table public.conversa_preferencia enable row level security;

revoke all on public.conversa_preferencia from anon, authenticated;
grant select, insert, update on public.conversa_preferencia to authenticated;

drop policy if exists conversa_preferencia_select_propria on public.conversa_preferencia;
drop policy if exists conversa_preferencia_insert_propria on public.conversa_preferencia;
drop policy if exists conversa_preferencia_update_propria on public.conversa_preferencia;
create policy conversa_preferencia_select_propria on public.conversa_preferencia
  for select to authenticated
  using (idusuario = (select public.meu_usuario_id()));
create policy conversa_preferencia_insert_propria on public.conversa_preferencia
  for insert to authenticated
  with check (idusuario = (select public.meu_usuario_id()));
create policy conversa_preferencia_update_propria on public.conversa_preferencia
  for update to authenticated
  using (idusuario = (select public.meu_usuario_id()))
  with check (idusuario = (select public.meu_usuario_id()));

-- -----------------------------------------------------------------------------
-- 3. Blindagem (SECURITY INVOKER: confere current_user, #187)
-- -----------------------------------------------------------------------------
create or replace function public.fn_conversa_preferencia_blindagem()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_old public.conversa_preferencia%rowtype;
  v_apagando boolean;
begin
  if tg_op = 'UPDATE' then
    v_old := old;
  end if;
  new.atualizado_em := now();

  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  new.idusuario := public.meu_usuario_id();
  if tg_op = 'UPDATE' then
    new.idoutro := old.idoutro;
  end if;

  -- O app não escolhe essas datas e limites: só o servidor, ao apagar.
  new.apagada_em := v_old.apagada_em;
  new.ultima_solicitacao := v_old.ultima_solicitacao;
  new.ultima_conversa := v_old.ultima_conversa;

  v_apagando := new.oculta and not coalesce(v_old.oculta, false);
  if v_apagando then
    if exists (
      select 1 from public.solicitacao_aluguel s
      where coalesce(s.eh_moderacao, false) = false
        and s.status in ('pendente', 'aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
        and ((s.idlocador = new.idusuario and s.idlocatario = new.idoutro)
          or (s.idlocador = new.idoutro and s.idlocatario = new.idusuario))
    ) then
      raise exception 'Não dá para apagar a conversa enquanto houver um pedido pendente ou um aluguel em andamento com esta pessoa.'
        using errcode = '22023';
    end if;

    new.apagada_em := now();
    select max(s.idsolicitacao) into new.ultima_solicitacao
    from public.solicitacao_aluguel s
    where (s.idlocador = new.idusuario and s.idlocatario = new.idoutro)
       or (s.idlocador = new.idoutro and s.idlocatario = new.idusuario);
    select max(c.idconversa) into new.ultima_conversa
    from public.conversa_item c
    where (c.idlocador = new.idusuario and c.idinteressado = new.idoutro)
       or (c.idlocador = new.idoutro and c.idinteressado = new.idusuario);
  end if;

  return new;
end;
$$;

drop trigger if exists trg_conversa_preferencia_blindagem on public.conversa_preferencia;
create trigger trg_conversa_preferencia_blindagem
  before insert or update on public.conversa_preferencia
  for each row execute function public.fn_conversa_preferencia_blindagem();

-- -----------------------------------------------------------------------------
-- 4. A conversa reaparece quando há novidade entre as duas pessoas
-- -----------------------------------------------------------------------------
-- SECURITY DEFINER: grava a preferência das duas pessoas, inclusive a de quem
-- não está logado. Só desliga "oculta"; não lê nem devolve dados.
create or replace function public.conversa_reaparece(p_a bigint, p_b bigint)
returns void
language sql
security definer
set search_path = public
as $$
  update public.conversa_preferencia
  set oculta = false
  where oculta
    and ((idusuario = p_a and idoutro = p_b) or (idusuario = p_b and idoutro = p_a));
$$;

revoke all on function public.conversa_reaparece(bigint, bigint) from public, anon, authenticated;

create or replace function public.fn_conversa_reaparece_mensagem()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_locador bigint;
  v_locatario bigint;
begin
  select s.idlocador, s.idlocatario into v_locador, v_locatario
  from public.solicitacao_aluguel s
  where s.idsolicitacao = new.idsolicitacao and coalesce(s.eh_moderacao, false) = false;
  if v_locador is not null and v_locatario is not null then
    perform public.conversa_reaparece(v_locador, v_locatario);
  end if;
  return new;
end;
$$;

create or replace function public.fn_conversa_reaparece_mensagem_conversa()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_locador bigint;
  v_interessado bigint;
begin
  select c.idlocador, c.idinteressado into v_locador, v_interessado
  from public.conversa_item c where c.idconversa = new.idconversa;
  if v_locador is not null and v_interessado is not null then
    perform public.conversa_reaparece(v_locador, v_interessado);
  end if;
  return new;
end;
$$;

create or replace function public.fn_conversa_reaparece_solicitacao()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not coalesce(new.eh_moderacao, false) and new.idlocador is not null and new.idlocatario is not null then
    perform public.conversa_reaparece(new.idlocador, new.idlocatario);
  end if;
  return new;
end;
$$;

create or replace function public.fn_conversa_reaparece_conversa_item()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.conversa_reaparece(new.idlocador, new.idinteressado);
  return new;
end;
$$;

drop trigger if exists trg_conversa_reaparece_mensagem on public.mensagem;
create trigger trg_conversa_reaparece_mensagem
  after insert on public.mensagem
  for each row execute function public.fn_conversa_reaparece_mensagem();

drop trigger if exists trg_conversa_reaparece_mensagem_conversa on public.mensagem_conversa;
create trigger trg_conversa_reaparece_mensagem_conversa
  after insert on public.mensagem_conversa
  for each row execute function public.fn_conversa_reaparece_mensagem_conversa();

drop trigger if exists trg_conversa_reaparece_solicitacao on public.solicitacao_aluguel;
create trigger trg_conversa_reaparece_solicitacao
  after insert on public.solicitacao_aluguel
  for each row execute function public.fn_conversa_reaparece_solicitacao();

drop trigger if exists trg_conversa_reaparece_conversa_item on public.conversa_item;
create trigger trg_conversa_reaparece_conversa_item
  after insert on public.conversa_item
  for each row execute function public.fn_conversa_reaparece_conversa_item();

-- -----------------------------------------------------------------------------
-- 5. Realtime: a lista do Chat atualiza quando a conversa reaparece
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversa_preferencia'
     ) then
    execute 'alter publication supabase_realtime add table public.conversa_preferencia';
  end if;
end;
$$;

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; não grava nada, só conta):
--   select
--     (select count(*) from public.conversa_preferencia) as preferencias,
--     (select bool_or(p.prosecdef) from pg_trigger t join pg_proc p on p.oid = t.tgfoid
--       where t.tgname = 'trg_conversa_preferencia_blindagem') as blindagem_definer,  -- esperado false
--     (select count(*) from pg_trigger
--       where tgname like 'trg_conversa_reaparece_%') as gatilhos_reaparece;           -- esperado 4
-- -----------------------------------------------------------------------------
