-- =============================================================================
-- Reclamação (Entrega 3), parte 5: restrição da conta por acordo descumprido
-- (RF052)
--
-- Quem está restrito (users.restrito_por_acordo_desde preenchido, gravado por
-- privado.atualizar_restricao) não pede aluguel, não aceita pedido, não
-- anuncia e não renova anúncio; o pedido que fez antes da restrição não pode
-- ser aceito. Continua entrando, usando o Chat, pagando e quitando (pelo app ou
-- por fora), rejeitando e cancelando pedido e avançando aluguel já em
-- andamento: nenhuma RPC de pagamento, quitação ou por fora muda aqui.
--
-- Gatilhos novos (security invoker: valem para o app, anon e authenticated;
-- servidor, RPCs security definer e SQL Editor passam direto):
--   trg_solicitacao_02_restricao   BEFORE INSERT em solicitacao_aluguel, depois
--       das checagens de anúncio removido/expirado e da origem do app. Quem
--       pede restrito -> 'Sua conta está restrita até você quitar um acordo.
--       Veja no Chat.'; anúncio de dono restrito -> 'Este anúncio não está
--       recebendo pedidos no momento.' Canal de moderação passa.
--   trg_solicitacao_aceite_restricao  BEFORE UPDATE OF status, de pendente a
--       aguardando_pagamento, feito pelo locador: locador restrito -> mesma
--       mensagem de quem pede; quem pediu está restrito -> 'Este pedido não
--       pode ser aceito no momento.' (não diz o motivo ao locador).
--   trg_item_00_restricao          BEFORE INSERT e UPDATE OF expira_em em
--       item: restrito não anuncia nem renova (mesma mensagem). Editar os
--       outros campos continua livre.
-- previa_contrato: as checagens de quem pede e do dono, depois de "próprio
-- anúncio".
--
-- Aviso a quem espera resposta: quando a restrição é aplicada
-- (privado.atualizar_restricao), cada pessoa com pedido pendente nos anúncios
-- de quem ficou restrito recebe um aviso 'pedido_locador_indisponivel' (um por
-- pessoa, no pedido mais recente dela): 'O locador não pode aceitar pedidos no
-- momento. Você pode cancelar o pedido e procurar outro anúncio.' Os pedidos
-- não mudam.
--
-- App:
--   anuncio_aceita_pedidos(iditem)  authenticated (o visitante não lê o
--       catálogo, 20261213). true quando o anúncio existe, não foi removido e
--       o dono não está restrito. Não diz o motivo.
--   pedido_pode_ser_aceito(idsolicitacao)  authenticated. true só para o
--       locador do pedido e só quando quem pediu não está restrito. Só o
--       booleano; usada pelo gatilho do aceite e pelo Chat.
--   minha_restricao()               authenticated. { restrito, desde,
--       reclamacoes: [id], estornos: [id], alugueis: [idsolicitacao] }: as
--       dívidas que mantêm a restrição e os aluguéis delas (link no app).
-- Admin:
--   admin_remover_restricao(idusuario, motivo)  só o Admin, sempre com motivo
--       (até 500 caracteres), nunca na própria conta. Dispensa as dívidas que
--       restringem a pessoa naquele momento, tira a restrição, avisa a pessoa
--       e registra 'remove_restricao' no log de auditoria.
--
-- Remoção pelo Admin: marca as próprias dívidas. Colunas novas
-- reclamacao.restricao_dispensada_em e estorno_automatico.restricao_dispensada_em
-- (só o servidor grava: o app e o service_role não escrevem nessas tabelas).
-- privado.dividas_que_restringem(usuário) não conta a dívida dispensada;
-- privado.atualizar_restricao passa a usar essa lista: a dívida dispensada não
-- restringe de novo, nem quando a quitação ou uma nova tentativa de estorno
-- chama atualizar_restricao; qualquer dívida que não foi dispensada restringe,
-- mesmo descumprida no mesmo instante da remoção. A dívida continua aberta e
-- quitável no Chat, e continua segurando o cpf_hash de conta anonimizada
-- (privado.tem_acordo_em_aberto não muda). A remoção trava na ordem do
-- descumprimento e da quitação (20261225): pedido, dívida e, por último, a
-- conta. Se uma dívida nova aparece enquanto a remoção espera a conta, a
-- remoção para com erro e o Admin confere de novo.
--
-- Redefinidas a partir da última definição:
--   privado.atualizar_restricao          (20261225_reclamacao_dinheiro.sql):
--       usa privado.dividas_que_restringem e avisa quem tem pedido pendente;
--       resto igual;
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
-- 1. Dívida dispensada pelo Admin
-- -----------------------------------------------------------------------------
-- Sem gatilho de proteção: anon e authenticated só leem reclamacao e
-- estorno_automatico, e o service_role também não escreve nelas
-- (20261223 e 20261225). Só as funções security definer gravam.
alter table public.reclamacao
  add column if not exists restricao_dispensada_em timestamptz;
alter table public.estorno_automatico
  add column if not exists restricao_dispensada_em timestamptz;

comment on column public.reclamacao.restricao_dispensada_em is
  'Quando um administrador tirou a restrição que este acordo descumprido causava (admin_remover_restricao). A dívida continua aberta e quitável, mas não restringe mais. Só o servidor grava.';
comment on column public.estorno_automatico.restricao_dispensada_em is
  'Quando um administrador tirou a restrição que este estorno descumprido causava (admin_remover_restricao). A dívida continua aberta e quitável, mas não restringe mais. Só o servidor grava.';

-- -----------------------------------------------------------------------------
-- 2. Dívidas que restringem e atualização da restrição
-- -----------------------------------------------------------------------------
-- Dívidas descumpridas sem quitação em que a pessoa paga (reclamação aberta
-- pelo locador -> locatário; aberta pelo locatário -> locador; estorno
-- automático -> locador), menos as dispensadas pelo administrador.
create or replace function privado.dividas_que_restringem(p_idusuario bigint)
returns table (tipo text, id bigint, idsolicitacao integer)
language sql stable
set search_path = ''
as $$
  select 'reclamacao'::text, r.idreclamacao, r.idsolicitacao
  from public.reclamacao r
  join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
  where r.status = 'acordo_descumprido'
    and r.quitado_em is null
    and r.restricao_dispensada_em is null
    and p_idusuario = case r.aberta_por when 'locador' then s.idlocatario else s.idlocador end
  union all
  select 'estorno_automatico'::text, e.id, e.idsolicitacao
  from public.estorno_automatico e
  join public.solicitacao_aluguel s on s.idsolicitacao = e.idsolicitacao
  where e.descumprido_em is not null
    and e.quitado_em is null
    and e.restricao_dispensada_em is null
    and s.idlocador = p_idusuario;
$$;
revoke all on function privado.dividas_que_restringem(bigint) from public, anon, authenticated, service_role;

-- Versão de 20261225_reclamacao_dinheiro.sql com três mudanças: a lista de
-- dívidas (privado.dividas_que_restringem, que respeita a dispensa pelo
-- administrador), o aviso a quem tem pedido pendente nos anúncios de quem
-- acabou de ficar restrito e os textos dos avisos de restrição (o aplicado diz
-- tudo o que a conta não pode, inclusive que os pedidos já feitos param; o
-- removido serve para acordo e para estorno).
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
      'Sua conta está restrita até você quitar o acordo ou o estorno que está devendo. Enquanto isso, você não pode pedir aluguel, aceitar pedidos, anunciar nem renovar anúncios, e os pedidos que você já fez não podem ser aceitos. Veja no Chat como quitar.');

    -- Quem espera resposta num anúncio desta pessoa: um aviso por pessoa, no
    -- pedido mais recente dela, sem dizer o motivo. Os pedidos não mudam.
    perform privado.notificar(p.idlocatario, p.idsolicitacao, 'pedido_locador_indisponivel',
      'Locador indisponível: "' || privado.nome_item_aluguel(p.idsolicitacao) || '"',
      'O locador não pode aceitar pedidos no momento. Você pode cancelar o pedido e procurar outro anúncio.')
    from (
      select distinct on (s.idlocatario) s.idlocatario, s.idsolicitacao
      from public.solicitacao_aluguel s
      where s.idlocador = p_idusuario
        and s.status = 'pendente'
        and not coalesce(s.eh_moderacao, false)
      order by s.idlocatario, s.idsolicitacao desc
    ) p;
  elsif not v_deve and v_desde is not null then
    update public.users set restrito_por_acordo_desde = null where id = p_idusuario;
    perform privado.notificar(p_idusuario, null, 'restricao_removida',
      'Restrição removida',
      'Sua conta voltou a funcionar normalmente, porque o que a mantinha restrita foi quitado. Você já pode pedir aluguel, aceitar pedidos e anunciar.');
  end if;
end;
$$;
revoke all on function privado.atualizar_restricao(bigint) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Leitura pelo app
-- -----------------------------------------------------------------------------
-- O anúncio recebe pedidos? Não diz o motivo (dono restrito, anúncio removido
-- ou inexistente dão o mesmo false). Só para quem entrou: o visitante não lê
-- o catálogo (20261213_varredura_seguranca.sql).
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
grant execute on function public.anuncio_aceita_pedidos(integer) to authenticated;

-- O locador pode aceitar este pedido? false quando quem pediu está com a conta
-- restrita. Só o booleano, e só para o locador do pedido (para qualquer outra
-- pessoa, false). O gatilho do aceite é security invoker e o locador não lê a
-- restrição de outra conta; o Chat confere antes de abrir o contrato.
create or replace function public.pedido_pode_ser_aceito(p_idsolicitacao integer)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((
    select u.restrito_por_acordo_desde is null
    from public.solicitacao_aluguel s
    join public.users u on u.id = s.idlocatario
    where s.idsolicitacao = p_idsolicitacao
      and s.idlocador = public.meu_usuario_id()
  ), false);
$$;
revoke all on function public.pedido_pode_ser_aceito(integer) from public, anon, authenticated;
grant execute on function public.pedido_pode_ser_aceito(integer) to authenticated;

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
-- 4. Gatilhos: pedir, aceitar, anunciar e renovar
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
-- (fn_solicitacao_protege_colunas só deixa o locador fazê-la; quem não é o
-- locador passa daqui e esbarra lá, com a mensagem de sempre). Roda antes de
-- trg_solicitacao_protege_colunas (ordem alfabética).
create or replace function privado.fn_solicitacao_aceite_restricao()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated')
     or coalesce(old.eh_moderacao, false)
     or old.status is distinct from 'pendente'
     or new.status is distinct from 'aguardando_pagamento'
     or old.idlocador is distinct from public.meu_usuario_id() then
    return new;
  end if;

  if coalesce((public.minha_restricao() ->> 'restrito')::boolean, false) then
    raise exception 'Sua conta está restrita até você quitar um acordo. Veja no Chat.' using errcode = '22023';
  end if;
  -- Quem pediu ficou restrito depois do pedido: o locador não sabe o motivo.
  if not public.pedido_pode_ser_aceito(old.idsolicitacao) then
    raise exception 'Este pedido não pode ser aceito no momento.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function privado.fn_solicitacao_aceite_restricao() from public, anon, authenticated;

drop trigger if exists trg_solicitacao_aceite_restricao on public.solicitacao_aluguel;
create trigger trg_solicitacao_aceite_restricao
  before update of status on public.solicitacao_aluguel
  for each row execute function privado.fn_solicitacao_aceite_restricao();

-- Anúncio novo e renovação (qualquer mudança de expira_em pelo app é uma
-- renovação, 20261209_anuncio_validade.sql). Editar os outros campos continua
-- livre. Os anúncios que o restrito já tem continuam no ar, mas não recebem
-- pedidos (anuncio_aceita_pedidos).
create or replace function privado.fn_item_restricao()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.expira_em is not distinct from old.expira_em then
    return new;
  end if;

  if coalesce((public.minha_restricao() ->> 'restrito')::boolean, false) then
    raise exception 'Sua conta está restrita até você quitar um acordo. Veja no Chat.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function privado.fn_item_restricao() from public, anon, authenticated;

-- Depois de trg_00_bloqueia_banido e antes das regras do anúncio e de
-- trg_item_validade (que troca a data pedida por "agora + 1 ano").
drop trigger if exists trg_item_00_restricao on public.item;
create trigger trg_item_00_restricao
  before insert or update of expira_em on public.item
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
-- Dispensa as dívidas que restringem a pessoa agora e tira a restrição. Trava
-- na ordem do descumprimento e da quitação (20261225): os pedidos das dívidas,
-- as dívidas e, por último, a conta. Com a conta travada, confere de novo: uma
-- dívida descumprida por outra transação que terminou enquanto esta esperava
-- não foi dispensada, e a remoção para com erro (nada fica gravado). Um
-- descumprimento que ainda não terminou espera a conta e restringe de novo
-- logo depois.
create or replace function public.admin_remover_restricao(p_idusuario bigint, p_motivo text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_desde  timestamptz;
  v_sols   integer[];
  v_recs   bigint[];
  v_ests   bigint[];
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
  where u.id = p_idusuario;
  if not found then
    raise exception 'Usuário não encontrado.' using errcode = 'P0002';
  end if;
  if v_desde is null then
    raise exception 'Esta conta não está restrita.' using errcode = '22023';
  end if;

  -- As dívidas que restringem agora.
  select coalesce(array_agg(distinct d.idsolicitacao), '{}'::integer[]),
         coalesce(array_agg(d.id) filter (where d.tipo = 'reclamacao'), '{}'::bigint[]),
         coalesce(array_agg(d.id) filter (where d.tipo = 'estorno_automatico'), '{}'::bigint[])
    into v_sols, v_recs, v_ests
  from privado.dividas_que_restringem(p_idusuario) d;

  -- 1. Pedidos das dívidas.
  perform 1
  from public.solicitacao_aluguel s
  where s.idsolicitacao = any (v_sols)
  order by s.idsolicitacao
  for update;

  -- 2. Dívidas: ficam dispensadas (as que, nesse meio-tempo, foram quitadas
  --    ficam como estão).
  update public.reclamacao r
     set restricao_dispensada_em = now()
   where r.idreclamacao = any (v_recs)
     and r.status = 'acordo_descumprido'
     and r.quitado_em is null
     and r.restricao_dispensada_em is null;

  update public.estorno_automatico e
     set restricao_dispensada_em = now()
   where e.id = any (v_ests)
     and e.descumprido_em is not null
     and e.quitado_em is null
     and e.restricao_dispensada_em is null;

  -- 3. Conta.
  select u.restrito_por_acordo_desde into v_desde
  from public.users u
  where u.id = p_idusuario
  for update;
  if v_desde is null then
    -- Quitou tudo enquanto esta remoção esperava.
    raise exception 'Esta conta não está restrita.' using errcode = '22023';
  end if;
  if exists (select 1 from privado.dividas_que_restringem(p_idusuario)) then
    raise exception 'Esta conta teve um novo descumprimento agora há pouco. Atualize a lista e tente de novo.'
      using errcode = '55000';
  end if;

  update public.users
     set restrito_por_acordo_desde = null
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
--          has_function_privilege('anon', 'public.pedido_pode_ser_aceito(integer)', 'execute'),
--          has_function_privilege('anon', 'public.minha_restricao()', 'execute'),
--          has_function_privilege('anon', 'public.admin_remover_restricao(bigint, text)', 'execute');
--   -- esperado: false, false, false, false
--   select (select count(*) from public.reclamacao where restricao_dispensada_em is not null)
--        + (select count(*) from public.estorno_automatico where restricao_dispensada_em is not null);
--   -- esperado: 0 (ninguém removeu restrição ainda)
-- Depois, rode supabase/testes/teste_reclamacao.sql (seção 5).
-- -----------------------------------------------------------------------------
