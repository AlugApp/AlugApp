-- =============================================================================
-- Desfaz 20261229_receita_liquida.sql
--
-- Volta insights.v_fato_solicitacoes à versão de
-- 20261125_mercadopago_pagamentos.sql e insights.v_fato_itens à de
-- 20261204_item_exclusao_logica.sql, e apaga insights.v_receita_aluguel.
-- As duas views são apagadas e recriadas (uma view não perde colunas com
-- create or replace); por isso a leitura do Looker Studio (looker_reader) é
-- concedida de novo no fim. Se algum objeto depender delas, o drop para com
-- erro e nada muda.
-- Depois disto, aluguéis em 'em_reclamacao' aparecem como "Sem status" e
-- "Pendente" nos relatórios.
-- Nenhum dado é alterado. Pode rodar mais de uma vez.
-- =============================================================================
begin;

drop view if exists insights.v_fato_solicitacoes;
drop view if exists insights.v_fato_itens;
drop view if exists insights.v_receita_aluguel;

create view insights.v_fato_solicitacoes as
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
    when 'concluido'            then 'Concluído'
    when 'rejeitado'            then 'Rejeitado'
    when 'cancelado'            then 'Cancelado'
    else 'Sem status'
  end as status,
  case
    when sa.status in ('aprovado','aguardando_entrega','em_andamento','aguardando_devolucao','concluido') then 'Aceito'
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
  case when sa.status in ('aprovado','aguardando_entrega','em_andamento','aguardando_devolucao','concluido') then 1 else 0 end as aceitas,
  case when sa.status = 'rejeitado' then 1 else 0 end as recusadas,
  case when sa.status = 'cancelado' then 1 else 0 end as canceladas,
  case when sa.status = 'concluido' then 1 else 0 end as concluidas,
  coalesce(pl.uf, 'Não informado') as uf,
  coalesce(pl.grande_regiao, 'Não informado') as grande_regiao,
  coalesce(pl.faixa_etaria, 'Não informado') as faixa_etaria,
  coalesce(pl.sexo, 'Outro / não informado') as sexo,
  coalesce(po.uf, 'Não informado') as uf_locador
from public.solicitacao_aluguel sa
left join public.item i on i.iditem = sa.iditem
left join public.categoria c on c.idcategoria = i.idcategoria
left join insights.v_perfil_usuario pl on pl.id = sa.idlocatario
left join insights.v_perfil_usuario po on po.id = sa.idlocador
where coalesce(sa.eh_moderacao, false) = false;

create view insights.v_fato_itens as
with pedidos as (
  select iditem,
         count(*)                                                       as solicitacoes,
         count(*) filter (where status in
           ('aprovado','aguardando_entrega','em_andamento','aguardando_devolucao','concluido')) as aceitas,
         coalesce(sum(valor_total_previsto) filter (where status = 'concluido'), 0) as receita
  from public.solicitacao_aluguel
  where coalesce(eh_moderacao, false) = false
  group by iditem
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
  ipca.variacao_12m_pct                                          as alta_preco_compra_12m_pct
from public.item i
left join public.categoria c          on c.idcategoria = i.idcategoria
left join pedidos p                   on p.iditem = i.iditem
left join insights.v_perfil_usuario pr on pr.auth_id = i.idlocador
left join pof                         on pof.categoria = c.nome_categoria
left join insights.ref_ipca_categoria ipca on ipca.categoria = c.nome_categoria;

-- Acesso como em 20261124_insights_interativo.sql.
revoke all on insights.v_fato_solicitacoes, insights.v_fato_itens from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'looker_reader') then
    grant select on insights.v_fato_solicitacoes, insights.v_fato_itens to looker_reader;
  end if;
end $$;

commit;
