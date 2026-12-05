-- =============================================================================
-- Issue #184 — Conversar com o anunciante antes de alugar
-- =============================================================================
-- Até aqui o chat só existia depois de uma solicitação de aluguel (as
-- mensagens ficam em public.mensagem, ligadas a idsolicitacao). Para tirar uma
-- dúvida sobre o item, o interessado precisava pedir o aluguel com datas.
--
-- Esta migration cria a conversa antes do aluguel, em tabelas próprias (como o
-- canal de moderação da #96). Assim não existe solicitação falsa: a conversa
-- não entra no Dashboard, no Histórico, nos insights nem na disponibilidade.
--
--   1. public.conversa_item: uma conversa aberta por item e interessado;
--   2. public.mensagem_conversa: as mensagens, com as regras do chat do
--      aluguel (remetente da sessão, 1 a 2000 caracteres, censura, imutáveis);
--   3. RPC abrir_conversa_item(p_iditem): abre ou reaproveita a conversa;
--   4. a conversa fecha (encerrada_em) quando o aluguel daquele item entre as
--      duas pessoas é concluído, depois da devolução, ou quando o anúncio é
--      excluído. O histórico continua visível; só não aceita mensagem nova;
--   5. o anunciante recebe uma notificação na primeira mensagem do interessado.
--
-- Depende de 20261204_item_exclusao_logica.sql (item.excluido_em).
-- Pode rodar mais de uma vez. Desfazer: supabase/rollback/20261205_conversa_antes_do_aluguel_rollback.sql
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Tabelas
-- -----------------------------------------------------------------------------
create table if not exists public.conversa_item (
  idconversa    bigint generated always as identity primary key,
  iditem        integer not null references public.item(iditem) on delete cascade,
  idinteressado bigint  not null references public.users(id) on delete cascade,
  idlocador     bigint  not null references public.users(id) on delete cascade,
  criado_em     timestamptz not null default now(),
  encerrada_em  timestamptz,
  constraint conversa_item_participantes_distintos check (idinteressado <> idlocador)
);

-- No máximo uma conversa aberta por item e interessado.
create unique index if not exists conversa_item_aberta_uidx
  on public.conversa_item (iditem, idinteressado) where encerrada_em is null;
create index if not exists conversa_item_interessado_idx on public.conversa_item (idinteressado);
create index if not exists conversa_item_locador_idx on public.conversa_item (idlocador);

create table if not exists public.mensagem_conversa (
  idmensagem  bigint generated always as identity primary key,
  idconversa  bigint not null references public.conversa_item(idconversa) on delete cascade,
  idremetente bigint not null references public.users(id) on delete cascade,
  conteudo    text   not null check (length(btrim(conteudo)) between 1 and 2000),
  criado_em   timestamptz not null default now()
);

create index if not exists mensagem_conversa_conversa_idx
  on public.mensagem_conversa (idconversa, criado_em, idmensagem);

-- -----------------------------------------------------------------------------
-- 2. RLS: só os dois participantes (e administradores) leem; mensagem nova só
--    em conversa aberta. Conversas nascem pela RPC e fecham por trigger.
-- -----------------------------------------------------------------------------
alter table public.conversa_item enable row level security;
alter table public.mensagem_conversa enable row level security;

revoke all on public.conversa_item from anon, authenticated;
revoke all on public.mensagem_conversa from anon, authenticated;
grant select on public.conversa_item to authenticated;
grant select, insert, delete on public.mensagem_conversa to authenticated;

drop policy if exists conversa_item_select_participante on public.conversa_item;
drop policy if exists conversa_item_select_admin on public.conversa_item;
create policy conversa_item_select_participante on public.conversa_item
  for select to authenticated
  using (idinteressado = (select public.meu_usuario_id())
      or idlocador = (select public.meu_usuario_id()));
create policy conversa_item_select_admin on public.conversa_item
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists mensagem_conversa_select_participante on public.mensagem_conversa;
drop policy if exists mensagem_conversa_select_admin on public.mensagem_conversa;
drop policy if exists mensagem_conversa_insert_participante on public.mensagem_conversa;
drop policy if exists mensagem_conversa_delete_admin on public.mensagem_conversa;
create policy mensagem_conversa_select_participante on public.mensagem_conversa
  for select to authenticated
  using (exists (select 1 from public.conversa_item c
                 where c.idconversa = mensagem_conversa.idconversa
                   and (c.idinteressado = (select public.meu_usuario_id())
                        or c.idlocador = (select public.meu_usuario_id()))));
create policy mensagem_conversa_select_admin on public.mensagem_conversa
  for select to authenticated
  using ((select public.is_admin()));
create policy mensagem_conversa_insert_participante on public.mensagem_conversa
  for insert to authenticated
  with check (
    idremetente = (select public.meu_usuario_id())
    and exists (select 1 from public.conversa_item c
                where c.idconversa = mensagem_conversa.idconversa
                  and c.encerrada_em is null
                  and (c.idinteressado = (select public.meu_usuario_id())
                       or c.idlocador = (select public.meu_usuario_id())))
  );
create policy mensagem_conversa_delete_admin on public.mensagem_conversa
  for delete to authenticated
  using ((select public.is_admin()));

-- Mesmas regras de trg_mensagem_blindagem_insert, mais a conversa aberta
-- (mensagem clara em vez de erro genérico de RLS).
-- Sem security definer: dentro de uma função definer, current_user vira o dono
-- da função e a checagem de usuário do app (anon/authenticated) nunca valeria.
create or replace function public.fn_mensagem_conversa_blindagem()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_conteudo text;
begin
  if current_user in ('anon', 'authenticated') then
    new.criado_em := now();
    if new.idremetente is distinct from public.meu_usuario_id() then
      raise exception 'Remetente inválido para a sessão autenticada' using errcode = '42501';
    end if;
    if not exists (select 1 from public.conversa_item c
                   where c.idconversa = new.idconversa and c.encerrada_em is null) then
      raise exception 'Esta conversa foi encerrada' using errcode = '22023';
    end if;
  else
    new.criado_em := coalesce(new.criado_em, now());
  end if;

  v_conteudo := btrim(coalesce(new.conteudo, ''));
  if v_conteudo = '' then
    raise exception 'A mensagem não pode estar vazia' using errcode = '22023';
  end if;
  if char_length(v_conteudo) > 2000 then
    raise exception 'A mensagem excede o limite de 2000 caracteres' using errcode = '22023';
  end if;

  new.conteudo := public.censurar_texto(v_conteudo);
  return new;
end;
$$;

drop trigger if exists trg_mensagem_conversa_blindagem on public.mensagem_conversa;
create trigger trg_mensagem_conversa_blindagem
  before insert on public.mensagem_conversa
  for each row execute function public.fn_mensagem_conversa_blindagem();

-- -----------------------------------------------------------------------------
-- 3. Abrir a conversa pela tela do item
-- -----------------------------------------------------------------------------
create or replace function public.abrir_conversa_item(p_iditem integer)
returns bigint
language plpgsql security definer
set search_path = public
as $$
declare
  v_eu bigint := public.meu_usuario_id();
  v_excluido timestamptz;
  v_existe boolean;
  v_locador bigint;
  v_id bigint;
begin
  if v_eu is null then
    raise exception 'Entre na sua conta para conversar com o anunciante' using errcode = '42501';
  end if;
  if exists (select 1 from public.users where id = v_eu and coalesce(is_banned, false)) then
    raise exception 'Sua conta está suspensa' using errcode = '42501';
  end if;

  select true, excluido_em into v_existe, v_excluido from public.item where iditem = p_iditem;
  if v_existe is null then
    raise exception 'Anúncio não encontrado' using errcode = '22023';
  end if;
  if v_excluido is not null then
    raise exception 'Este anúncio foi removido pelo anunciante' using errcode = '22023';
  end if;

  v_locador := public.dono_do_item(p_iditem);
  if v_locador is null then
    raise exception 'Anunciante não encontrado' using errcode = '22023';
  end if;
  if v_locador = v_eu then
    raise exception 'Este anúncio é seu' using errcode = '22023';
  end if;

  select idconversa into v_id
  from public.conversa_item
  where iditem = p_iditem and idinteressado = v_eu and encerrada_em is null;

  if v_id is null then
    insert into public.conversa_item (iditem, idinteressado, idlocador)
    values (p_iditem, v_eu, v_locador)
    on conflict (iditem, idinteressado) where encerrada_em is null do nothing
    returning idconversa into v_id;

    -- Dois cliques ao mesmo tempo: a outra chamada criou primeiro.
    if v_id is null then
      select idconversa into v_id
      from public.conversa_item
      where iditem = p_iditem and idinteressado = v_eu and encerrada_em is null;
    end if;
  end if;

  return v_id;
end;
$$;

revoke all on function public.abrir_conversa_item(integer) from public, anon, authenticated;
grant execute on function public.abrir_conversa_item(integer) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Quando a conversa fecha
-- -----------------------------------------------------------------------------
-- Aluguel do item entre as duas pessoas concluído (depois da devolução).
create or replace function public.fn_conversa_fecha_aluguel_concluido()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.status = 'concluido' and old.status is distinct from 'concluido'
     and coalesce(new.eh_moderacao, false) = false and new.iditem is not null then
    update public.conversa_item
    set encerrada_em = now()
    where iditem = new.iditem
      and idinteressado = new.idlocatario
      and encerrada_em is null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_conversa_fecha_aluguel_concluido on public.solicitacao_aluguel;
create trigger trg_conversa_fecha_aluguel_concluido
  after update of status on public.solicitacao_aluguel
  for each row execute function public.fn_conversa_fecha_aluguel_concluido();

-- Anúncio excluído (exclusão lógica da #180).
create or replace function public.fn_conversa_fecha_anuncio_removido()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if old.excluido_em is null and new.excluido_em is not null then
    update public.conversa_item
    set encerrada_em = now()
    where iditem = new.iditem and encerrada_em is null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_conversa_fecha_anuncio_removido on public.item;
create trigger trg_conversa_fecha_anuncio_removido
  after update of excluido_em on public.item
  for each row execute function public.fn_conversa_fecha_anuncio_removido();

-- -----------------------------------------------------------------------------
-- 5. Notificação ao anunciante na primeira mensagem do interessado
-- -----------------------------------------------------------------------------
create or replace function public.fn_notificar_conversa_nova()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_conversa record;
  v_item_nome text;
  v_nome text;
begin
  select idconversa, iditem, idinteressado, idlocador into v_conversa
  from public.conversa_item where idconversa = new.idconversa;

  if v_conversa.idinteressado is distinct from new.idremetente then
    return new;
  end if;
  if exists (select 1 from public.mensagem_conversa m
             where m.idconversa = new.idconversa
               and m.idremetente = new.idremetente
               and m.idmensagem <> new.idmensagem) then
    return new;
  end if;

  select nome into v_item_nome from public.item where iditem = v_conversa.iditem;
  select "fullName" into v_nome from public.users where id = new.idremetente;

  insert into public.notificacoes_app (idusuario, tipo, titulo, mensagem)
  values (
    v_conversa.idlocador,
    'conversa_nova',
    coalesce(v_nome, 'Alguém') || ' perguntou sobre "' || coalesce(v_item_nome, 'seu anúncio') || '"',
    'Responda pelo Chat, em Pedidos Recebidos.'
  );
  return new;
end;
$$;

drop trigger if exists trg_notificar_conversa_nova on public.mensagem_conversa;
create trigger trg_notificar_conversa_nova
  after insert on public.mensagem_conversa
  for each row execute function public.fn_notificar_conversa_nova();

-- -----------------------------------------------------------------------------
-- 6. Realtime: mensagens e conversas chegam sem recarregar (a RLS vale aqui)
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['mensagem_conversa', 'conversa_item'] loop
      if not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime'
                       and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

commit;
