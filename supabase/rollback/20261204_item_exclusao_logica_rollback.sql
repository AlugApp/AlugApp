-- Desfaz 20261204_item_exclusao_logica.sql.
-- Antes de rodar, volte o app para a versão anterior: as telas novas filtram
-- item.excluido_em e quebram sem a coluna.
-- Os anúncios removidos voltam a aparecer em Meus Anúncios. Na busca continuam
-- escondidos enquanto disponivel = false.
begin;

drop trigger if exists trg_solicitacao_00_item_removido on public.solicitacao_aluguel;
drop function if exists public.fn_solicitacao_item_removido();

drop trigger if exists trg_item_exclusao_logica on public.item;
drop function if exists public.fn_item_exclusao_logica();

-- insights.v_fato_itens como em 20261201_status_aguardando_devolucao.sql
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

alter table public.item drop column if exists excluido_em;

-- Políticas de exclusão como em 20261112_rls_seguranca.sql
drop policy if exists solicitacao_delete_locador on public.solicitacao_aluguel;
create policy solicitacao_delete_locador on public.solicitacao_aluguel
  for delete to authenticated using (idlocador = (select public.meu_usuario_id()));

drop policy if exists mensagem_delete_participante on public.mensagem;
create policy mensagem_delete_participante on public.mensagem
  for delete to authenticated
  using (exists (select 1 from public.solicitacao_aluguel s
                 where s.idsolicitacao = mensagem.idsolicitacao
                   and (s.idlocador = (select public.meu_usuario_id())
                        or s.idlocatario = (select public.meu_usuario_id()))));

commit;
