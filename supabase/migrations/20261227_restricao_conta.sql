-- =============================================================================
-- Reclamação (Entrega 3), parte 5: restrição da conta por acordo descumprido
-- (RF052)
--
-- Quem está restrito (users.restrito_por_acordo_desde preenchido, gravado por
-- privado.atualizar_restricao) não pede aluguel, não aceita pedido e não
-- anuncia. Continua entrando, usando o Chat, pagando e quitando (pelo app ou
-- por fora): nenhuma RPC de pagamento, quitação ou por fora muda aqui.
--
-- Gatilhos novos (security invoker: valem para o app, anon e authenticated;
-- servidor, RPCs security definer e SQL Editor passam direto):
--   trg_solicitacao_02_restricao   BEFORE INSERT em solicitacao_aluguel, depois
--       das checagens de anúncio removido/expirado e da origem do app. Quem
--       pede restrito -> 'Sua conta está restrita até você quitar um acordo.
--       Veja no Chat.'; anúncio de dono restrito -> 'Este anúncio não está
--       recebendo pedidos no momento.' Canal de moderação passa.
--   trg_solicitacao_aceite_restricao  BEFORE UPDATE OF status: o locador
--       restrito não leva o pedido de pendente a aguardando_pagamento (mesma
--       mensagem de quem pede).
--   trg_item_00_restricao          BEFORE INSERT em item: restrito não anuncia
--       (mesma mensagem).
-- previa_contrato: as mesmas duas checagens, depois de "próprio anúncio".
--
-- App:
--   anuncio_aceita_pedidos(iditem)  anon e authenticated. true quando o anúncio
--       existe, não foi removido e o dono não está restrito. Não diz o motivo.
--   minha_restricao()               authenticated. { restrito, desde,
--       reclamacoes: [id], estornos: [id], alugueis: [idsolicitacao] }: as
--       dívidas que mantêm a restrição e os aluguéis delas (link no app).
-- Admin:
--   admin_remover_restricao(idusuario, motivo)  só o Admin, sempre com motivo
--       (até 500 caracteres), nunca na própria conta. Tira a restrição, grava
--       restricao_removida_em, avisa a pessoa e registra 'remove_restricao' no
--       log de auditoria.
--
-- Remoção pelo Admin: vale contra as dívidas que existiam na hora. Coluna
-- nova users.restricao_removida_em (só o servidor grava, como
-- restrito_por_acordo_desde). privado.dividas_que_restringem(usuário) só
-- conta a dívida descumprida DEPOIS da última remoção (reclamação:
-- encerrada_em; estorno automático: descumprido_em). privado.atualizar_restricao
-- passa a usar essa lista: a dívida antiga não restringe de novo, nem quando
-- a quitação ou uma nova tentativa de estorno chama atualizar_restricao; um
-- descumprimento novo restringe. A dívida continua aberta e quitável no Chat,
-- e continua segurando o cpf_hash de conta anonimizada
-- (privado.tem_acordo_em_aberto não muda).
--
-- Redefinidas a partir da última definição:
--   privado.fn_users_restricao_protege  (20261223_reclamacao_base.sql): também
--       protege restricao_removida_em;
--   privado.atualizar_restricao          (20261225_reclamacao_dinheiro.sql):
--       usa privado.dividas_que_restringem; resto igual;
--   public.previa_contrato               (20261217_contrato_aluguel.sql): as
--       duas checagens novas; resto igual.
--
-- Nenhum dado existente é alterado. Pode rodar mais de uma vez.
-- Depende de 20261225_reclamacao_dinheiro.sql.
-- Desfazer: supabase/rollback/20261227_restricao_conta_rollback.sql
-- Teste: supabase/testes/teste_reclamacao.sql (seção 5)
-- =============================================================================
begin;

do $$
begin
  if to_regprocedure('privado.atualizar_restricao(bigint)') is null
     or to_regclass('public.estorno_automatico') is null then
    raise exception 'Aplique antes 20261225_reclamacao_dinheiro.sql';
  end if;
  if to_regprocedure('public.previa_contrato(integer, date, date)') is null then
    raise exception 'Aplique antes 20261217_contrato_aluguel.sql';
  end if;
  if to_regprocedure('public.registrar_audit_log_admin(text, text, text, text)') is null then
    raise exception 'Aplique antes 20261126_admin_blindagem.sql';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Remoção pelo Admin: coluna e proteção
-- -----------------------------------------------------------------------------
alter table public.users
  add column if not exists restricao_removida_em timestamptz;

comment on column public.users.restricao_removida_em is
  'Última vez que um administrador tirou a restrição por acordo (admin_remover_restricao). Dívida descumprida até essa hora não restringe mais; descumprimento depois dela restringe de novo. Só o servidor grava.';

-- Versão de 20261223_reclamacao_base.sql, protegendo também
-- restricao_removida_em. Mesmo padrão de anonimizado_em (20261218): o app não
-- marca nem tira.
create or replace function privado.fn_users_restricao_protege()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.restrito_por_acordo_desde := null;
      new.restricao_removida_em := null;
    elsif new.restrito_por_acordo_desde is distinct from old.restrito_por_acordo_desde
          or new.restricao_removida_em is distinct from old.restricao_removida_em then
      raise exception 'Não é permitido alterar a restrição da conta.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function privado.fn_users_restricao_protege() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. Dívidas que restringem e atualização da restrição
-- -----------------------------------------------------------------------------
-- Dívidas descumpridas sem quitação em que a pessoa paga (reclamação aberta
-- pelo locador -> locatário; aberta pelo locatário -> locador; estorno
-- automático -> locador), menos as descumpridas até a última remoção pelo
-- administrador.
create or replace function privado.dividas_que_restringem(p_idusuario bigint)
returns table (tipo text, id bigint, idsolicitacao integer)
language sql stable
set search_path = ''
as $$
  select 'reclamacao'::text, r.idreclamacao, r.idsolicitacao
  from public.reclamacao r
  join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
  join public.users u on u.id = p_idusuario
  where r.status = 'acordo_descumprido'
    and r.quitado_em is null
    and p_idusuario = case r.aberta_por when 'locador' then s.idlocatario else s.idlocador end
    and (u.restricao_removida_em is null or r.encerrada_em > u.restricao_removida_em)
  union all
  select 'estorno_automatico'::text, e.id, e.idsolicitacao
  from public.estorno_automatico e
  join public.solicitacao_aluguel s on s.idsolicitacao = e.idsolicitacao
  join public.users u on u.id = p_idusuario
  where e.descumprido_em is not null
    and e.quitado_em is null
    and s.idlocador = p_idusuario
    and (u.restricao_removida_em is null or e.descumprido_em > u.restricao_removida_em);
$$;
revoke all on function privado.dividas_que_restringem(bigint) from public, anon, authenticated, service_role;

-- Versão de 20261225_reclamacao_dinheiro.sql; a única mudança é a lista de
-- dívidas (privado.dividas_que_restringem, que respeita a remoção pelo
-- administrador).
create or replace function privado.atualizar_restricao(p_idusuario bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_desde timestamptz;
  v_deve  boolean;
begin
  if p_idusuario is null then
    return;
  end if;

  select u.restrito_por_acordo_desde into v_desde
  from public.users u
  where u.id = p_idusuario
  for update;
  if not found then
    return;
  end if;

  v_deve := exists (select 1 from privado.dividas_que_restringem(p_idusuario));

  if v_deve and v_desde is null then
    update public.users set restrito_por_acordo_desde = now() where id = p_idusuario;
    perform privado.notificar(p_idusuario, null, 'restricao_aplicada',
      'Conta restrita',
      'Sua conta está restrita até você quitar um acordo. Enquanto isso, você não pode pedir, aceitar pedidos nem anunciar. Veja no Chat como quitar.');
  elsif not v_deve and v_desde is not null then
    update public.users set restrito_por_acordo_desde = null where id = p_idusuario;
    perform privado.notificar(p_idusuario, null, 'restricao_removida',
      'Restrição removida',
      'O acordo foi quitado e sua conta voltou a funcionar normalmente.');
  end if;
end;
$$;
revoke all on function privado.atualizar_restricao(bigint) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Leitura pelo app
-- -----------------------------------------------------------------------------
-- O anúncio recebe pedidos? Não diz o motivo (dono restrito, anúncio removido
-- ou inexistente dão o mesmo false).
create or replace function public.anuncio_aceita_pedidos(p_iditem integer)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((
    select i.excluido_em is null and u.restrito_por_acordo_desde is null
    from public.item i
    join public.users u on u.auth_id = i.idlocador
    where i.iditem = p_iditem
  ), false);
$$;
revoke all on function public.anuncio_aceita_pedidos(integer) from public, anon, authenticated;
grant execute on function public.anuncio_aceita_pedidos(integer) to anon, authenticated;

-- A restrição de quem chama e as dívidas que a mantêm. Sem conta: livre.
create or replace function public.minha_restricao()
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_eu       bigint := public.meu_usuario_id();
  v_desde    timestamptz;
  v_rec      jsonb;
  v_est      jsonb;
  v_alugueis jsonb;
begin
  if v_eu is null then
    return jsonb_build_object('restrito', false, 'desde', null,
                              'reclamacoes', '[]'::jsonb, 'estornos', '[]'::jsonb, 'alugueis', '[]'::jsonb);
  end if;

  select u.restrito_por_acordo_desde into v_desde
  from public.users u
  where u.id = v_eu;

  select coalesce(jsonb_agg(d.id order by d.id) filter (where d.tipo = 'reclamacao'), '[]'::jsonb),
         coalesce(jsonb_agg(d.id order by d.id) filter (where d.tipo = 'estorno_automatico'), '[]'::jsonb),
         coalesce(jsonb_agg(distinct d.idsolicitacao), '[]'::jsonb)
    into v_rec, v_est, v_alugueis
  from privado.dividas_que_restringem(v_eu) d;

  return jsonb_build_object('restrito', v_desde is not null, 'desde', v_desde,
                            'reclamacoes', v_rec, 'estornos', v_est, 'alugueis', v_alugueis);
end;
$$;
revoke all on function public.minha_restricao() from public, anon, authenticated;
grant execute on function public.minha_restricao() to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Gatilhos: pedir, aceitar e anunciar
-- -----------------------------------------------------------------------------
-- security invoker de propósito: precisa do current_user de quem gravou. Só
-- chama funções public liberadas para authenticated (o app não acessa o
-- schema privado).
create or replace function privado.fn_solicitacao_restricao()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') or coalesce(new.eh_moderacao, false) then
    return new;
  end if;

  if coalesce((public.minha_restricao() ->> 'restrito')::boolean, false) then
    raise exception 'Sua conta está restrita até você quitar um acordo. Veja no Chat.' using errcode = '22023';
  end if;
  if new.iditem is not null and not public.anuncio_aceita_pedidos(new.iditem) then
    raise exception 'Este anúncio não está recebendo pedidos no momento.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function privado.fn_solicitacao_restricao() from public, anon, authenticated;

-- Depois de trg_solicitacao_00_item_* e trg_solicitacao_01_origem_app (os
-- gatilhos BEFORE rodam em ordem alfabética).
drop trigger if exists trg_solicitacao_02_restricao on public.solicitacao_aluguel;
create trigger trg_solicitacao_02_restricao
  before insert on public.solicitacao_aluguel
  for each row execute function privado.fn_solicitacao_restricao();

-- Aceitar o pedido é a única transição pendente -> aguardando_pagamento
-- (fn_solicitacao_protege_colunas só deixa o locador fazê-la).
create or replace function privado.fn_solicitacao_aceite_restricao()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated')
     or coalesce(old.eh_moderacao, false)
     or old.status is distinct from 'pendente'
     or new.status is distinct from 'aguardando_pagamento' then
    return new;
  end if;

  if old.idlocador = public.meu_usuario_id()
     and coalesce((public.minha_restricao() ->> 'restrito')::boolean, false) then
    raise exception 'Sua conta está restrita até você quitar um acordo. Veja no Chat.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function privado.fn_solicitacao_aceite_restricao() from public, anon, authenticated;

drop trigger if exists trg_solicitacao_aceite_restricao on public.solicitacao_aluguel;
create trigger trg_solicitacao_aceite_restricao
  before update of status on public.solicitacao_aluguel
  for each row execute function privado.fn_solicitacao_aceite_restricao();

-- Anúncio novo. Os anúncios que o restrito já tem continuam no ar, mas não
-- recebem pedidos (anuncio_aceita_pedidos).
create or replace function privado.fn_item_restricao()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated')
     and coalesce((public.minha_restricao() ->> 'restrito')::boolean, false) then
    raise exception 'Sua conta está restrita até você quitar um acordo. Veja no Chat.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function privado.fn_item_restricao() from public, anon, authenticated;

-- Depois de trg_00_bloqueia_banido e antes das regras do anúncio.
drop trigger if exists trg_item_00_restricao on public.item;
create trigger trg_item_00_restricao
  before insert on public.item
  for each row execute function privado.fn_item_restricao();

-- -----------------------------------------------------------------------------
-- 5. Prévia do contrato
-- -----------------------------------------------------------------------------
-- Versão de 20261217_contrato_aluguel.sql com as checagens da restrição
-- (quem pede e dono do anúncio) depois de "próprio anúncio".
create or replace function public.previa_contrato(p_iditem integer, p_inicio date, p_fim date)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_eu     bigint := public.meu_usuario_id();
  v_versao text;
  v_texto  text;
begin
  if v_eu is null then
    raise exception 'Entre na sua conta para ver o contrato.' using errcode = '42501';
  end if;

  if not exists (select 1 from public.item i where i.iditem = p_iditem) then
    raise exception 'Item não encontrado' using errcode = '22023';
  end if;
  if exists (select 1 from public.item i where i.iditem = p_iditem and i.excluido_em is not null) then
    raise exception 'Este anúncio foi removido pelo anunciante' using errcode = '22023';
  end if;
  if public.dono_do_item(p_iditem) = v_eu then
    raise exception 'Você não pode alugar o próprio anúncio.' using errcode = '22023';
  end if;

  -- Restrição por acordo descumprido (RF052): de quem pede e do dono.
  if exists (select 1 from public.users u where u.id = v_eu and u.restrito_por_acordo_desde is not null) then
    raise exception 'Sua conta está restrita até você quitar um acordo. Veja no Chat.' using errcode = '22023';
  end if;
  if not public.anuncio_aceita_pedidos(p_iditem) then
    raise exception 'Este anúncio não está recebendo pedidos no momento.' using errcode = '22023';
  end if;

  select m.versao into v_versao from public.modelo_contrato m where m.vigente;
  if v_versao is null then
    raise exception 'O contrato está indisponível no momento. Tente de novo mais tarde.' using errcode = '55000';
  end if;

  -- Recusa anúncio sem valor de reposição, com valor fora da faixa ou sem o
  -- aviso sem caução (mensagens em montar_texto_contrato).
  v_texto := privado.montar_texto_contrato(v_versao, p_iditem, p_inicio, p_fim, v_eu);

  return jsonb_build_object('texto', v_texto, 'hash', privado.hash_texto(v_texto), 'versao', v_versao);
end;
$$;

revoke all on function public.previa_contrato(integer, date, date) from public, anon;
grant execute on function public.previa_contrato(integer, date, date) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Remoção pelo Admin
-- -----------------------------------------------------------------------------
-- A hora da remoção é a do relógio, depois de travar a conta: uma dívida
-- descumprida por outra transação que terminou antes fica para trás dela.
create or replace function public.admin_remover_restricao(p_idusuario bigint, p_motivo text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_desde  timestamptz;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;
  if v_motivo = '' then
    raise exception 'Informe o motivo.' using errcode = '22023';
  end if;
  if char_length(v_motivo) > 500 then
    raise exception 'O motivo pode ter até 500 caracteres.' using errcode = '22001';
  end if;
  if p_idusuario = public.meu_usuario_id() then
    raise exception 'Você não pode tirar a restrição da própria conta.' using errcode = '42501';
  end if;

  select u.restrito_por_acordo_desde into v_desde
  from public.users u
  where u.id = p_idusuario
  for update;
  if not found then
    raise exception 'Usuário não encontrado.' using errcode = 'P0002';
  end if;
  if v_desde is null then
    raise exception 'Esta conta não está restrita.' using errcode = '22023';
  end if;

  update public.users
     set restrito_por_acordo_desde = null,
         restricao_removida_em = clock_timestamp()
   where id = p_idusuario;

  perform privado.notificar(p_idusuario, null, 'restricao_removida',
    'Restrição removida',
    'Um administrador tirou a restrição da sua conta. Você já pode pedir, aceitar pedidos e anunciar. Se ainda houver um acordo em aberto, você pode quitar pelo Chat.');

  perform public.registrar_audit_log_admin('remove_restricao', 'Usuário #' || p_idusuario, v_motivo);
end;
$$;

revoke all on function public.admin_remover_restricao(bigint, text) from public, anon, authenticated;
grant execute on function public.admin_remover_restricao(bigint, text) to authenticated;

notify pgrst, 'reload schema';

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; não grava nada):
--   select tgname from pg_trigger
--   where tgname in ('trg_solicitacao_02_restricao', 'trg_solicitacao_aceite_restricao', 'trg_item_00_restricao')
--   order by tgname;
--   -- esperado: 3 linhas
--   select has_function_privilege('anon', 'public.anuncio_aceita_pedidos(integer)', 'execute'),
--          has_function_privilege('anon', 'public.minha_restricao()', 'execute'),
--          has_function_privilege('anon', 'public.admin_remover_restricao(bigint, text)', 'execute');
--   -- esperado: true, false, false
--   select count(*) from public.users where restricao_removida_em is not null;
--   -- esperado: 0 (ninguém removeu restrição ainda)
-- Depois, rode supabase/testes/teste_reclamacao.sql (seção 5).
-- -----------------------------------------------------------------------------
