-- =============================================================================
-- Blindagem Administrativa (Zero Trust + Auditoria Imutável no Servidor)
-- =============================================================================
-- * Garante colunas users.is_banned e item.desconto_percentual no schema.
-- * Impede que usuários comuns alterem o próprio is_banned via RLS.
-- * Cria tabela imutável public.admin_audit_logs (leitura só admin; escrita só
--   por RPCs SECURITY DEFINER ou service_role).
-- * Bloqueia chamada direta do cliente à RPC admin_definir_admin(text, boolean):
--   promoção/revogação de administradores exige a Edge Function
--   admin-promover-usuario com validação server-side de ADMIN_PROMOTION_SECRET.
-- * Adiciona RPCs SECURITY DEFINER para listar admins, banir/desbanir
--   (bloqueando banimento/exclusão de admins), atualizar preços/desconto,
--   resolver alertas MP e endurecer admin_delete_item / admin_delete_user /
--   admin_delete_avaliacao com registro automático em admin_audit_logs.
--
-- Idempotente: pode ser executada mais de uma vez com segurança.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Colunas necessárias e proteção de colunas em public.users
-- -----------------------------------------------------------------------------
alter table public.users
  add column if not exists is_banned boolean not null default false;

alter table public.item
  add column if not exists desconto_percentual numeric;

create or replace function public.fn_users_protege_colunas()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if new.id is distinct from old.id
       or new.auth_id is distinct from old.auth_id
       or new.email is distinct from old.email
       or new.created_at is distinct from old.created_at
       or new.is_banned is distinct from old.is_banned then
      raise exception 'Não é permitido alterar id, auth_id, email, created_at ou is_banned do perfil'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_users_protege_colunas on public.users;
create trigger trg_users_protege_colunas
  before update on public.users
  for each row execute function public.fn_users_protege_colunas();

-- -----------------------------------------------------------------------------
-- 2. Tabela imutável de auditoria administrativa
-- -----------------------------------------------------------------------------
create table if not exists public.admin_audit_logs (
  id          bigserial primary key,
  criado_em   timestamptz not null default now(),
  admin_email text not null,
  acao        text not null,
  alvo        text not null,
  detalhes    text
);

create index if not exists idx_admin_audit_logs_criado_em
  on public.admin_audit_logs (criado_em desc);

alter table public.admin_audit_logs enable row level security;

revoke all on public.admin_audit_logs from anon, authenticated;
grant select on public.admin_audit_logs to authenticated;

drop policy if exists admin_audit_logs_select_admin on public.admin_audit_logs;
create policy admin_audit_logs_select_admin on public.admin_audit_logs
  for select to authenticated
  using ((select public.is_admin()));

create or replace function public.registrar_audit_log_admin(
  p_acao        text,
  p_alvo        text,
  p_detalhes    text default null,
  p_admin_email text default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_admin_email text;
begin
  v_admin_email := coalesce(
    nullif(lower(trim(p_admin_email)), ''),
    nullif(lower(trim(auth.jwt() ->> 'email')), ''),
    'sistema'
  );

  insert into public.admin_audit_logs (admin_email, acao, alvo, detalhes)
  values (v_admin_email, p_acao, p_alvo, p_detalhes);
end;
$$;

revoke all on function public.registrar_audit_log_admin(text, text, text, text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Trava Zero Trust: admin_definir_admin não pode mais ser chamada direto
--    pelo cliente (somente service_role via Edge Function admin-promover-usuario)
-- -----------------------------------------------------------------------------
revoke all on function public.admin_definir_admin(text, boolean) from public, anon, authenticated;
grant execute on function public.admin_definir_admin(text, boolean) to service_role;

-- -----------------------------------------------------------------------------
-- 4. RPCs administrativas protegidas por public.is_admin()
-- -----------------------------------------------------------------------------
create or replace function public.admin_listar_admins()
returns table (
  email     text,
  criado_em timestamptz
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  return query
  select a.email, a.criado_em
  from public.admins a
  order by a.criado_em asc;
end;
$$;

revoke all on function public.admin_listar_admins() from public, anon, authenticated;
grant execute on function public.admin_listar_admins() to authenticated;

create or replace function public.admin_definir_banimento(
  p_iduser bigint,
  p_banido boolean
)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_email       text;
  v_auth_id     uuid;
  v_full_name   text;
  v_eh_admin    boolean;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  select email, auth_id, "fullName"
    into v_email, v_auth_id, v_full_name
  from public.users
  where id = p_iduser;

  if not found then
    raise exception 'Usuário #% não encontrado', p_iduser using errcode = 'P0002';
  end if;

  if p_iduser = public.meu_usuario_id() then
    raise exception 'Você não pode alterar o banimento da própria conta' using errcode = '42501';
  end if;

  v_eh_admin := exists (
    select 1 from public.admins a where a.email = lower(coalesce(v_email, ''))
  ) or exists (
    select 1 from auth.users au
    where au.id = v_auth_id
      and (au.raw_app_meta_data ->> 'role') = 'admin'
  );

  if v_eh_admin then
    raise exception 'Ação não permitida: Não é possível banir um usuário administrador.' using errcode = '42501';
  end if;

  update public.users
  set is_banned = coalesce(p_banido, false)
  where id = p_iduser;

  perform public.registrar_audit_log_admin(
    case when coalesce(p_banido, false) then 'ban_user' else 'unban_user' end,
    coalesce(v_full_name, 'Usuário') || ' (' || coalesce(v_email, '-') || ')',
    case when coalesce(p_banido, false)
      then 'Bloqueio e banimento do usuário ID ' || p_iduser
      else 'Revogação de banimento do usuário ID ' || p_iduser
    end
  );

  return true;
end;
$$;

revoke all on function public.admin_definir_banimento(bigint, boolean) from public, anon, authenticated;
grant execute on function public.admin_definir_banimento(bigint, boolean) to authenticated;

create or replace function public.admin_atualizar_precos_item(
  p_iditem              integer,
  p_diario              numeric,
  p_semana              numeric,
  p_mensal              numeric,
  p_desconto_percentual numeric default null
)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_nome text;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  if p_diario is null or p_diario <= 0 then
    raise exception 'Valor diário deve ser maior que zero' using errcode = '22023';
  end if;

  if coalesce(p_semana, 0) < 0 or coalesce(p_mensal, 0) < 0 then
    raise exception 'Valores semanal e mensal não podem ser negativos' using errcode = '22023';
  end if;

  if p_desconto_percentual is not null and (p_desconto_percentual < 0 or p_desconto_percentual > 99) then
    raise exception 'Desconto promocional deve estar entre 0%% e 99%%' using errcode = '22023';
  end if;

  update public.item
  set
    valor_aluguel_diario = round(p_diario, 2),
    valor_aluguel_semana = round(coalesce(p_semana, 0), 2),
    valor_aluguel_mensal = round(coalesce(p_mensal, 0), 2),
    desconto_percentual  = case
      when p_desconto_percentual is null or p_desconto_percentual <= 0 then null
      else round(p_desconto_percentual, 0)
    end
  where iditem = p_iditem
  returning nome into v_nome;

  if not found then
    raise exception 'Anúncio #% não encontrado', p_iditem using errcode = 'P0002';
  end if;

  perform public.registrar_audit_log_admin(
    'update_price',
    coalesce(v_nome, 'Item') || ' (ID: ' || p_iditem || ')',
    'Diária: R$ ' || round(p_diario, 2) || ', Semanal: R$ ' || round(coalesce(p_semana, 0), 2) ||
      ', Mensal: R$ ' || round(coalesce(p_mensal, 0), 2) ||
      ', Desconto: ' || coalesce(round(p_desconto_percentual, 0), 0) || '%'
  );

  return true;
end;
$$;

revoke all on function public.admin_atualizar_precos_item(integer, numeric, numeric, numeric, numeric)
  from public, anon, authenticated;
grant execute on function public.admin_atualizar_precos_item(integer, numeric, numeric, numeric, numeric)
  to authenticated;

create or replace function public.admin_resolver_alerta_mp(p_id bigint)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_tipo text;
  v_sol  integer;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  if to_regclass('public.mp_alertas') is null then
    return false;
  end if;

  update public.mp_alertas
  set resolvido = true
  where id = p_id
  returning tipo, idsolicitacao into v_tipo, v_sol;

  if not found then
    raise exception 'Alerta #% não encontrado', p_id using errcode = 'P0002';
  end if;

  perform public.registrar_audit_log_admin(
    'resolve_mp_alert',
    'Alerta MP #' || p_id,
    'Tipo: ' || coalesce(v_tipo, '-') ||
      case when v_sol is not null then ' · Solicitação #' || v_sol else '' end
  );

  return true;
end;
$$;

revoke all on function public.admin_resolver_alerta_mp(bigint) from public, anon, authenticated;
grant execute on function public.admin_resolver_alerta_mp(bigint) to authenticated;

create or replace function public.admin_delete_item(p_iditem integer)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_sol_ids   int[];
  v_trans_ids int[];
  v_item_nome text;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  select nome into v_item_nome from public.item where iditem = p_iditem;
  if not found then
    raise exception 'Anúncio #% não encontrado', p_iditem using errcode = 'P0002';
  end if;

  select array_agg(idsolicitacao) into v_sol_ids
  from public.solicitacao_aluguel where iditem = p_iditem;

  select array_agg(idtransacao) into v_trans_ids
  from public.transacao_aluguel where iditem = p_iditem;

  if v_sol_ids is not null then
    if to_regclass('public.notificacoes_app') is not null then
      execute 'delete from public.notificacoes_app where idsolicitacao = any($1)' using v_sol_ids;
    end if;
    if to_regclass('public.mp_alertas') is not null then
      execute 'delete from public.mp_alertas where idsolicitacao = any($1)' using v_sol_ids;
    end if;
    delete from public.avaliacao     where idsolicitacao = any(v_sol_ids);
    delete from public.pagamento     where idsolicitacao = any(v_sol_ids);
    delete from public.mensagem_chat where idsolicitacao = any(v_sol_ids);
    delete from public.mensagem      where idsolicitacao = any(v_sol_ids);
  end if;

  if v_trans_ids is not null then
    delete from public.pagamento where idtransacao = any(v_trans_ids);
  end if;

  delete from public.transacao_aluguel   where iditem = p_iditem;
  delete from public.solicitacao_aluguel where iditem = p_iditem;
  delete from public.fotoitem            where iditem = p_iditem;
  delete from public.item                where iditem = p_iditem;

  perform public.registrar_audit_log_admin(
    'delete_item',
    coalesce(v_item_nome, 'Item') || ' (ID: ' || p_iditem || ')',
    'Exclusão definitiva de anúncio com cascateamento no servidor'
  );

  return true;
end;
$$;

create or replace function public.admin_delete_user(p_iduser bigint)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_auth_id   uuid;
  v_email     text;
  v_full_name text;
  v_eh_admin  boolean;
  v_item_id   int;
  v_sol_ids   int[];
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  select auth_id, email, "fullName"
    into v_auth_id, v_email, v_full_name
  from public.users
  where id = p_iduser;

  if not found then
    raise exception 'Usuário #% não encontrado', p_iduser using errcode = 'P0002';
  end if;

  if p_iduser = public.meu_usuario_id() then
    raise exception 'Você não pode excluir a própria conta pelo painel administrativo' using errcode = '42501';
  end if;

  v_eh_admin := exists (
    select 1 from public.admins a where a.email = lower(coalesce(v_email, ''))
  ) or exists (
    select 1 from auth.users au
    where au.id = v_auth_id
      and (au.raw_app_meta_data ->> 'role') = 'admin'
  );

  if v_eh_admin then
    raise exception 'Ação não permitida: Não é possível excluir a conta de um administrador.' using errcode = '42501';
  end if;

  if v_auth_id is not null then
    for v_item_id in (select iditem from public.item where idlocador = v_auth_id) loop
      perform public.admin_delete_item(v_item_id);
    end loop;
  end if;

  select array_agg(idsolicitacao) into v_sol_ids
  from public.solicitacao_aluguel
  where idlocador = p_iduser or idlocatario = p_iduser;

  delete from public.avaliacao      where idavaliador = p_iduser or idavaliado = p_iduser;
  delete from public.ticket_suporte where idusuario = p_iduser;
  delete from public.notificacao    where idusuario = p_iduser;
  if to_regclass('public.notificacoes_app') is not null then
    execute 'delete from public.notificacoes_app where idusuario = $1' using p_iduser;
  end if;

  if v_sol_ids is not null then
    if to_regclass('public.mp_alertas') is not null then
      execute 'delete from public.mp_alertas where idsolicitacao = any($1)' using v_sol_ids;
    end if;
    delete from public.pagamento where idsolicitacao = any(v_sol_ids);
    delete from public.mensagem  where idsolicitacao = any(v_sol_ids);
  end if;

  delete from public.pagamento         where idlocatario = p_iduser;
  delete from public.transacao_aluguel where idlocador = p_iduser or idlocatario = p_iduser;
  delete from public.mensagem_chat     where idremetente = p_iduser or iddestinatario = p_iduser;
  delete from public.solicitacao_aluguel where idlocador = p_iduser or idlocatario = p_iduser;
  delete from public.users             where id = p_iduser;

  perform public.registrar_audit_log_admin(
    'delete_user',
    coalesce(v_full_name, 'Usuário') || ' (' || coalesce(v_email, '-') || ')',
    'Exclusão definitiva de conta e vínculos no servidor (ID ' || p_iduser || ')'
  );

  return true;
end;
$$;

create or replace function public.admin_delete_avaliacao(p_idavaliacao integer)
returns boolean
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  delete from public.avaliacao where idavaliacao = p_idavaliacao;
  if not found then
    raise exception 'Avaliação #% não encontrada', p_idavaliacao using errcode = 'P0002';
  end if;

  perform public.registrar_audit_log_admin(
    'delete_review',
    'Avaliação #' || p_idavaliacao,
    'Exclusão de avaliação pela moderação administrativa'
  );

  return true;
end;
$$;

revoke all on function public.admin_delete_item(integer)     from public, anon, authenticated;
revoke all on function public.admin_delete_user(bigint)       from public, anon, authenticated;
revoke all on function public.admin_delete_avaliacao(integer) from public, anon, authenticated;
grant execute on function public.admin_delete_item(integer)     to authenticated;
grant execute on function public.admin_delete_user(bigint)       to authenticated;
grant execute on function public.admin_delete_avaliacao(integer) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Blindagem Zero Trust opcional no Canal Direto de Moderação (mensagem_moderacao)
--    Aplicada condicionalmente caso 20261126_mensagem_moderacao.sql já esteja criada
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.mensagem_moderacao') is not null then
    revoke update on public.mensagem_moderacao from anon, authenticated;

    create index if not exists idx_mensagem_moderacao_ordem
      on public.mensagem_moderacao (idusuario, criado_em asc, idmensagem asc);

    create or replace function public.fn_mensagem_moderacao_blindagem_insert()
    returns trigger
    language plpgsql security definer
    set search_path = public
    as $fn$
    declare
      v_eu       bigint;
      v_conteudo text;
    begin
      if current_user in ('anon', 'authenticated') then
        new.criado_em := now();
        v_eu := public.meu_usuario_id();
        if v_eu is null or new.idremetente is distinct from v_eu then
          raise exception 'Remetente inválido para a sessão autenticada' using errcode = '42501';
        end if;
      else
        new.criado_em := coalesce(new.criado_em, now());
      end if;

      v_conteudo := btrim(coalesce(new.conteudo, ''));
      if v_conteudo = '' then
        raise exception 'A mensagem de moderação não pode estar vazia' using errcode = '22023';
      end if;

      if char_length(v_conteudo) > 2000 then
        raise exception 'A mensagem de moderação excede o limite de 2000 caracteres' using errcode = '22023';
      end if;

      if to_regprocedure('public.censurar_texto(text)') is not null then
        new.conteudo := public.censurar_texto(v_conteudo);
      else
        new.conteudo := v_conteudo;
      end if;

      return new;
    end;
    $fn$;

    drop trigger if exists trg_mensagem_moderacao_blindagem_insert on public.mensagem_moderacao;
    create trigger trg_mensagem_moderacao_blindagem_insert
      before insert on public.mensagem_moderacao
      for each row execute function public.fn_mensagem_moderacao_blindagem_insert();

    create or replace function public.fn_mensagem_moderacao_bloqueia_update()
    returns trigger
    language plpgsql
    set search_path = public
    as $fn2$
    begin
      if current_user in ('anon', 'authenticated') then
        raise exception 'Mensagens de moderação não podem ser alteradas' using errcode = '42501';
      end if;
      return new;
    end;
    $fn2$;

    drop trigger if exists trg_mensagem_moderacao_bloqueia_update on public.mensagem_moderacao;
    create trigger trg_mensagem_moderacao_bloqueia_update
      before update on public.mensagem_moderacao
      for each row execute function public.fn_mensagem_moderacao_bloqueia_update();
  end if;
end $$;

commit;
