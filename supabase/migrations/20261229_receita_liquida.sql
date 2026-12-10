-- =============================================================================
-- Reclamação (Entrega 3), parte 7: receita líquida e 'em_reclamacao' nos
-- relatórios (insights, lidos pelo Looker Studio)
--
--   * insights.v_receita_aluguel (nova): por aluguel com pagamento aprovado
--     (transacao_aluguel em 'pago' ou 'reembolsado_parcial'), em centavos:
--       valor_locador_centavos   o que o locador recebe, já sem a taxa do
--                                AlugApp (taxa paga pelo locador, 20261220);
--                                transação antiga sem o valor: o valor do
--                                pedido;
--       reembolsado_centavos     estornado ao locatário (estorno parcial ou
--                                estorno do acordo da reclamação);
--       indenizacao_centavos     indenização recebida nas reclamações abertas
--                                pelo locador com a indenização aprovada no
--                                Mercado Pago (reclamacao_pagamento
--                                'indenizacao' em 'approved'; um pagamento por
--                                reclamação, o primeiro): o valor pago menos a
--                                tarifa real do Mercado Pago, quando o webhook
--                                a gravou (pago com o saldo da conta, a tarifa
--                                pode ser maior que a cobrada); sem a tarifa,
--                                o valor acordado. Pagamento por fora não
--                                entra;
--       receita_liquida_centavos valor_locador - reembolsado + indenização.
--   * insights.v_fato_solicitacoes: parte da versão de
--     20261125_mercadopago_pagamentos.sql (a vigente: 20261201 alinhou a
--     v_fato_itens com ela), com 'em_reclamacao' ("Em reclamação") entre os
--     pedidos aceitos e três colunas novas no fim: reembolsado, indenizacao e
--     receita_liquida (em reais; só nos concluídos com pagamento aprovado,
--     como a coluna receita, que continua igual).
--   * insights.v_fato_itens: parte da versão de 20261204_item_exclusao_logica.sql,
--     com 'em_reclamacao' entre os aceitos e a coluna nova receita_liquida no
--     fim (soma da receita líquida dos aluguéis concluídos do item).
-- As colunas que já existiam não mudam de nome, tipo nem ordem: os relatórios
-- montados sobre elas continuam funcionando.
-- Nenhum dado é alterado. Pode rodar mais de uma vez.
-- Depende de 20261225_reclamacao_dinheiro.sql (reclamacao_pagamento).
-- Desfazer: supabase/rollback/20261229_receita_liquida_rollback.sql
-- =============================================================================
begin;

do $$
begin
  if to_regclass('public.reclamacao_pagamento') is null then
    raise exception 'Aplique antes 20261225_reclamacao_dinheiro.sql';
  end if;
  if to_regnamespace('insights') is null then
    raise exception 'O schema insights não existe (20261109_insights_views.sql).';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Receita líquida por aluguel
-- -----------------------------------------------------------------------------
create or replace view insights.v_receita_aluguel as
select
  t.idsolicitacao,
  v.valor_locador_centavos,
  v.reembolsado_centavos,
  v.indenizacao_centavos,
  v.valor_locador_centavos - v.reembolsado_centavos + v.indenizacao_centavos as receita_liquida_centavos
from public.transacao_aluguel t
join public.solicitacao_aluguel sa on sa.idsolicitacao = t.idsolicitacao
cross join lateral (
  select
    coalesce(nullif(t.valor_locador_centavos, 0), round(sa.valor_total_previsto * 100)::bigint) as valor_locador_centavos,
    coalesce(t.valor_reembolsado_centavos, 0)::bigint                                          as reembolsado_centavos,
    coalesce((
      -- Líquido recebido (pago - tarifa real) ou, sem a tarifa gravada, o acordado.
      select sum(coalesce(pg.liquido_centavos, r.valor_acordado_centavos))
      from public.reclamacao r
      cross join lateral (
        select p.valor_centavos - p.taxa_gateway_real_centavos as liquido_centavos
        from public.reclamacao_pagamento p
        where p.idreclamacao = r.idreclamacao
          and p.tipo = 'indenizacao'
          and p.status = 'approved'
        order by p.id
        limit 1
      ) pg
      where r.idsolicitacao = t.idsolicitacao
        and r.aberta_por = 'locador'
        and r.valor_acordado_centavos is not null
    ), 0)::bigint                                                                              as indenizacao_centavos
) v
where t.idsolicitacao is not null
  and t.status_pagamento in ('pago', 'reembolsado_parcial')
  and coalesce(sa.eh_moderacao, false) = false;

comment on view insights.v_receita_aluguel is
  'Receita líquida do locador por aluguel com pagamento aprovado, em centavos: valor do locador (sem a taxa do AlugApp) - estornado ao locatário + indenização do acordo paga pelo Mercado Pago (o valor pago menos a tarifa real, quando gravada; sem ela, o acordado) (20261229).';

-- -----------------------------------------------------------------------------
-- 2. Fato: solicitações (mesmas colunas e ordem de 20261125_mercadopago_pagamentos.sql,
--    mais reembolsado, indenizacao e receita_liquida no fim)
-- -----------------------------------------------------------------------------
create or replace view insights.v_fato_solicitacoes as
select
  sa.idsolicitacao as solicitacao_id,
  coalesce(sa.data_solicitacao::date, sa.data_inicio_prevista) as data_pedido,
  date_trunc('month', coalesce(sa.data_solicitacao::date, sa.data_inicio_prevista))::date as mes,
  case sa.status
    when 'pendente'             then 'Pendente'
    when 'aguardando_pagamento' then 'Aguardando pagamento'
    when 'aprovado'             then 'Aprovado'
    when 'aguardando_entrega'   then 'Aguardando entrega'
    when 'em_andamento'         then 'Em andamento'
    when 'aguardando_devolucao' then 'Aguardando devolução'
    when 'em_reclamacao'        then 'Em reclamação'
    when 'concluido'            then 'Concluído'
    when 'rejeitado'            then 'Rejeitado'
    when 'cancelado'            then 'Cancelado'
    else 'Sem status'
  end as status,
  case
    when sa.status in ('aprovado','aguardando_entrega','em_andamento','aguardando_devolucao','em_reclamacao','concluido') then 'Aceito'
    when sa.status = 'rejeitado' then 'Recusado'
    when sa.status = 'cancelado' then 'Cancelado'
    else 'Pendente'
  end as resultado,
  coalesce(c.nome_categoria, 'Sem categoria') as categoria,
  i.nome as item,
  i.valor_aluguel_diario as diaria,
  greatest(sa.data_fim_prevista - sa.data_inicio_prevista, 1) as dias,
  sa.valor_total_previsto as valor_pedido,
  case when sa.status = 'concluido' then sa.valor_total_previsto else 0 end as receita,
  1 as solicitacoes,
  case when sa.status in ('aprovado','aguardando_entrega','em_andamento','aguardando_devolucao','em_reclamacao','concluido') then 1 else 0 end as aceitas,
  case when sa.status = 'rejeitado' then 1 else 0 end as recusadas,
  case when sa.status = 'cancelado' then 1 else 0 end as canceladas,
  case when sa.status = 'concluido' then 1 else 0 end as concluidas,
  coalesce(pl.uf, 'Não informado') as uf,
  coalesce(pl.grande_regiao, 'Não informado') as grande_regiao,
  coalesce(pl.faixa_etaria, 'Não informado') as faixa_etaria,
  coalesce(pl.sexo, 'Outro / não informado') as sexo,
  coalesce(po.uf, 'Não informado') as uf_locador,
  -- Entrega 3 (20261229), em reais.
  case when sa.status = 'concluido' then coalesce(rl.reembolsado_centavos, 0) else 0 end / 100.0 as reembolsado,
  case when sa.status = 'concluido' then coalesce(rl.indenizacao_centavos, 0) else 0 end / 100.0 as indenizacao,
  case when sa.status = 'concluido' then coalesce(rl.receita_liquida_centavos, 0) else 0 end / 100.0 as receita_liquida
from public.solicitacao_aluguel sa
left join public.item i on i.iditem = sa.iditem
left join public.categoria c on c.idcategoria = i.idcategoria
left join insights.v_perfil_usuario pl on pl.id = sa.idlocatario
left join insights.v_perfil_usuario po on po.id = sa.idlocador
left join insights.v_receita_aluguel rl on rl.idsolicitacao = sa.idsolicitacao
where coalesce(sa.eh_moderacao, false) = false;

-- -----------------------------------------------------------------------------
-- 3. Fato: itens (mesmas colunas e ordem de 20261204_item_exclusao_logica.sql,
--    mais receita_liquida no fim)
-- -----------------------------------------------------------------------------
create or replace view insights.v_fato_itens as
with pedidos as (
  select sa.iditem,
         count(*)                                                       as solicitacoes,
         count(*) filter (where sa.status in
           ('aprovado','aguardando_entrega','em_andamento','aguardando_devolucao','em_reclamacao','concluido')) as aceitas,
         coalesce(sum(sa.valor_total_previsto) filter (where sa.status = 'concluido'), 0) as receita,
         coalesce(sum(rl.receita_liquida_centavos) filter (where sa.status = 'concluido'), 0) / 100.0 as receita_liquida
  from public.solicitacao_aluguel sa
  left join insights.v_receita_aluguel rl on rl.idsolicitacao = sa.idsolicitacao
  where coalesce(sa.eh_moderacao, false) = false
  group by sa.iditem
), pof as (
  select categoria, sum(despesa_mensal) as gasto_mensal_familia
  from insights.ref_pof_categoria group by categoria
)
select
  i.iditem                                                       as item_id,
  i.nome                                                         as item,
  coalesce(c.nome_categoria, 'Sem categoria')                    as categoria,
  coalesce(i.estado, 'Não informado')                            as conservacao,
  i.created_at::date                                             as data_anuncio,
  date_trunc('month', i.created_at)::date                        as mes,
  case
    when i.excluido_em is not null then 'Removido'
    when i.disponivel then 'Disponível'
    else 'Alugado agora'
  end                                                            as situacao,
  i.valor_aluguel_diario                                         as diaria,
  i.valor_aluguel_semana                                         as semanal,
  i.valor_aluguel_mensal                                         as mensal,
  coalesce(i.desconto_percentual, 0)                             as desconto_pct,
  1                                                              as itens,
  coalesce(p.solicitacoes, 0)                                    as solicitacoes,
  coalesce(p.aceitas, 0)                                         as aceitas,
  coalesce(p.receita, 0)                                         as receita,
  coalesce(pr.uf, 'Não informado')                               as uf,
  coalesce(pr.grande_regiao, 'Não informado')                    as grande_regiao,
  pof.gasto_mensal_familia,
  round(pof.gasto_mensal_familia / nullif(i.valor_aluguel_diario, 0), 1) as diarias_equivalentes,
  ipca.alta_desde_2020_pct                                       as alta_preco_compra_2020_pct,
  ipca.variacao_12m_pct                                          as alta_preco_compra_12m_pct,
  -- Entrega 3 (20261229), em reais.
  coalesce(p.receita_liquida, 0)                                 as receita_liquida
from public.item i
left join public.categoria c          on c.idcategoria = i.idcategoria
left join pedidos p                   on p.iditem = i.iditem
left join insights.v_perfil_usuario pr on pr.auth_id = i.idlocador
left join pof                         on pof.categoria = c.nome_categoria
left join insights.ref_ipca_categoria ipca on ipca.categoria = c.nome_categoria;

-- -----------------------------------------------------------------------------
-- 4. Acesso: como em 20261124_insights_interativo.sql (nada para o app;
--    leitura para o Looker Studio)
-- -----------------------------------------------------------------------------
revoke all on insights.v_receita_aluguel from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'looker_reader') then
    grant select on insights.v_receita_aluguel, insights.v_fato_solicitacoes, insights.v_fato_itens
      to looker_reader;
  end if;
end $$;

commit;
