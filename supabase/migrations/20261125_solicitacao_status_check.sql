-- =============================================================================
-- Issue #94 — status de solicitação sempre válido
-- =============================================================================
-- O dashboard mostrou uma solicitação "Sem status": a #53, com status
-- 'aguardando_pagamento'. Esse valor ainda não está em nenhum código dos
-- repositórios; vem do trabalho em andamento do Épico 07 (Pagamentos), em que
-- o pedido aprovado aguarda pagamento antes da entrega. Decisão: aceitar o
-- status como parte do fluxo.
--
-- Esta migration:
--   1. faz o banco recusar status nulo ou fora do fluxo (antes, qualquer texto
--      era aceito);
--   2. passa a mostrar 'aguardando_pagamento' no dashboard como
--      "Aguardando pagamento", contando como pedido aceito.
--
-- Para acrescentar um status novo no futuro: incluir o valor na restrição
-- abaixo e nas views insights.v_fato_* (rótulo e lista de aceitos).
-- Se houver registro com status inválido, a migration para com erro listando
-- os ids e nada é alterado.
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
                       'aguardando_entrega','em_andamento','concluido');

  if invalidos is not null then
    raise exception 'Solicitações com status inválido (corrija antes): %', invalidos;
  end if;
end $$;

alter table public.solicitacao_aluguel
  alter column status set default 'pendente',
  alter column status set not null;

alter table public.solicitacao_aluguel
  drop constraint if exists solicitacao_aluguel_status_check;

alter table public.solicitacao_aluguel
  add constraint solicitacao_aluguel_status_check
  check (status in ('pendente','aprovado','aguardando_pagamento','rejeitado','cancelado',
                    'aguardando_entrega','em_andamento','concluido'));

-- -----------------------------------------------------------------------------
-- Dashboard: 'aguardando_pagamento' com rótulo próprio e contado como aceito
-- (mesmas colunas e ordem de 20261124_insights_interativo.sql)
-- -----------------------------------------------------------------------------
create or replace view insights.v_fato_solicitacoes as
select
  sa.idsolicitacao                                               as solicitacao_id,
  coalesce(sa.data_solicitacao::date, sa.data_inicio_prevista)   as data_pedido,
  date_trunc('month', coalesce(sa.data_solicitacao::date,
                               sa.data_inicio_prevista))::date   as mes,
  case sa.status
    when 'pendente'           then 'Pendente'
    when 'aprovado'           then 'Aprovado'
    when 'aguardando_pagamento' then 'Aguardando pagamento'
    when 'aguardando_entrega' then 'Aguardando entrega'
    when 'em_andamento'       then 'Em andamento'
    when 'concluido'          then 'Concluído'
    when 'rejeitado'          then 'Rejeitado'
    when 'cancelado'          then 'Cancelado'
    else 'Sem status'
  end                                                            as status,
  case
    when sa.status in ('aprovado','aguardando_pagamento','aguardando_entrega','em_andamento','concluido') then 'Aceito'
    when sa.status = 'rejeitado' then 'Recusado'
    when sa.status = 'cancelado' then 'Cancelado'
    else 'Pendente'
  end                                                            as resultado,
  coalesce(c.nome_categoria, 'Sem categoria')                    as categoria,
  i.nome                                                         as item,
  i.valor_aluguel_diario                                         as diaria,
  greatest(sa.data_fim_prevista - sa.data_inicio_prevista, 1)    as dias,
  sa.valor_total_previsto                                        as valor_pedido,
  case when sa.status = 'concluido' then sa.valor_total_previsto else 0 end as receita,
  1                                                              as solicitacoes,
  case when sa.status in ('aprovado','aguardando_pagamento','aguardando_entrega','em_andamento','concluido')
       then 1 else 0 end                                         as aceitas,
  case when sa.status = 'rejeitado' then 1 else 0 end            as recusadas,
  case when sa.status = 'cancelado' then 1 else 0 end            as canceladas,
  case when sa.status = 'concluido' then 1 else 0 end            as concluidas,
  -- quem pede o aluguel (locatário)
  coalesce(pl.uf, 'Não informado')                               as uf,
  coalesce(pl.grande_regiao, 'Não informado')                    as grande_regiao,
  coalesce(pl.faixa_etaria, 'Não informado')                     as faixa_etaria,
  coalesce(pl.sexo, 'Outro / não informado')                     as sexo,
  -- quem anuncia (locador)
  coalesce(po.uf, 'Não informado')                               as uf_locador
from public.solicitacao_aluguel sa
left join public.item i              on i.iditem = sa.iditem
left join public.categoria c         on c.idcategoria = i.idcategoria
left join insights.v_perfil_usuario pl on pl.id = sa.idlocatario
left join insights.v_perfil_usuario po on po.id = sa.idlocador;

create or replace view insights.v_fato_itens as
with pedidos as (
  select iditem,
         count(*)                                                       as solicitacoes,
         count(*) filter (where status in
           ('aprovado','aguardando_pagamento','aguardando_entrega','em_andamento','concluido'))  as aceitas,
         coalesce(sum(valor_total_previsto) filter (where status = 'concluido'), 0) as receita
  from public.solicitacao_aluguel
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
