-- =============================================================================
-- Guarda e exclusão (LGPD): conta com contrato é anonimizada, não apagada
--
--   * users.anonimizado_em      quando o AlugApp anonimizou a conta (null =
--                               conta normal). Só o servidor grava; o app não
--                               marca nem altera uma conta anonimizada
--                               (trg_users_anonimizado_protege).
--   * usuario_tem_contrato(id)  a pessoa é parte (locador ou locatário) de
--                               algum aluguel com contrato, ou dona de anúncio
--                               com aluguel com contrato. Responde ao servidor,
--                               a administradores e à própria pessoa.
--   * privado.anonimizar_usuario(id)  interna, sem acesso do app: limpa os
--                      dados pessoais de users (nome vira "Usuário removido";
--                      e-mail, telefone, gênero, foto, endereço e CPF cifrado
--                      ficam nulos), mantém cpf_hash (impede recadastro com o
--                      mesmo CPF; a limpeza fica para a Entrega 3), limpa a
--                      conta de login (auth.users: login bloqueado, e-mail
--                      trocado por um marcador, telefone e metadados limpos;
--                      identidades e sessões apagadas), retira os anúncios do
--                      ar (exclusão lógica) e apaga as notificações. Pedidos,
--                      contratos (com o anexo completo cifrado), transações,
--                      pagamentos e mensagens do chat ficam guardados por 5
--                      anos depois do fim do aluguel (cláusula 10 do contrato v1).
--   * admin_delete_user(id)     devolve text:
--       'anonimizado'  com contrato: privado.anonimizar_usuario e auditoria
--                      'anonymize_user' (só o id da conta no log).
--       'excluido'     sem contrato: a exclusão física de antes
--                      (20261126_admin_blindagem.sql), sem mudança.
--   * admin_delete_item(id)     devolve text:
--       'excluido_logico'  anúncio com aluguel com contrato: só preenche
--                          item.excluido_em (20261204_item_exclusao_logica.sql).
--       'excluido'         sem contrato: a exclusão física de antes.
--   * delete_user_account(senha)  exclusão da própria conta (Perfil): mesma
--                      assinatura, retorno (void) e checagem de senha da versão
--                      em produção. Com contrato, privado.anonimizar_usuario;
--                      sem contrato, o corpo de antes, igual.
--   * privado.fn_users_cpf_aceite  (versão de 20261213_varredura_seguranca.sql)
--       ganha um desvio: em conta anonimizada sem CPF, cpf_hash fica como
--       estava (antes, limpar o CPF apagava o cpf_hash).
--
-- Quem chama: admin_delete_user, admin_delete_item e delete_user_account são
-- security definer, então lá dentro current_user é o dono da função. Por isso
-- o desvio do CPF confere o JWT (servidor, administrador ou o dono da conta), e
-- a trava do app fica no gatilho security invoker trg_users_anonimizado_protege.
--
-- Depende de 20261217_contrato_aluguel.sql (contrato_aluguel e
-- privado.chamada_do_servidor). Pode rodar mais de uma vez.
-- Desfazer: supabase/rollback/20261218_guarda_exclusao_rollback.sql
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. Coluna
-- -----------------------------------------------------------------------------
alter table public.users
  add column if not exists anonimizado_em timestamptz;

comment on column public.users.anonimizado_em is
  'Quando o AlugApp anonimizou a conta (exclusão com aluguel com contrato, pelo Admin ou pela própria pessoa). Null = conta normal. Só o servidor grava; cpf_hash fica.';

-- -----------------------------------------------------------------------------
-- 2. O app não marca nem altera conta anonimizada
-- -----------------------------------------------------------------------------
-- security invoker: current_user é o papel de quem gravou. admin_delete_user e
-- delete_user_account (security definer), o SQL Editor e as Edge Functions
-- passam direto.
create or replace function privado.fn_users_anonimizado_protege()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.anonimizado_em := null;
    return new;
  end if;

  if old.anonimizado_em is not null then
    raise exception 'Esta conta foi removida e não pode ser alterada.' using errcode = '42501';
  end if;

  if new.anonimizado_em is distinct from old.anonimizado_em then
    raise exception 'Não é permitido alterar anonimizado_em do perfil' using errcode = '42501';
  end if;

  return new;
end;
$$;
revoke all on function privado.fn_users_anonimizado_protege() from public, anon, authenticated;

drop trigger if exists trg_users_anonimizado_protege on public.users;
create trigger trg_users_anonimizado_protege
  before insert or update on public.users
  for each row execute function privado.fn_users_anonimizado_protege();

-- -----------------------------------------------------------------------------
-- 3. CPF: mesma função de 20261213, com o desvio da anonimização no início
-- -----------------------------------------------------------------------------
create or replace function privado.fn_users_cpf_aceite()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_digitos text;
begin
  -- Conta anonimizada, CPF limpo: cpf_hash fica como estava, na anonimização e
  -- em qualquer gravação seguinte (sem o desvio, cpf nulo apagaria o hash).
  -- Quem marca a anonimização precisa ser o servidor, um administrador
  -- (admin_delete_user) ou o dono da conta (delete_user_account). security
  -- definer: current_user é o dono da função, então vale o JWT. O app nunca
  -- chega aqui com anonimizado_em (trg_users_anonimizado_protege recusa antes).
  if tg_op = 'UPDATE' and new.anonimizado_em is not null and new.cpf is null then
    if old.anonimizado_em is null
       and not (privado.chamada_do_servidor() or public.is_admin()
                or coalesce(old.auth_id = auth.uid(), false)) then
      raise exception 'Somente o AlugApp anonimiza contas.' using errcode = '42501';
    end if;
    new.cpf_hash := old.cpf_hash;
    return new;
  end if;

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
-- 4. A pessoa tem aluguel com contrato?
-- -----------------------------------------------------------------------------
-- Parte do aluguel (locador ou locatário) ou dona do anúncio alugado.
-- Responde ao servidor, a administradores e à própria pessoa (a exclusão da
-- própria conta, delete_user_account, precisa saber se anonimiza).
create or replace function public.usuario_tem_contrato(p_iduser bigint)
returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not (privado.chamada_do_servidor() or public.is_admin()
          or coalesce(p_iduser = public.meu_usuario_id(), false)) then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  return exists (
    select 1
    from public.contrato_aluguel c
    join public.solicitacao_aluguel s on s.idsolicitacao = c.idsolicitacao
    where s.idlocador = p_iduser or s.idlocatario = p_iduser
  ) or exists (
    select 1
    from public.contrato_aluguel c
    join public.solicitacao_aluguel s on s.idsolicitacao = c.idsolicitacao
    join public.item i on i.iditem = s.iditem
    join public.users u on u.auth_id = i.idlocador
    where u.id = p_iduser
  );
end;
$$;
revoke all on function public.usuario_tem_contrato(bigint) from public, anon, authenticated;
grant execute on function public.usuario_tem_contrato(bigint) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Anonimização (interna, reaproveitável)
-- -----------------------------------------------------------------------------
-- Limpa os dados pessoais do perfil e da conta de login, bloqueia o login e
-- retira os anúncios do ar. Só apaga o que não é registro do aluguel: as
-- notificações da pessoa, as identidades de login (Google, e-mail) e as
-- sessões. Pedidos, contratos (com o anexo completo cifrado), transações,
-- pagamentos, mensagens do chat, conversas antes do aluguel, avaliações e
-- chamados de suporte ficam, ligados ao perfil anônimo.
-- Não confere permissão nem registra auditoria: quem chama faz isso
-- (admin_delete_user e delete_user_account).
-- A conta de login (auth.users) não é apagada: o perfil aponta para ela pelo
-- auth_id e os anúncios pelo idlocador; apagar poderia levar o perfil junto.
-- security invoker e sem grant ao app: só roda dentro de funções security
-- definer do dono do banco (ou no SQL Editor). Pode ser chamada de novo na
-- mesma conta (anonimizado_em guarda a primeira data).
create or replace function privado.anonimizar_usuario(p_iduser bigint)
returns void
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_auth_id uuid;
begin
  select u.auth_id into v_auth_id
  from public.users u
  where u.id = p_iduser;

  if not found then
    raise exception 'Usuário #% não encontrado', p_iduser using errcode = 'P0002';
  end if;

  if v_auth_id is not null then
    -- Conta de login, antes de limpar users (caso algum gatilho do Auth copie
    -- o e-mail para o perfil): login bloqueado, e-mail trocado por um marcador
    -- sem dado real (único, como o Auth exige), telefone e metadados limpos.
    -- banned_until com data concreta, como o ban_duration do Supabase: o Auth
    -- não lê 'infinity'. email_change e phone_change ficam '' (o Auth não lê
    -- nulo nessas colunas).
    update auth.users
       set banned_until       = now() + interval '100 years',
           email              = 'removido.' || replace(v_auth_id::text, '-', '') || '@anonimizado.invalid',
           phone              = null,
           email_change       = '',
           phone_change       = '',
           raw_user_meta_data = '{}'::jsonb
     where id = v_auth_id;

    -- Identidades (Google guarda nome, e-mail e foto) e sessões (IP e
    -- navegador): sem elas, a conta não entra nem renova o acesso.
    delete from auth.identities where user_id = v_auth_id;
    delete from auth.sessions   where user_id = v_auth_id;

    -- Anúncios fora do ar (exclusão lógica de 20261204).
    update public.item
       set excluido_em = now()
     where idlocador = v_auth_id
       and excluido_em is null;
  end if;

  update public.users
     set "fullName"     = 'Usuário removido',
         email          = null,
         phone          = null,
         gender         = null,
         avatar_url     = null,
         cep            = null,
         rua            = null,
         numero         = null,
         complemento    = null,
         bairro         = null,
         cidade         = null,
         estado         = null,
         cpf            = null,
         anonimizado_em = coalesce(anonimizado_em, now())
   where id = p_iduser;

  -- Notificações: avisos para a própria pessoa, sem valor de registro.
  delete from public.notificacao where idusuario = p_iduser;
  if to_regclass('public.notificacoes_app') is not null then
    execute 'delete from public.notificacoes_app where idusuario = $1' using p_iduser;
  end if;
end;
$$;
revoke all on function privado.anonimizar_usuario(bigint) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 6. admin_delete_item: anúncio com contrato só sai do ar
-- -----------------------------------------------------------------------------
-- O tipo de retorno muda (boolean -> text): drop + create.
drop function if exists public.admin_delete_item(integer);

create or replace function public.admin_delete_item(p_iditem integer)
returns text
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

  -- Com contrato: exclusão lógica. Pedidos, contrato, pagamentos e mensagens
  -- ficam guardados (a chave do contrato também impede apagar o pedido).
  if exists (
    select 1
    from public.solicitacao_aluguel s
    join public.contrato_aluguel c on c.idsolicitacao = s.idsolicitacao
    where s.iditem = p_iditem
  ) then
    update public.item
       set excluido_em = now()
     where iditem = p_iditem
       and excluido_em is null;

    perform public.registrar_audit_log_admin(
      'delete_item',
      coalesce(v_item_nome, 'Item') || ' (ID: ' || p_iditem || ')',
      'Exclusão lógica: anúncio com aluguel com contrato; pedidos, contrato, pagamentos e mensagens guardados'
    );

    return 'excluido_logico';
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

  return 'excluido';
end;
$$;

revoke all on function public.admin_delete_item(integer) from public, anon, authenticated;
grant execute on function public.admin_delete_item(integer) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. admin_delete_user: conta com contrato é anonimizada
-- -----------------------------------------------------------------------------
drop function if exists public.admin_delete_user(bigint);

create or replace function public.admin_delete_user(p_iduser bigint)
returns text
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

  -- Com contrato: anonimiza; nada do aluguel é apagado.
  if public.usuario_tem_contrato(p_iduser) then
    perform privado.anonimizar_usuario(p_iduser);

    -- Só o id: nome e e-mail não vão para o log, que não se apaga.
    perform public.registrar_audit_log_admin(
      'anonymize_user',
      'Usuário #' || p_iduser,
      'Conta anonimizada (tem aluguel com contrato): dados pessoais limpos, login bloqueado, anúncios fora do ar; pedidos, contratos, pagamentos e mensagens guardados por 5 anos'
    );

    return 'anonimizado';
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

  return 'excluido';
end;
$$;

revoke all on function public.admin_delete_user(bigint) from public, anon, authenticated;
grant execute on function public.admin_delete_user(bigint) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. delete_user_account: exclusão da própria conta (Perfil > Deletar Conta)
-- -----------------------------------------------------------------------------
-- Mesma assinatura, retorno e checagem de senha da versão em produção (o corpo
-- não estava versionado; veio de pg_get_functiondef em 08/12/2026). Sem
-- contrato, o corpo de antes, igual. Com contrato, anonimiza como o Admin e não
-- apaga nada do aluguel; a conta de login fica, bloqueada e sem dados.
create or replace function public.delete_user_account(input_password text default ''::text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  v_user_id bigint;
  v_auth_id uuid;
  v_hash text;
begin
  v_auth_id := auth.uid();

  select encrypted_password into v_hash from auth.users where id = v_auth_id;

  -- Só verifica senha se o usuário tiver senha (email/password). OAuth não tem.
  if v_hash is not null and v_hash != '' then
    if crypt(input_password, v_hash) != v_hash then
      raise exception 'Senha incorreta';
    end if;
  end if;

  select id into v_user_id from public.users where auth_id = v_auth_id;

  -- Com contrato: anonimiza (privado.anonimizar_usuario) e não apaga pedidos,
  -- contratos, transações, pagamentos nem mensagens do chat.
  if v_user_id is not null and public.usuario_tem_contrato(v_user_id) then
    perform privado.anonimizar_usuario(v_user_id);
    return;
  end if;

  if v_user_id is not null then
    delete from public.mensagem_chat where idremetente = v_user_id or iddestinatario = v_user_id;
    delete from public.notificacao where idusuario = v_user_id;
    delete from public.avaliacao where idavaliador = v_user_id or idavaliado = v_user_id;
    delete from public.ticket_suporte where idusuario = v_user_id;
    delete from public.pagamento where idlocatario = v_user_id;
    delete from public.transacao_aluguel where idlocador = v_user_id or idlocatario = v_user_id;
    delete from public.solicitacao_aluguel where idlocador = v_user_id or idlocatario = v_user_id;
    delete from public.fotoitem where iditem in (select iditem from public.item where idlocador = v_auth_id);
    delete from public.item where idlocador = v_auth_id;
    delete from public.users where id = v_user_id;
  end if;

  delete from auth.users where id = v_auth_id;
end;
$function$;

revoke all on function public.delete_user_account(text) from public, anon, authenticated;
grant execute on function public.delete_user_account(text) to authenticated;

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; não grava nada):
--   select proname, pg_get_function_result(oid) from pg_proc
--   where proname in ('admin_delete_user', 'admin_delete_item', 'usuario_tem_contrato',
--                     'anonimizar_usuario', 'delete_user_account')
--   order by proname;
--   -- esperado: admin_delete_item text, admin_delete_user text,
--   --           anonimizar_usuario void, delete_user_account void (duas: com e
--   --           sem parâmetro; só a com senha foi trocada), usuario_tem_contrato boolean
-- -----------------------------------------------------------------------------
