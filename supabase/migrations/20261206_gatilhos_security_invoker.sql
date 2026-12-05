-- =============================================================================
-- Issue #187 — Regras do servidor desligadas em quatro gatilhos
-- =============================================================================
-- Estes gatilhos checam current_user in ('anon', 'authenticated') para saber se
-- a operação veio de um usuário do app:
--
--   fn_solicitacao_protege_colunas          máquina de estados do aluguel (UPDATE)
--   fn_mensagem_blindagem_insert            horário e remetente do chat do aluguel
--   fn_mensagem_moderacao_blindagem_insert  horário e remetente do chat de moderação
--   fn_solicitacao_validar_insert           status, código e prazo do pedido novo
--
-- Eles foram criados como security definer. Dentro de uma função security
-- definer, current_user é o dono da função (postgres), então a checagem nunca
-- era verdadeira e as regras do usuário do app não rodavam. Na prática, pela
-- API, o participante conseguia mudar status (inclusive para 'aprovado' sem
-- pagar), valor e datas do próprio aluguel, e gravar mensagens com horário
-- falso. O prazo de 24h para pagar, a recusa automática dos outros pedidos
-- pendentes e a checagem de conflito ao aceitar também não rodavam.
--
-- Correção:
--   1. As três primeiras passam a security invoker: current_user volta a ser o
--      papel de quem fez a operação. Edge Functions (service_role) e RPCs
--      security definer (dono postgres) continuam passando direto, como o
--      desenho original previa. O que elas chamam (meu_usuario_id, is_admin,
--      hoje_brasilia, censurar_texto) já é executável por authenticated e
--      service_role, e o que leem (transacao_aluguel, pedidos do mesmo item)
--      passa pela RLS do próprio participante.
--   2. fn_solicitacao_validar_insert continua security definer, porque a
--      checagem de conflito precisa enxergar os aluguéis de todos. As regras
--      do usuário do app vão para o gatilho novo trg_solicitacao_01_origem_app
--      (security invoker), que roda antes dela: os gatilhos BEFORE rodam em
--      ordem alfabética, depois de trg_solicitacao_00_item_removido.
--
-- Nenhum dado é alterado. Pode rodar mais de uma vez.
-- Desfazer: supabase/rollback/20261206_gatilhos_security_invoker_rollback.sql
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. security invoker nos gatilhos que dependem de current_user
-- -----------------------------------------------------------------------------
alter function public.fn_solicitacao_protege_colunas() security invoker;
alter function public.fn_mensagem_blindagem_insert() security invoker;

comment on function public.fn_solicitacao_protege_colunas() is
  'Máquina de estados do aluguel. security invoker de propósito (#187): com security definer, current_user vira o dono da função e as regras do usuário do app nunca rodam.';
comment on function public.fn_mensagem_blindagem_insert() is
  'Horário do servidor, remetente, tamanho e censura do chat do aluguel. security invoker de propósito (#187).';

-- O canal de moderação foi criado condicionalmente em 20261126_admin_blindagem.sql.
do $$
begin
  if to_regprocedure('public.fn_mensagem_moderacao_blindagem_insert()') is not null then
    alter function public.fn_mensagem_moderacao_blindagem_insert() security invoker;
    comment on function public.fn_mensagem_moderacao_blindagem_insert() is
      'Horário do servidor, remetente, tamanho e censura do chat de moderação. security invoker de propósito (#187).';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Pedido novo: regras do usuário do app num gatilho invoker próprio
-- -----------------------------------------------------------------------------
create or replace function public.fn_solicitacao_origem_app()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Servidor (service_role, RPCs security definer) e SQL Editor passam direto.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if coalesce(new.eh_moderacao, false) then
    if not public.is_admin() then
      raise exception 'Somente administradores podem abrir canal de moderação' using errcode = '42501';
    end if;
    return new;
  end if;

  -- O pedido sempre nasce pendente, com código do servidor e sem prazo de
  -- pagamento (o prazo de 24h começa quando o locador aceita).
  new.status := 'pendente';
  new.codigo_referencia := gen_random_uuid();
  new.pagamento_expira_em := null;
  return new;
end;
$$;

comment on function public.fn_solicitacao_origem_app() is
  'Regras do pedido novo feito pelo app (#187). security invoker de propósito: precisa do current_user de quem chamou.';

drop trigger if exists trg_solicitacao_01_origem_app on public.solicitacao_aluguel;
create trigger trg_solicitacao_01_origem_app
  before insert on public.solicitacao_aluguel
  for each row execute function public.fn_solicitacao_origem_app();

comment on function public.fn_solicitacao_validar_insert() is
  'Validação do pedido novo (datas, conflitos, valor). security definer para enxergar os aluguéis de todos; por isso as checagens de current_user aqui dentro não valem. As regras do usuário do app ficam em fn_solicitacao_origem_app (#187).';

commit;
