-- =====================================================================
-- Épico 11 / Issue #50 - Fonte de dados para o Looker Studio
-- Views AGREGADAS em schema próprio (insights), sem dados pessoais
-- (sem CPF, telefone, e-mail, endereço, nomes ou IDs de usuário).
--
-- REVISAR ANTES DE APLICAR. Ainda NÃO foi executado no banco.
-- Aplicar via SQL Editor do Supabase (ou `supabase db push`).
-- =====================================================================

create schema if not exists insights;

-- Premissa: taxa de comissão da plataforma (ainda não definida no projeto).
-- Para alterar, recrie a view v_kpi_resumo trocando o valor 0.10.

-- ---------------------------------------------------------------------
-- 1) Resumo geral (1 linha) - cartões de KPI
-- ---------------------------------------------------------------------
create or replace view insights.v_kpi_resumo as
with s as (
  select
    count(*)                                                        as total_solicitacoes,
    count(*) filter (where status = 'concluido')                    as concluidas,
    count(*) filter (where status = 'rejeitado')                    as rejeitadas,
    count(*) filter (where status = 'cancelado')                    as canceladas,
    count(*) filter (where status in
      ('aprovado','aguardando_entrega','em_andamento','concluido')) as aprovadas,
    coalesce(sum(valor_total_previsto) filter (where status = 'concluido'), 0)
                                                                    as receita_bruta,
    avg(valor_total_previsto) filter (where status = 'concluido')   as ticket_medio,
    avg(data_fim_prevista - data_inicio_prevista)
      filter (where status = 'concluido')                           as media_dias_aluguel
  from public.solicitacao_aluguel
)
select
  (select count(*) from public.item)                                as itens_anunciados,
  (select count(*) from public.item where disponivel)               as itens_disponiveis,
  (select count(*) from public.users)                               as usuarios_cadastrados,
  s.total_solicitacoes,
  s.concluidas,
  s.rejeitadas,
  s.canceladas,
  round(100.0 * s.aprovadas / nullif(s.aprovadas + s.rejeitadas, 0), 1) as taxa_aprovacao_pct,
  round(100.0 * s.concluidas / nullif(s.total_solicitacoes, 0), 1)      as taxa_conclusao_pct,
  round(s.ticket_medio, 2)                                          as ticket_medio,
  round(s.media_dias_aluguel, 1)                                    as media_dias_aluguel,
  s.receita_bruta,
  round(s.receita_bruta * 0.10, 2)                                  as comissao_potencial
from s;

-- ---------------------------------------------------------------------
-- 2) Aluguéis por status
-- ---------------------------------------------------------------------
create or replace view insights.v_alugueis_por_status as
select
  coalesce(status, 'sem_status')                  as status,
  count(*)                                        as qtd_solicitacoes,
  coalesce(sum(valor_total_previsto), 0)          as valor_total
from public.solicitacao_aluguel
group by 1;

-- ---------------------------------------------------------------------
-- 3) Evolução mensal de solicitações e receita
-- ---------------------------------------------------------------------
create or replace view insights.v_alugueis_por_mes as
select
  date_trunc('month', data_solicitacao)::date                          as mes,
  count(*)                                                             as solicitacoes,
  count(*) filter (where status = 'concluido')                         as concluidas,
  coalesce(sum(valor_total_previsto) filter (where status = 'concluido'), 0)
                                                                       as receita_bruta,
  round(coalesce(sum(valor_total_previsto) filter (where status = 'concluido'), 0) * 0.10, 2)
                                                                       as comissao_potencial
from public.solicitacao_aluguel
where data_solicitacao is not null
group by 1;

-- ---------------------------------------------------------------------
-- 4) Categorias mais procuradas
-- ---------------------------------------------------------------------
create or replace view insights.v_categorias_procuradas as
select
  c.nome_categoria                                         as categoria,
  count(distinct i.iditem)                                 as itens_anunciados,
  count(sa.idsolicitacao)                                  as solicitacoes,
  count(sa.idsolicitacao) filter (where sa.status = 'concluido') as concluidas,
  coalesce(sum(sa.valor_total_previsto) filter (where sa.status = 'concluido'), 0)
                                                           as receita_bruta
from public.categoria c
left join public.item i              on i.idcategoria = c.idcategoria
left join public.solicitacao_aluguel sa on sa.iditem = i.iditem
group by c.nome_categoria;

-- ---------------------------------------------------------------------
-- 5) Crescimento da oferta e da base de usuários por mês
-- ---------------------------------------------------------------------
create or replace view insights.v_crescimento_mensal as
with itens as (
  select date_trunc('month', created_at)::date as mes, count(*) as itens_anunciados
  from public.item where created_at is not null group by 1
), usuarios as (
  select date_trunc('month', created_at)::date as mes, count(*) as novos_usuarios
  from public.users where created_at is not null group by 1
)
select
  coalesce(itens.mes, usuarios.mes)       as mes,
  coalesce(itens.itens_anunciados, 0)     as itens_anunciados,
  coalesce(usuarios.novos_usuarios, 0)    as novos_usuarios
from itens
full outer join usuarios on usuarios.mes = itens.mes;

-- ---------------------------------------------------------------------
-- Usuário somente leitura para o Looker Studio
-- TROQUE a senha abaixo por uma senha forte ANTES de executar.
-- Nunca commite a senha real.
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'looker_reader') then
    create role looker_reader login password 'TROQUE_ESTA_SENHA';
  end if;
end $$;

-- Garante que o usuário não enxerga nada além do schema insights
revoke all on schema public from looker_reader;
revoke all on all tables in schema public from looker_reader;
grant usage on schema insights to looker_reader;
grant select on all tables in schema insights to looker_reader;
alter default privileges in schema insights grant select on tables to looker_reader;

-- Bloqueia acesso das APIs públicas (anon/authenticated) às views
revoke all on schema insights from anon, authenticated;
revoke all on all tables in schema insights from anon, authenticated;
