-- =============================================================================
-- Desfaz 20261218_guarda_exclusao.sql.
--   * admin_delete_item e admin_delete_user voltam a devolver boolean, com os
--     corpos de 20261126_admin_blindagem.sql (exclusão física sempre);
--   * delete_user_account(text) volta ao corpo que estava em produção antes
--     (pg_get_functiondef de 08/12/2026);
--   * privado.fn_users_cpf_aceite volta à versão de 20261213_varredura_seguranca.sql;
--   * remove trg_users_anonimizado_protege, privado.fn_users_anonimizado_protege,
--     privado.anonimizar_usuario, privado.usuario_tem_aluguel_ativo,
--     public.usuario_tem_contrato e a coluna users.anonimizado_em.
-- A execução de delete_user_account() sem parâmetro (tirada de service_role
-- pela migration) não volta: ninguém no app nem nas Edge Functions a chama.
--
-- Se já houver conta anonimizada, este rollback para com erro: sem a coluna, a
-- próxima gravação nessas contas tenta conferir o CPF vazio ("CPF inválido"),
-- e as exclusões voltam a tentar apagar pedidos com contrato (a chave on
-- delete restrict do contrato recusa, e a exclusão falha). Guarde a lista
-- (select id, anonimizado_em, cpf_hash from public.users where anonimizado_em is not null)
-- antes de decidir. Pode rodar mais de uma vez.
-- =============================================================================
begin;

do $$
declare
  v_total bigint;
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'users' and column_name = 'anonimizado_em'
  ) then
    execute 'select count(*) from public.users where anonimizado_em is not null' into v_total;
    if v_total > 0 then
      raise exception 'Existem % contas anonimizadas. Guarde a lista (id, anonimizado_em, cpf_hash) antes de rodar este rollback.', v_total;
    end if;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- admin_delete_item (20261126_admin_blindagem.sql)
-- -----------------------------------------------------------------------------
drop function if exists public.admin_delete_item(integer);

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

-- -----------------------------------------------------------------------------
-- admin_delete_user (20261126_admin_blindagem.sql)
-- -----------------------------------------------------------------------------
drop function if exists public.admin_delete_user(bigint);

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

revoke all on function public.admin_delete_item(integer) from public, anon, authenticated;
revoke all on function public.admin_delete_user(bigint)  from public, anon, authenticated;
grant execute on function public.admin_delete_item(integer) to authenticated;
grant execute on function public.admin_delete_user(bigint)  to authenticated;

-- -----------------------------------------------------------------------------
-- delete_user_account(text): corpo que estava em produção (pg_get_functiondef
-- de 08/12/2026), grants e search_path de 20261112_rls_seguranca.sql
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_user_account(input_password text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_user_id bigint;
  v_auth_id uuid;
  v_hash text;
BEGIN
  v_auth_id := auth.uid();

  SELECT encrypted_password INTO v_hash FROM auth.users WHERE id = v_auth_id;

  -- Só verifica senha se o usuário tiver senha (email/password). OAuth não tem.
  IF v_hash IS NOT NULL AND v_hash != '' THEN
    IF crypt(input_password, v_hash) != v_hash THEN
      RAISE EXCEPTION 'Senha incorreta';
    END IF;
  END IF;

  SELECT id INTO v_user_id FROM public.users WHERE auth_id = v_auth_id;
  IF v_user_id IS NOT NULL THEN
    DELETE FROM public.mensagem_chat WHERE idremetente = v_user_id OR iddestinatario = v_user_id;
    DELETE FROM public.notificacao WHERE idusuario = v_user_id;
    DELETE FROM public.avaliacao WHERE idavaliador = v_user_id OR idavaliado = v_user_id;
    DELETE FROM public.ticket_suporte WHERE idusuario = v_user_id;
    DELETE FROM public.pagamento WHERE idlocatario = v_user_id;
    DELETE FROM public.transacao_aluguel WHERE idlocador = v_user_id OR idlocatario = v_user_id;
    DELETE FROM public.solicitacao_aluguel WHERE idlocador = v_user_id OR idlocatario = v_user_id;
    DELETE FROM public.fotoitem WHERE iditem IN (SELECT iditem FROM public.item WHERE idlocador = v_auth_id);
    DELETE FROM public.item WHERE idlocador = v_auth_id;
    DELETE FROM public.users WHERE id = v_user_id;
  END IF;

  DELETE FROM auth.users WHERE id = v_auth_id;
END;
$function$;

revoke all on function public.delete_user_account(text) from public, anon, authenticated;
grant execute on function public.delete_user_account(text) to authenticated;

-- -----------------------------------------------------------------------------
-- privado.fn_users_cpf_aceite (20261213_varredura_seguranca.sql)
-- -----------------------------------------------------------------------------
create or replace function privado.fn_users_cpf_aceite()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_digitos text;
begin
  if new.cpf like 'enc:v1:%' then
    v_digitos := privado.decifrar_cpf(new.cpf);  -- falha se não foi cifrado aqui
  else
    v_digitos := regexp_replace(new.cpf, '\D', '', 'g');
    if not privado.cpf_valido(v_digitos) then
      raise exception 'CPF inválido' using errcode = '22023';
    end if;
    new.cpf := 'enc:v1:' || replace(
      encode(
        extensions.pgp_sym_encrypt(v_digitos, privado.chave_cpf(), 'cipher-algo=aes256'),
        'base64'),
      E'\n', '');
  end if;
  new.cpf_hash := privado.hash_cpf(v_digitos);

  if tg_op = 'UPDATE' and old.aceite_privacidade_em is not null then
    new.aceite_privacidade_em := old.aceite_privacidade_em;
  elsif new.aceite_privacidade_em is not null then
    new.aceite_privacidade_em := now();
  end if;

  return new;
end;
$$;
revoke all on function privado.fn_users_cpf_aceite() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- O que a migration criou
-- -----------------------------------------------------------------------------
drop trigger if exists trg_users_anonimizado_protege on public.users;
drop function if exists privado.fn_users_anonimizado_protege();
drop function if exists privado.anonimizar_usuario(bigint);
drop function if exists privado.usuario_tem_aluguel_ativo(bigint);
drop function if exists public.usuario_tem_contrato(bigint);
alter table public.users drop column if exists anonimizado_em;

notify pgrst, 'reload schema';

commit;
