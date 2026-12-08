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
--   * privado.usuario_tem_aluguel_ativo(id)  interna: aluguel em pendente,
--                      aguardando_pagamento, aprovado, aguardando_entrega,
--                      em_andamento ou aguardando_devolucao, como parte ou dona
--                      do anúncio. Conta assim não é excluída nem anonimizada
--                      (o anexo do contrato nasce no pagamento e precisa do nome
--                      e do CPF).
--   * privado.anonimizar_usuario(id)  interna, sem acesso do app:
--       - gera o anexo que faltar nos aluguéis pagos da pessoa (antes de
--         limpar o nome e o CPF);
--       - users: nome "Usuário removido", e-mail e telefone trocados por
--         marcadores únicos sem dado real, gênero e CPF '', nascimento
--         1900-01-01, foto e endereço nulos (users tem NOT NULL em fullName,
--         email, cpf, birthDate, phone e gender), is_banned = true; cpf_hash
--         fica (impede recadastro com o mesmo CPF; a limpeza fica para a
--         Entrega 3);
--       - auth.users: login bloqueado, o mesmo marcador de e-mail, telefone,
--         metadados, senha e tokens limpos; apaga sessões, tokens,
--         identidades, fatores de MFA e flow_state (audit_log_entries fica: é
--         o log de segurança do Auth);
--       - anúncios fora do ar (exclusão lógica);
--       - apaga notificações, favoritos e preferências de conversa e de
--         notificação.
--     Pedidos, contratos (com o anexo completo cifrado), transações,
--     pagamentos e mensagens do chat ficam guardados por 5 anos depois do fim
--     do aluguel (cláusula 10 do contrato v1).
--   * admin_delete_user(id)     devolve text:
--       'anonimizado'  com contrato: privado.anonimizar_usuario e auditoria
--                      'anonymize_user' (só o id da conta no log).
--       'excluido'     sem contrato: a exclusão física de antes
--                      (20261126_admin_blindagem.sql), sem mudança.
--     Recusa conta com aluguel em andamento.
--   * admin_delete_item(id)     devolve text:
--       'excluido_logico'  anúncio com aluguel com contrato: só preenche
--                          item.excluido_em (20261204_item_exclusao_logica.sql).
--       'excluido'         sem contrato: a exclusão física de antes.
--   * delete_user_account(senha)  exclusão da própria conta (Perfil): mesma
--                      assinatura, retorno (void) e checagem de senha da versão
--                      em produção. Recusa conta com aluguel em andamento. Com
--                      contrato, privado.anonimizar_usuario e auditoria; sem
--                      contrato, o corpo de antes, igual.
--   * delete_user_account() sem parâmetro (corpo desconhecido, não usada pelo
--     app): perde a execução também para service_role. Não é apagada.
--   * privado.fn_users_cpf_aceite  (versão de 20261213_varredura_seguranca.sql)
--       ganha um desvio: em conta anonimizada com CPF vazio, cpf_hash fica
--       como estava (sem o desvio, CPF vazio dá "CPF inválido" e CPF nulo
--       apagaria o cpf_hash).
--
-- Quem chama: admin_delete_user, admin_delete_item e delete_user_account são
-- security definer, então lá dentro current_user é o dono da função. Por isso
-- o desvio do CPF confere o JWT (servidor, administrador ou o dono da conta), e
-- a trava do app fica no gatilho security invoker trg_users_anonimizado_protege.
--
-- Depende de 20261217_contrato_aluguel.sql (contrato_aluguel,
-- privado.chamada_do_servidor, privado.gerar_anexo_contrato e
-- privado.status_pago): para com erro se ela não foi aplicada.
-- Pode rodar mais de uma vez.
-- Desfazer: supabase/rollback/20261218_guarda_exclusao_rollback.sql
-- =============================================================================
begin;

do $$
begin
  if to_regclass('public.contrato_aluguel') is null
     or to_regprocedure('privado.chamada_do_servidor()') is null
     or to_regprocedure('privado.gerar_anexo_contrato(integer)') is null
     or to_regprocedure('privado.status_pago(text)') is null then
    raise exception 'Aplique antes 20261217_contrato_aluguel.sql';
  end if;
end $$;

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
-- passam pela primeira parte. Conta anonimizada também não é desbloqueada por
-- nenhuma chamada com JWT (o desbanir do Admin, admin_definir_banimento, é
-- security definer: lá dentro current_user é o dono); só pelo SQL Editor.
create or replace function privado.fn_users_anonimizado_protege()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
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
  end if;

  if tg_op = 'UPDATE' and old.anonimizado_em is not null
     and coalesce(old.is_banned, false) and not coalesce(new.is_banned, false)
     and nullif(current_setting('request.jwt.claims', true), '') is not null then
    raise exception 'Esta conta foi removida e não pode ser desbloqueada.' using errcode = '42501';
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
  -- Conta anonimizada, CPF vazio (users.cpf é NOT NULL): cpf_hash fica como
  -- estava, na anonimização e em qualquer gravação seguinte (sem o desvio, ''
  -- daria "CPF inválido" e nulo apagaria o hash).
  -- Quem marca a anonimização precisa ser o servidor, um administrador
  -- (admin_delete_user) ou o dono da conta (delete_user_account). security
  -- definer: current_user é o dono da função, então vale o JWT. O app nunca
  -- chega aqui com anonimizado_em (trg_users_anonimizado_protege recusa antes).
  if tg_op = 'UPDATE' and new.anonimizado_em is not null and coalesce(new.cpf, '') = '' then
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
-- Conta também pedidos recusados ou cancelados: o contrato nasce no pedido, é
-- imutável e prende o pedido (on delete restrict), e o pedido não se apaga
-- pela API; então, para essa pessoa, a anonimização é a única saída.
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
-- 5. Aluguel em andamento (interna)
-- -----------------------------------------------------------------------------
-- Mesma lista de status de fn_item_exclusao_logica (20261204), sem o canal de
-- moderação. Como parte do aluguel ou dona do anúncio.
create or replace function privado.usuario_tem_aluguel_ativo(p_iduser bigint)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.solicitacao_aluguel s
    left join public.item i on i.iditem = s.iditem
    left join public.users u on u.id = p_iduser
    where not coalesce(s.eh_moderacao, false)
      and s.status in ('pendente', 'aguardando_pagamento', 'aprovado',
                       'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
      and (s.idlocador = p_iduser
           or s.idlocatario = p_iduser
           or (u.auth_id is not null and i.idlocador = u.auth_id))
  );
$$;
revoke all on function privado.usuario_tem_aluguel_ativo(bigint) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Anonimização (interna, reaproveitável)
-- -----------------------------------------------------------------------------
-- Limpa os dados pessoais do perfil e da conta de login, bloqueia o login e
-- retira os anúncios do ar. Só apaga o que não é registro do aluguel:
-- notificações, favoritos, preferências de conversa e de notificação, e, no
-- Auth, sessões, tokens, identidades, fatores de MFA e flow_state.
-- auth.audit_log_entries fica: é o log de segurança do Auth.
-- Pedidos, contratos (com o anexo completo cifrado), transações, pagamentos,
-- mensagens do chat, conversas antes do aluguel, avaliações e chamados de
-- suporte ficam, ligados ao perfil anônimo.
-- Não confere permissão, aluguel em andamento nem registra auditoria: quem
-- chama faz isso (admin_delete_user e delete_user_account).
-- A conta de login (auth.users) não é apagada: o perfil aponta para ela pelo
-- auth_id e os anúncios pelo idlocador.
-- security invoker e sem grant ao app: só roda dentro de funções security
-- definer do dono do banco (ou no SQL Editor). Pode ser chamada de novo na
-- mesma conta (anonimizado_em guarda a primeira data).
create or replace function privado.anonimizar_usuario(p_iduser bigint)
returns void
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_auth_id  uuid;
  v_marcador text;
  v_sol      integer;
  v_sets     text;
  v_tabela   text;
begin
  select u.auth_id into v_auth_id
  from public.users u
  where u.id = p_iduser;

  if not found then
    raise exception 'Usuário #% não encontrado', p_iduser using errcode = 'P0002';
  end if;

  -- 1. Anexo que faltar nos aluguéis pagos da pessoa, enquanto o nome e o CPF
  --    ainda estão no perfil. Se falhar, a anonimização para (sem o anexo, a
  --    identificação do aluguel se perderia).
  for v_sol in
    select c.idsolicitacao
    from public.contrato_aluguel c
    join public.solicitacao_aluguel s on s.idsolicitacao = c.idsolicitacao
    left join public.item i on i.iditem = s.iditem
    where c.anexo_identificacao is null
      and not coalesce(s.eh_moderacao, false)
      and privado.status_pago(s.status)
      and (s.idlocador = p_iduser
           or s.idlocatario = p_iduser
           or (v_auth_id is not null and i.idlocador = v_auth_id))
    order by c.idsolicitacao
  loop
    perform privado.gerar_anexo_contrato(v_sol);
  end loop;

  -- 2. Perfil, antes de auth.users: o gatilho on_auth_user_email_updated copia
  --    o e-mail novo do Auth para users.email, e assim só regrava o mesmo
  --    marcador numa linha já anonimizada. users tem NOT NULL em fullName,
  --    email, cpf, birthDate, phone e gender: valores neutros, sem dado real.
  --    E-mail e telefone são únicos (users_email_key, users_phone_unique).
  v_marcador := 'removido.' || coalesce(replace(v_auth_id::text, '-', ''), 'id' || p_iduser::text)
                || '@anonimizado.invalid';

  update public.users
     set "fullName"     = 'Usuário removido',
         email          = v_marcador,
         phone          = 'removido-' || p_iduser::text,
         gender         = '',
         "birthDate"    = date '1900-01-01',
         avatar_url     = null,
         cep            = null,
         rua            = null,
         numero         = null,
         complemento    = null,
         bairro         = null,
         cidade         = null,
         estado         = null,
         cpf            = '',
         is_banned      = true,
         anonimizado_em = coalesce(anonimizado_em, now())
   where id = p_iduser;

  if v_auth_id is not null then
    -- 3. Conta de login: bloqueada (data concreta, como o ban_duration do
    --    Supabase; o Auth não lê 'infinity'), o mesmo marcador de e-mail,
    --    telefone e metadados limpos, senha e tokens ''. O Auth não lê nulo
    --    nas colunas de token: só as que existirem nesta versão, com ''.
    select string_agg(format('%I = %L', a.attname, ''), ', ' order by a.attname)
      into v_sets
    from pg_catalog.pg_attribute a
    where a.attrelid = 'auth.users'::regclass
      and a.attnum > 0
      and not a.attisdropped
      and a.attname in ('encrypted_password', 'confirmation_token', 'recovery_token',
                        'email_change_token_new', 'email_change_token_current', 'email_change',
                        'phone_change', 'phone_change_token', 'reauthentication_token');

    execute format(
      'update auth.users set banned_until = now() + interval %L, email = %L, phone = null, '
      || 'raw_user_meta_data = %L::jsonb%s where id = $1',
      '100 years', v_marcador, '{}', coalesce(', ' || v_sets, ''))
    using v_auth_id;

    -- Sessões, tokens, identidades (Google guarda nome, e-mail e foto),
    -- fatores de MFA e flow_state. refresh_tokens.user_id é texto; as outras
    -- são uuid: a comparação em texto serve para todas.
    foreach v_tabela in array array['refresh_tokens', 'sessions', 'one_time_tokens',
                                    'identities', 'mfa_factors', 'flow_state'] loop
      if to_regclass('auth.' || v_tabela) is not null then
        execute format('delete from auth.%I where user_id::text = $1', v_tabela)
        using v_auth_id::text;
      end if;
    end loop;

    -- 4. Anúncios fora do ar (exclusão lógica de 20261204).
    update public.item
       set excluido_em = now()
     where idlocador = v_auth_id
       and excluido_em is null;
  end if;

  -- 5. O que não é registro do aluguel: avisos e preferências da pessoa.
  foreach v_tabela in array array['notificacao', 'notificacoes_app', 'favorito',
                                  'conversa_preferencia', 'notificacao_preferencia'] loop
    if to_regclass('public.' || v_tabela) is not null then
      execute format('delete from public.%I where idusuario = $1', v_tabela)
      using p_iduser;
    end if;
  end loop;
end;
$$;
revoke all on function privado.anonimizar_usuario(bigint) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. admin_delete_item: anúncio com contrato só sai do ar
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
-- 8. admin_delete_user: conta com contrato é anonimizada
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

  -- Aluguel em andamento: o anexo do contrato nasce no pagamento e precisa do
  -- nome e do CPF; o aluguel termina (ou é cancelado) antes.
  if privado.usuario_tem_aluguel_ativo(p_iduser) then
    raise exception 'Esta conta tem aluguel em andamento. Conclua ou cancele antes de excluir.'
      using errcode = '22023';
  end if;

  -- Com contrato: anonimiza; nada do aluguel é apagado.
  if public.usuario_tem_contrato(p_iduser) then
    perform privado.anonimizar_usuario(p_iduser);

    -- Só o id: nome e e-mail não vão para o log, que não se apaga.
    perform public.registrar_audit_log_admin(
      'anonymize_user',
      'Usuário #' || p_iduser,
      'Conta anonimizada pelo Admin (tem aluguel com contrato): dados pessoais limpos, login bloqueado, anúncios fora do ar; pedidos, contratos, pagamentos e mensagens guardados por 5 anos depois do fim do aluguel'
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
-- 9. delete_user_account: exclusão da própria conta (Perfil > Deletar Conta)
-- -----------------------------------------------------------------------------
-- Mesma assinatura, retorno e checagem de senha da versão em produção (o corpo
-- não estava versionado; veio de pg_get_functiondef em 08/12/2026). Recusa
-- conta com aluguel em andamento. Sem contrato, o corpo de antes, igual. Com
-- contrato, anonimiza como o Admin e não apaga nada do aluguel; a conta de
-- login fica, bloqueada e sem dados. A auditoria registra só o id, com o autor
-- "próprio usuário" (admin_audit_logs aceita qualquer texto como autor).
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

  if v_user_id is not null and privado.usuario_tem_aluguel_ativo(v_user_id) then
    raise exception 'Você tem um aluguel em andamento. Conclua ou cancele antes de excluir a conta.'
      using errcode = '22023';
  end if;

  -- Com contrato: anonimiza (privado.anonimizar_usuario) e não apaga pedidos,
  -- contratos, transações, pagamentos nem mensagens do chat.
  if v_user_id is not null and public.usuario_tem_contrato(v_user_id) then
    perform privado.anonimizar_usuario(v_user_id);
    perform public.registrar_audit_log_admin(
      'anonymize_user',
      'Usuário #' || v_user_id,
      'Conta anonimizada a pedido da própria pessoa (tem aluguel com contrato): dados pessoais limpos, login bloqueado, anúncios fora do ar; pedidos, contratos, pagamentos e mensagens guardados por 5 anos depois do fim do aluguel',
      'próprio usuário'
    );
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

-- A versão sem parâmetro ainda existe em produção, com corpo desconhecido
-- (provavelmente apaga tudo, por cima da anonimização). 20261112 tirou a
-- execução de public, anon e authenticated; aqui sai também de service_role.
-- Não é apagada porque o corpo não está versionado. O app não a chama.
do $$
begin
  if to_regprocedure('public.delete_user_account()') is not null then
    revoke all on function public.delete_user_account() from public, anon, authenticated, service_role;
  end if;
end $$;

notify pgrst, 'reload schema';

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
