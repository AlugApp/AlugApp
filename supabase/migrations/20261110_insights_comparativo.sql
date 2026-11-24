-- =====================================================================
-- ARQUIVO GERADO por AlugApp/scripts/gerar_comparativo_ibge.py - nao edite a mao.
-- Epico 11 - comparativo AlugApp x dados publicos (Brasil e DF).
-- Depende de 20261109_insights_views.sql (schema insights e role looker_reader).
-- REVISAR ANTES DE APLICAR. Ainda NAO foi executado no banco.
-- =====================================================================

create schema if not exists insights;

drop table if exists insights.ref_populacao_faixa, insights.ref_populacao_uf,
  insights.ref_internet, insights.ref_celular, insights.ref_fontes cascade;

create table insights.ref_populacao_faixa (regiao text, faixa text, ordem int, sexo text, populacao bigint);
insert into insights.ref_populacao_faixa values
  ('Brasil','15 a 19',1,'Homens',7317515),
  ('Brasil','15 a 19',1,'Mulheres',7058427),
  ('Brasil','20 a 29',2,'Homens',15394764),
  ('Brasil','20 a 29',2,'Mulheres',15541422),
  ('Brasil','30 a 39',3,'Homens',15364618),
  ('Brasil','30 a 39',3,'Mulheres',16281290),
  ('Brasil','40 a 49',4,'Homens',14330168),
  ('Brasil','40 a 49',4,'Mulheres',15382114),
  ('Brasil','50 a 59',5,'Homens',11433896),
  ('Brasil','50 a 59',5,'Mulheres',12733791),
  ('Brasil','60 ou mais',6,'Homens',14225753),
  ('Brasil','60 ou mais',6,'Mulheres',17887737),
  ('DF','15 a 19',1,'Homens',105447),
  ('DF','15 a 19',1,'Mulheres',103099),
  ('DF','20 a 29',2,'Homens',225956),
  ('DF','20 a 29',2,'Mulheres',226172),
  ('DF','30 a 39',3,'Homens',220011),
  ('DF','30 a 39',3,'Mulheres',242472),
  ('DF','40 a 49',4,'Homens',214729),
  ('DF','40 a 49',4,'Mulheres',248700),
  ('DF','50 a 59',5,'Homens',152146),
  ('DF','50 a 59',5,'Mulheres',179326),
  ('DF','60 ou mais',6,'Homens',152727),
  ('DF','60 ou mais',6,'Mulheres',212363);

create table insights.ref_populacao_uf (uf text primary key, nome text, populacao bigint);
insert into insights.ref_populacao_uf values
  ('AC','Acre',830018),
  ('AL','Alagoas',3127683),
  ('AM','Amazonas',3941613),
  ('AP','Amapá',733759),
  ('BA','Bahia',14141626),
  ('CE','Ceará',8794957),
  ('DF','Distrito Federal',2817381),
  ('ES','Espírito Santo',3833712),
  ('GO','Goiás',7056495),
  ('MA','Maranhão',6776699),
  ('MG','Minas Gerais',20539989),
  ('MS','Mato Grosso do Sul',2757013),
  ('MT','Mato Grosso',3658649),
  ('PA','Pará',8120131),
  ('PB','Paraíba',3974687),
  ('PE','Pernambuco',9058931),
  ('PI','Piauí',3271199),
  ('PR','Paraná',11444380),
  ('RJ','Rio de Janeiro',16055174),
  ('RN','Rio Grande do Norte',3302729),
  ('RO','Rondônia',1581196),
  ('RR','Roraima',636707),
  ('RS','Rio Grande do Sul',10882965),
  ('SC','Santa Catarina',7610361),
  ('SE','Sergipe',2210004),
  ('SP','São Paulo',44411238),
  ('TO','Tocantins',1511460);

create table insights.ref_internet (regiao text, faixa text, pct_internet numeric);
insert into insights.ref_internet values
  ('Brasil','Total',90.5),
  ('Brasil','15 a 19',94.8),
  ('Brasil','20 a 29',96.7),
  ('Brasil','30 a 39',96.3),
  ('Brasil','40 a 49',95.2),
  ('Brasil','50 a 59',91.8),
  ('Brasil','60 ou mais',74.5),
  ('DF','Total',96.8),
  ('DF','15 a 19',98.6),
  ('DF','20 a 29',99.1),
  ('DF','30 a 39',99.2),
  ('DF','40 a 49',99.1),
  ('DF','50 a 59',98.0),
  ('DF','60 ou mais',88.3);

create table insights.ref_celular (regiao text, pct_celular numeric);
insert into insights.ref_celular values
  ('Brasil',98.7),
  ('DF',99.0);

create table insights.ref_fontes (indicador text, fonte text, ano text);
insert into insights.ref_fontes values
  ('Populacao por faixa etaria, sexo e UF','IBGE - Censo Demografico 2022 (SIDRA, tabela 9514)','2022'),
  ('Uso de internet por faixa etaria','IBGE - PNAD Continua TIC (SIDRA, tabela 7334)','2025'),
  ('Uso de celular entre usuarios de internet','IBGE - PNAD Continua TIC (SIDRA, tabela 7387)','2025');


-- ---------------------------------------------------------------------
-- Base de usuarios do app com faixa etaria validada (15 a 110 anos).
-- Datas de nascimento fora desse intervalo (cadastros de teste) sao ignoradas.
-- ---------------------------------------------------------------------
create or replace view insights.v_comp_faixa_etaria as
with app as (
  select
    estado,
    case
      when extract(year from age("birthDate")) between 15 and 19 then '15 a 19'
      when extract(year from age("birthDate")) between 20 and 29 then '20 a 29'
      when extract(year from age("birthDate")) between 30 and 39 then '30 a 39'
      when extract(year from age("birthDate")) between 40 and 49 then '40 a 49'
      when extract(year from age("birthDate")) between 50 and 59 then '50 a 59'
      when extract(year from age("birthDate")) between 60 and 110 then '60 ou mais'
    end as faixa
  from public.users
  where "birthDate" is not null
), app_regiao as (
  select 'Brasil'::text as regiao, faixa from app where faixa is not null
  union all
  select 'DF', faixa from app where faixa is not null and estado = 'DF'
), app_cnt as (
  select regiao, faixa, count(*) as n from app_regiao group by 1, 2
), app_tot as (
  select regiao, sum(n) as tot from app_cnt group by 1
), pop as (
  select regiao, faixa, min(ordem) as ordem, sum(populacao) as populacao
  from insights.ref_populacao_faixa group by 1, 2
), pop_tot as (
  select regiao, sum(populacao) as tot from pop group by 1
)
select
  p.regiao,
  p.faixa,
  p.ordem,
  coalesce(a.n, 0)                                                  as usuarios_app,
  round(100.0 * coalesce(a.n, 0) / nullif(t.tot, 0), 1)             as pct_usuarios_app,
  round(100.0 * p.populacao / pt.tot, 1)                            as pct_populacao,
  i.pct_internet                                                    as pct_usa_internet
from pop p
join pop_tot pt on pt.regiao = p.regiao
left join app_cnt a on a.regiao = p.regiao and a.faixa = p.faixa
left join app_tot t on t.regiao = p.regiao
left join insights.ref_internet i on i.regiao = p.regiao and i.faixa = p.faixa;

-- ---------------------------------------------------------------------
-- Sexo: app x populacao de 15 anos ou mais
-- ---------------------------------------------------------------------
create or replace view insights.v_comp_sexo as
with app as (
  select
    estado,
    case lower(coalesce(gender, ''))
      when 'male'   then 'Homens'
      when 'female' then 'Mulheres'
      else 'Outro / não informado'
    end as sexo
  from public.users
), app_regiao as (
  select 'Brasil'::text as regiao, sexo from app
  union all
  select 'DF', sexo from app where estado = 'DF'
), app_cnt as (
  select regiao, sexo, count(*) as n from app_regiao group by 1, 2
), app_tot as (
  select regiao, sum(n) as tot from app_cnt group by 1
), pop as (
  select regiao, sexo, sum(populacao) as populacao from insights.ref_populacao_faixa group by 1, 2
), pop_tot as (
  select regiao, sum(populacao) as tot from pop group by 1
), chaves as (
  select regiao, sexo from pop
  union
  select regiao, sexo from app_cnt
)
select
  k.regiao,
  k.sexo,
  coalesce(a.n, 0)                                                as usuarios_app,
  round(100.0 * coalesce(a.n, 0) / nullif(t.tot, 0), 1)           as pct_usuarios_app,
  round(100.0 * p.populacao / nullif(pt.tot, 0), 1)               as pct_populacao
from chaves k
left join app_cnt a  on a.regiao = k.regiao and a.sexo = k.sexo
left join app_tot t  on t.regiao = k.regiao
left join pop p      on p.regiao = k.regiao and p.sexo = k.sexo
left join pop_tot pt on pt.regiao = k.regiao;

-- ---------------------------------------------------------------------
-- Distribuicao geografica: usuarios do app x populacao por UF
-- ---------------------------------------------------------------------
create or replace view insights.v_comp_uf as
with app as (
  select upper(estado) as uf, count(*) as n
  from public.users where estado is not null group by 1
), tot as (
  select sum(n) as tot from app
), pop_tot as (
  select sum(populacao) as tot from insights.ref_populacao_uf
)
select
  u.uf,
  u.nome                                                          as unidade_federacao,
  coalesce(a.n, 0)                                                as usuarios_app,
  round(100.0 * coalesce(a.n, 0) / nullif(t.tot, 0), 1)           as pct_usuarios_app,
  u.populacao,
  round(100.0 * u.populacao / pt.tot, 2)                          as pct_populacao
from insights.ref_populacao_uf u
cross join tot t
cross join pop_tot pt
left join app a on a.uf = u.uf;

-- ---------------------------------------------------------------------
-- Alcance de mercado: Brasil x DF
-- ---------------------------------------------------------------------
create or replace view insights.v_comp_alcance_digital as
with app as (
  select 'Brasil'::text as regiao, count(*) as usuarios from public.users
  union all
  select 'DF', count(*) from public.users where estado = 'DF'
), pop as (
  select 'Brasil'::text as regiao, sum(populacao) as populacao from insights.ref_populacao_uf
  union all
  select 'DF', populacao from insights.ref_populacao_uf where uf = 'DF'
)
select
  p.regiao,
  p.populacao                                                     as populacao_2022,
  a.usuarios                                                      as usuarios_app,
  round(100000.0 * a.usuarios / p.populacao, 3)                   as usuarios_por_100mil_hab,
  (select pct_internet from insights.ref_internet i
     where i.regiao = p.regiao and i.faixa = 'Total')             as pct_usa_internet,
  (select pct_celular from insights.ref_celular c
     where c.regiao = p.regiao)                                   as pct_internet_via_celular
from pop p
join app a on a.regiao = p.regiao;

-- ---------------------------------------------------------------------
-- Permissoes (mesma regra da migration anterior: so leitura para o Looker)
-- ---------------------------------------------------------------------
grant select on all tables in schema insights to looker_reader;
revoke all on all tables in schema insights from anon, authenticated;
