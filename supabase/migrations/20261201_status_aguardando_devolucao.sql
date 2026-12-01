-- =============================================================================
-- Status 'aguardando_devolucao' na restrição de status da solicitação
-- =============================================================================
-- 20261125_solicitacao_status_check.sql (issue #94) criou a restrição
-- solicitacao_aluguel_status_check com 8 status. Depois, a
-- 20261125_fluxo_aluguel_blindagem.sql passou a usar 'aguardando_devolucao'
-- (em_andamento -> aguardando_devolucao -> concluido), mas a restrição não foi
-- atualizada. Com ela ativa, o banco recusa a devolução:
--   new row for relation "solicitacao_aluguel" violates check constraint
--   "solicitacao_aluguel_status_check"
--
-- Esta migration:
--   1. inclui 'aguardando_devolucao' na restrição;
--   2. alinha insights.v_fato_itens com a v_fato_solicitacoes da
--      20261125_mercadopago_pagamentos.sql: a mesma lista de pedidos aceitos e
--      sem as conversas de moderação.
--
-- Pode rodar mais de uma vez. Se houver registro com status fora da lista, a
-- migration para com erro listando os ids e nada é alterado.
-- =============================================================================

begin;

do $$
declare
  invalidos text;
begin
  select string_agg(idsolicitacao::text || '=' || coalesce(status, 'NULL'), ', ' order by idsolicitacao)
    into invalidos
  from public.solicitacao_aluguel
  where status is null
     or status not in ('pendente','aprovado','aguardando_pagamento','rejeitado','cancelado',
                       'aguardando_entrega','em_andamento','aguardando_devolucao','concluido');

  if invalidos is not null then
    raise exception 'Solicitações com status inválido (corrija antes): %', invalidos;
  end if;
end $$;

alter table public.solicitacao_aluguel
  drop constraint if exists solicitacao_aluguel_status_check;

alter table public.solicitacao_aluguel
  add constraint solicitacao_aluguel_status_check
  check (status in ('pendente','aprovado','aguardando_pagamento','rejeitado','cancelado',
                    'aguardando_entrega','em_andamento','aguardando_devolucao','concluido'));

-- -----------------------------------------------------------------------------
-- Dashboard: v_fato_itens com a mesma regra de "aceito" da v_fato_solicitacoes
-- (mesmas colunas e ordem de 20261125_solicitacao_status_check.sql)
-- -----------------------------------------------------------------------------
create or replace view insights.v_fato_itens as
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
  case when i.disponivel then 'Disponível' else 'Alugado agora' end as situacao,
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

commit;
