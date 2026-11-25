-- =============================================================================
-- Épico 11 — Dashboard interativo (retorno do professor em 24/11/2026:
-- "o dashboard está estático, sem filtros, interações e correlações").
-- =============================================================================
-- As views anteriores entregam totais já agregados (1 linha por categoria,
-- 1 linha por status...), o que impede filtros e filtragem cruzada no Data
-- Studio. Estas views são "fatos" em grão fino (1 linha por solicitação e por
-- anúncio; usuários agregados por mês/UF/faixa/sexo) e usam os MESMOS nomes
-- de campo em todas as fontes — categoria, uf, grande_regiao, faixa_etaria,
-- sexo, status, mes — para que um único controle de filtro e o clique num
-- gráfico filtrem gráficos de fontes diferentes.
--
-- Sem dados pessoais: nada de nome, e-mail, CPF, telefone, endereço ou id de
-- usuário. Do usuário ficam só UF, grande região, faixa etária e sexo.
-- Idempotente.
-- =============================================================================

create schema if not exists insights;

-- -----------------------------------------------------------------------------
-- UF -> grande região (IBGE)
-- -----------------------------------------------------------------------------
create table if not exists insights.ref_uf_regiao (
  uf            text primary key,
  grande_regiao text not null
);
insert into insights.ref_uf_regiao (uf, grande_regiao) values
  ('AC','Norte'),('AM','Norte'),('AP','Norte'),('PA','Norte'),('RO','Norte'),('RR','Norte'),('TO','Norte'),
  ('AL','Nordeste'),('BA','Nordeste'),('CE','Nordeste'),('MA','Nordeste'),('PB','Nordeste'),
  ('PE','Nordeste'),('PI','Nordeste'),('RN','Nordeste'),('SE','Nordeste'),
  ('DF','Centro-Oeste'),('GO','Centro-Oeste'),('MS','Centro-Oeste'),('MT','Centro-Oeste'),
  ('ES','Sudeste'),('MG','Sudeste'),('RJ','Sudeste'),('SP','Sudeste'),
  ('PR','Sul'),('RS','Sul'),('SC','Sul')
on conflict (uf) do nothing;

-- -----------------------------------------------------------------------------
-- Perfil demográfico do usuário (mesmas faixas e rótulos de v_comp_faixa_etaria
-- e v_comp_sexo, para os filtros casarem com o Censo)
-- -----------------------------------------------------------------------------
create or replace view insights.v_perfil_usuario as
select
  u.id,
  u.auth_id,
  upper(u.estado)                                   as uf,
  r.grande_regiao,
  case
    when extract(year from age(u."birthDate")) between 15 and 19 then '15 a 19'
    when extract(year from age(u."birthDate")) between 20 and 29 then '20 a 29'
    when extract(year from age(u."birthDate")) between 30 and 39 then '30 a 39'
    when extract(year from age(u."birthDate")) between 40 and 49 then '40 a 49'
    when extract(year from age(u."birthDate")) between 50 and 59 then '50 a 59'
    when extract(year from age(u."birthDate")) between 60 and 110 then '60 ou mais'
    else 'Não informado'
  end                                               as faixa_etaria,
  case lower(coalesce(u.gender, ''))
    when 'male'   then 'Homens'
    when 'female' then 'Mulheres'
    else 'Outro / não informado'
  end                                               as sexo,
  u.created_at
from public.users u
left join insights.ref_uf_regiao r on r.uf = upper(u.estado);
-- Uso interno das views abaixo (contém id/auth_id): não é lida pelo Data Studio.
revoke all on insights.v_perfil_usuario from public;

-- -----------------------------------------------------------------------------
-- 1) Fato: uma linha por solicitação de aluguel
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
    when 'aguardando_entrega' then 'Aguardando entrega'
    when 'em_andamento'       then 'Em andamento'
    when 'concluido'          then 'Concluído'
    when 'rejeitado'          then 'Rejeitado'
    when 'cancelado'          then 'Cancelado'
    else 'Sem status'
  end                                                            as status,
  case
    when sa.status in ('aprovado','aguardando_entrega','em_andamento','concluido') then 'Aceito'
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
  case when sa.status in ('aprovado','aguardando_entrega','em_andamento','concluido')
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

-- -----------------------------------------------------------------------------
-- 2) Fato: uma linha por anúncio, com a procura que ele teve e o contexto de
--    mercado da categoria (POF e IPCA) — base dos gráficos de correlação
-- -----------------------------------------------------------------------------
create or replace view insights.v_fato_itens as
with pedidos as (
  select iditem,
         count(*)                                                       as solicitacoes,
         count(*) filter (where status in
           ('aprovado','aguardando_entrega','em_andamento','concluido'))  as aceitas,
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

-- -----------------------------------------------------------------------------
-- 3) Fato: usuários agregados por mês de cadastro, UF, faixa etária e sexo
--    (agregado para não expor linhas individuais)
-- -----------------------------------------------------------------------------
create or replace view insights.v_fato_usuarios as
select
  date_trunc('month', p.created_at)::date                        as mes,
  coalesce(p.uf, 'Não informado')                                as uf,
  coalesce(p.grande_regiao, 'Não informado')                     as grande_regiao,
  p.faixa_etaria,
  p.sexo,
  count(*)                                                       as usuarios,
  count(*) filter (where exists (select 1 from public.item i where i.idlocador = p.auth_id))
                                                                 as anunciantes,
  count(*) filter (where exists (select 1 from public.solicitacao_aluguel s where s.idlocatario = p.id))
                                                                 as locatarios
from insights.v_perfil_usuario p
group by 1, 2, 3, 4, 5;

-- -----------------------------------------------------------------------------
-- Acesso: somente leitura para o Data Studio; nada para o app
-- -----------------------------------------------------------------------------
revoke all on all tables in schema insights from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'looker_reader') then
    grant usage on schema insights to looker_reader;
    grant select on insights.v_fato_solicitacoes, insights.v_fato_itens,
                    insights.v_fato_usuarios, insights.ref_uf_regiao to looker_reader;
    revoke all on insights.v_perfil_usuario from looker_reader;
  end if;
end $$;
