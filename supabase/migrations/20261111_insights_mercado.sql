-- =====================================================================
-- ARQUIVO GERADO por AlugApp/scripts/gerar_insights_mercado.mjs - não edite à mão.
-- Épico 11 - comparação dos dados do AlugApp com dados públicos do IBGE:
--   categorias do app x gasto das famílias (POF) x preço de compra (IPCA)
--   usuários de 18 a 24 anos do app x população e universitários (Censo 2022)
-- Depende de 20261109_insights_views.sql e 20261110_insights_comparativo.sql.
-- Não expõe dados pessoais: as views só trazem contagens e médias.
-- =====================================================================

create schema if not exists insights;

drop table if exists insights.ref_pof_categoria, insights.ref_ipca_categoria, insights.ref_jovens cascade;

create table insights.ref_pof_categoria (categoria text, tipo_despesa_pof text, despesa_mensal numeric, pct_do_consumo numeric);
insert into insights.ref_pof_categoria values
  ('Ferramentas','Manutenção do lar',122.94,3.27),
  ('Esportes','Recreações e esportes',21.55,0.57),
  ('Eletrônicos','Celular e acessórios',39.72,1.06),
  ('Eletrônicos','Eletrodomésticos',62.19,1.65),
  ('Móveis','Mobiliários e artigos do lar',67.03,1.78);

create table insights.ref_ipca_categoria (categoria text, item_ipca text, alta_desde_2020_pct numeric, variacao_12m_pct numeric, mes_referencia date);
insert into insights.ref_ipca_categoria values
  ('Ferramentas','Reparos (ferragens, material elétrico e hidráulico)',45.7,5.7,'2026-09-01'),
  ('Esportes','Recreação (inclui bicicleta e instrumentos)',40.1,2.6,'2026-09-01'),
  ('Eletrônicos','Aparelhos eletroeletrônicos',23.6,2.1,'2026-09-01'),
  ('Móveis','Móveis e utensílios',37.9,1.3,'2026-09-01');

create table insights.ref_jovens (regiao text, pct_18_24_entre_adultos numeric, pct_18_24_na_graduacao numeric);
insert into insights.ref_jovens values
  ('Brasil',13.8,14.8),
  ('DF',14.5,24.8);

-- ---------------------------------------------------------------------
-- Categorias: oferta e procura no AlugApp x gasto das famílias x preço de compra
-- diarias_equivalentes = quantas diárias do AlugApp cabem no gasto mensal médio
-- de uma família brasileira com essa categoria (POF).
-- ---------------------------------------------------------------------
create or replace view insights.v_comp_categoria as
with itens as (
  select c.nome_categoria as categoria,
         count(i.iditem) as itens_anunciados,
         round(avg(i.valor_aluguel_diario), 2) as diaria_media
  from public.categoria c
  left join public.item i on i.idcategoria = c.idcategoria
  group by 1
), pedidos as (
  select c.nome_categoria as categoria, count(sa.idsolicitacao) as solicitacoes
  from public.categoria c
  left join public.item i on i.idcategoria = c.idcategoria
  left join public.solicitacao_aluguel sa on sa.iditem = i.iditem
  group by 1
), pof as (
  select categoria, sum(despesa_mensal) as gasto_mensal_familia
  from insights.ref_pof_categoria group by 1
), tot as (
  select (select sum(itens_anunciados) from itens) as ti,
         (select sum(solicitacoes) from pedidos) as ts,
         (select sum(gasto_mensal_familia) from pof) as tg
)
select
  itens.categoria,
  itens.itens_anunciados,
  round(100.0 * itens.itens_anunciados / nullif(tot.ti, 0), 1)       as pct_itens_app,
  pedidos.solicitacoes,
  round(100.0 * pedidos.solicitacoes / nullif(tot.ts, 0), 1)         as pct_solicitacoes_app,
  itens.diaria_media,
  pof.gasto_mensal_familia,
  round(100.0 * pof.gasto_mensal_familia / nullif(tot.tg, 0), 1)     as pct_gasto_familias,
  round(pof.gasto_mensal_familia / nullif(itens.diaria_media, 0), 1) as diarias_equivalentes,
  ipca.item_ipca,
  ipca.alta_desde_2020_pct,
  ipca.variacao_12m_pct
from itens
join pedidos using (categoria)
cross join tot
left join pof using (categoria)
left join insights.ref_ipca_categoria ipca using (categoria);

-- ---------------------------------------------------------------------
-- Jovens: % de usuários do app com 18 a 24 anos x % na população adulta
-- (Censo 2022) e % dos jovens dessa idade que estão na graduação.
-- Datas de nascimento fora de 18 a 110 anos (cadastros de teste) são ignoradas.
-- ---------------------------------------------------------------------
create or replace view insights.v_comp_jovens as
with app as (
  select
    count(*) filter (where extract(year from age("birthDate")) between 18 and 24)  as jovens,
    count(*) filter (where extract(year from age("birthDate")) between 18 and 110) as adultos
  from public.users
)
select
  r.regiao,
  round(100.0 * app.jovens / nullif(app.adultos, 0), 1) as pct_18_24_usuarios_app,
  r.pct_18_24_entre_adultos                              as pct_18_24_populacao,
  r.pct_18_24_na_graduacao
from insights.ref_jovens r
cross join app;

insert into insights.ref_fontes
select * from (values
  ('Gasto mensal das famílias por tipo de despesa', 'IBGE - POF 2017-2018 (SIDRA, tabela 6715)', '2018'),
  ('Preço de compra por grupo do IPCA', 'IBGE - IPCA (SIDRA, tabela 7060)', '2026-09'),
  ('Frequência ao ensino superior de 18 a 24 anos', 'IBGE - Censo Demográfico 2022 (SIDRA, tabelas 10059 e 9514)', '2022')
) v(indicador, fonte, ano)
where not exists (select 1 from insights.ref_fontes f where f.indicador = v.indicador);

-- Acesso somente leitura para o Looker Studio (role criada em 20261109_insights_views.sql)
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'looker_reader') then
    grant select on all tables in schema insights to looker_reader;
  end if;
end $$;
revoke all on all tables in schema insights from anon, authenticated;
