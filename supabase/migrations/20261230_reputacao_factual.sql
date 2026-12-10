-- =============================================================================
-- Reputação factual (Entrega 4, RF054)
--
--   * reputacao_factual(idusuario)  devolve só números sobre a pessoa, para o
--       selo do perfil público e do cartão do pedido no Chat:
--       { "alugueis_realizados": int, "acordos_descumpridos": int,
--         "acordos_quitados_depois": int, "cpf_informado": boolean }
--       Devolve nulo se o usuário não existe ou foi anonimizado.
--
-- Regras (só fatos registrados pelo AlugApp; sem nota calculada e sem
-- bloqueio por reputação):
--   * Aluguel realizado: status 'concluido', fora do canal de moderação
--     (eh_moderacao = false) e com recebido_em preenchido (passou por
--     em_andamento) ou sem nenhuma reclamação no aluguel (aluguéis anteriores
--     à Entrega 3 não têm recebido_em). Conta para o locador e para o
--     locatário. Aluguel encerrado por reclamação do locatário antes de
--     receber o item (nao_entregue, nao_funciona) não conta para ninguém.
--   * Acordo não cumprido: reclamação em 'acordo_descumprido' em que a pessoa
--     é quem paga (o locatário, se o locador abriu; o locador, se o locatário
--     abriu). Continua contando depois de quitado (fato histórico); os
--     quitados aparecem em acordos_quitados_depois. Estorno automático
--     descumprido (estorno_automatico) não entra: não é acordo aceito.
--   * CPF informado: users.cpf_hash preenchido (o app só confere os dígitos).
--
-- Não mostra reclamações recebidas nem "concluídos sem reclamação".
--
-- Roda DEPOIS das migrations da Entrega 3 (20261223 a 20261226), que criam
-- public.reclamacao e solicitacao_aluguel.recebido_em; para com erro se elas
-- ainda não foram aplicadas.
-- Pode rodar mais de uma vez.
-- Desfazer: supabase/rollback/20261230_reputacao_factual_rollback.sql
-- Teste: supabase/testes/teste_reputacao.sql (seção 1)
-- =============================================================================
begin;

do $$
begin
  if to_regclass('public.users') is null
     or to_regclass('public.solicitacao_aluguel') is null then
    raise exception 'Faltam as tabelas users ou solicitacao_aluguel.';
  end if;

  if (select count(*)
      from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name = 'users'
        and c.column_name in ('anonimizado_em', 'cpf_hash')) <> 2 then
    raise exception 'Faltam users.anonimizado_em ou users.cpf_hash (Entrega 1, 20261130 e 20261218).';
  end if;

  if to_regclass('public.reclamacao') is null
     or (select count(*)
         from information_schema.columns c
         where c.table_schema = 'public'
           and c.table_name = 'reclamacao'
           and c.column_name in ('idsolicitacao', 'aberta_por', 'status', 'quitado_em')) <> 4
     or (select count(*)
         from information_schema.columns c
         where c.table_schema = 'public'
           and c.table_name = 'solicitacao_aluguel'
           and c.column_name in ('recebido_em', 'eh_moderacao', 'status', 'idlocador', 'idlocatario')) <> 5 then
    raise exception 'Aplique antes as migrations da Entrega 3 (20261223 a 20261226): faltam reclamacao (idsolicitacao, aberta_por, status, quitado_em) ou solicitacao_aluguel.recebido_em.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- reputacao_factual
-- -----------------------------------------------------------------------------
-- security definer: lê aluguéis e reclamações de outras pessoas (a RLS só
-- deixa cada um ver os próprios) e devolve só as contagens.
create or replace function public.reputacao_factual(p_idusuario bigint)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_cpf        boolean;
  v_realizados integer;
  v_acordos    integer;
  v_quitados   integer;
begin
  select u.cpf_hash is not null
    into v_cpf
  from public.users u
  where u.id = p_idusuario
    and u.anonimizado_em is null;

  if not found then
    return null;
  end if;

  select count(*)::integer
    into v_realizados
  from public.solicitacao_aluguel s
  where (s.idlocador = p_idusuario or s.idlocatario = p_idusuario)
    and s.status = 'concluido'
    and not coalesce(s.eh_moderacao, false)
    and (s.recebido_em is not null
         or not exists (select 1 from public.reclamacao r
                        where r.idsolicitacao = s.idsolicitacao));

  select count(*)::integer,
         (count(*) filter (where r.quitado_em is not null))::integer
    into v_acordos, v_quitados
  from public.reclamacao r
  join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
  where r.status = 'acordo_descumprido'
    and ((r.aberta_por = 'locador' and s.idlocatario = p_idusuario)
      or (r.aberta_por = 'locatario' and s.idlocador = p_idusuario));

  return jsonb_build_object(
    'alugueis_realizados', v_realizados,
    'acordos_descumpridos', v_acordos,
    'acordos_quitados_depois', v_quitados,
    'cpf_informado', v_cpf
  );
end;
$$;

comment on function public.reputacao_factual(bigint) is
  'Selo de reputação (RF054): aluguéis realizados, acordos não cumpridos no prazo (e quantos foram quitados depois) e se o CPF foi informado. Nulo para conta inexistente ou anonimizada.';

revoke all on function public.reputacao_factual(bigint) from public, anon, authenticated;
grant execute on function public.reputacao_factual(bigint) to authenticated;

notify pgrst, 'reload schema';

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; não grava nada):
--   select has_function_privilege('anon', 'public.reputacao_factual(bigint)', 'execute') as anon,
--          has_function_privilege('authenticated', 'public.reputacao_factual(bigint)', 'execute') as logado;
--   -- esperado: anon false, logado true
-- Depois, rode supabase/testes/teste_reputacao.sql (seção 1).
-- -----------------------------------------------------------------------------
