#!/usr/bin/env python3
"""
Gera AlugApp/supabase/migrations/20261110_insights_comparativo.sql
com tabelas de referencia (dados publicos do IBGE) e views que comparam
o AlugApp com Brasil e Distrito Federal.

Uso:  python AlugApp/scripts/gerar_comparativo_ibge.py
Requer apenas a biblioteca padrao do Python e acesso a internet.

Fontes (API SIDRA / IBGE):
  - Censo Demografico 2022, tabela 9514 (populacao por sexo e idade)
  - PNAD Continua TIC, tabela 7334 (% de uso de internet por faixa etaria)
  - PNAD Continua TIC, tabela 7387 (% de usuarios de internet que usam celular)
"""
import json
import urllib.request
from pathlib import Path

BASE = "https://apisidra.ibge.gov.br/values"
SAIDA = Path(__file__).resolve().parent.parent / "supabase" / "migrations" / "20261110_insights_comparativo.sql"

UF = {11: "RO", 12: "AC", 13: "AM", 14: "RR", 15: "PA", 16: "AP", 17: "TO", 21: "MA", 22: "PI",
      23: "CE", 24: "RN", 25: "PB", 26: "PE", 27: "AL", 28: "SE", 29: "BA", 31: "MG", 32: "ES",
      33: "RJ", 35: "SP", 41: "PR", 42: "SC", 43: "RS", 50: "MS", 51: "MT", 52: "GO", 53: "DF"}

# Faixas comparaveis (o app e 18+; o Censo agrega de 5 em 5 anos, entao 15 a 19 e a menor faixa).
FAIXAS = {
    "15 a 19": [93086],
    "20 a 29": [93087, 93088],
    "30 a 39": [93089, 93090],
    "40 a 49": [93091, 93092],
    "50 a 59": [93093, 93094],
    "60 ou mais": [93095, 93096, 93097, 93098, 49108, 49109, 60040, 60041, 6653],
}
ORDEM = {f: i + 1 for i, f in enumerate(FAIXAS)}


def get(url):
    with urllib.request.urlopen(url, timeout=90) as r:
        dados = json.loads(r.read().decode("utf-8"))
    return dados[1:]  # remove cabecalho


def regiao(nome):
    return "Brasil" if nome == "Brasil" else "DF"


def main():
    # ---------- Censo 2022: populacao por faixa e sexo (Brasil e DF) ----------
    ids = ",".join(str(i) for v in FAIXAS.values() for i in v)
    url = f"{BASE}/t/9514/n1/all/n3/53/v/93/p/2022/c2/4,5/c287/{ids}/c286/113635?formato=json"
    pop = {}
    for r in get(url):
        reg, sexo, idade = regiao(r["D1N"]), r["D4N"], int(r["D5C"])
        faixa = next(f for f, v in FAIXAS.items() if idade in v)
        pop[(reg, faixa, sexo)] = pop.get((reg, faixa, sexo), 0) + int(r["V"])

    # ---------- Censo 2022: populacao por UF ----------
    url = f"{BASE}/t/9514/n3/all/v/93/p/2022/c2/6794/c287/100362/c286/113635?formato=json"
    pop_uf = {UF[int(r["D1C"])]: (r["D1N"], int(r["V"])) for r in get(url)}

    # ---------- PNAD TIC: % de uso de internet por faixa etaria ----------
    url = f"{BASE}/t/7334/n1/all/n3/53/v/10659/p/last/c58/95253,104869,1144,1145,3299,3300,3301,3302?formato=json"
    tic = {}
    ano_tic = None
    for r in get(url):
        reg, g, ano_tic = regiao(r["D1N"]), r["D4N"], r["D3N"]
        tic[(reg, g)] = float(r["V"])
    internet = []
    for reg in ("Brasil", "DF"):
        internet.append((reg, "Total", tic[(reg, "Total")]))
        internet.append((reg, "15 a 19", tic[(reg, "14 a 19 anos")]))  # aproximacao: PNAD usa 14 a 19
        # 20 a 29: media simples de 20-24 e 25-29 (a PNAD nao publica 20-29 junto)
        internet.append((reg, "20 a 29", round((tic[(reg, "20 a 24 anos")] + tic[(reg, "25 a 29 anos")]) / 2, 1)))
        internet.append((reg, "30 a 39", tic[(reg, "30 a 39 anos")]))
        internet.append((reg, "40 a 49", tic[(reg, "40 a 49 anos")]))
        internet.append((reg, "50 a 59", tic[(reg, "50 a 59 anos")]))
        internet.append((reg, "60 ou mais", tic[(reg, "60 anos ou mais")]))

    # ---------- PNAD TIC: % dos usuarios de internet que usam celular ----------
    url = f"{BASE}/t/7387/n1/all/n3/53/v/5000/p/last/c680/33224?formato=json"
    celular = [(regiao(r["D1N"]), float(r["V"])) for r in get(url)]

    # ---------- Monta o SQL ----------
    L = []
    L.append("-- =====================================================================")
    L.append("-- ARQUIVO GERADO por AlugApp/scripts/gerar_comparativo_ibge.py - nao edite a mao.")
    L.append("-- Epico 11 - comparativo AlugApp x dados publicos (Brasil e DF).")
    L.append("-- Depende de 20261109_insights_views.sql (schema insights e role looker_reader).")
    L.append("-- REVISAR ANTES DE APLICAR. Ainda NAO foi executado no banco.")
    L.append("-- =====================================================================")
    L.append("")
    L.append("create schema if not exists insights;")
    L.append("")
    L.append("drop table if exists insights.ref_populacao_faixa, insights.ref_populacao_uf,")
    L.append("  insights.ref_internet, insights.ref_celular, insights.ref_fontes cascade;")
    L.append("")
    L.append("create table insights.ref_populacao_faixa (regiao text, faixa text, ordem int, sexo text, populacao bigint);")
    vals = [f"('{r}','{f}',{ORDEM[f]},'{s}',{n})" for (r, f, s), n in sorted(pop.items())]
    L.append("insert into insights.ref_populacao_faixa values\n  " + ",\n  ".join(vals) + ";")
    L.append("")
    L.append("create table insights.ref_populacao_uf (uf text primary key, nome text, populacao bigint);")
    vals = [f"('{u}','{n}',{p})" for u, (n, p) in sorted(pop_uf.items())]
    L.append("insert into insights.ref_populacao_uf values\n  " + ",\n  ".join(vals) + ";")
    L.append("")
    L.append("create table insights.ref_internet (regiao text, faixa text, pct_internet numeric);")
    vals = [f"('{r}','{f}',{p})" for r, f, p in internet]
    L.append("insert into insights.ref_internet values\n  " + ",\n  ".join(vals) + ";")
    L.append("")
    L.append("create table insights.ref_celular (regiao text, pct_celular numeric);")
    vals = [f"('{r}',{p})" for r, p in celular]
    L.append("insert into insights.ref_celular values\n  " + ",\n  ".join(vals) + ";")
    L.append("")
    L.append("create table insights.ref_fontes (indicador text, fonte text, ano text);")
    L.append("insert into insights.ref_fontes values")
    L.append("  ('Populacao por faixa etaria, sexo e UF','IBGE - Censo Demografico 2022 (SIDRA, tabela 9514)','2022'),")
    L.append(f"  ('Uso de internet por faixa etaria','IBGE - PNAD Continua TIC (SIDRA, tabela 7334)','{ano_tic}'),")
    L.append(f"  ('Uso de celular entre usuarios de internet','IBGE - PNAD Continua TIC (SIDRA, tabela 7387)','{ano_tic}');")
    L.append("")
    L.append(VIEWS)
    SAIDA.parent.mkdir(parents=True, exist_ok=True)
    SAIDA.write_text("\n".join(L), encoding="utf-8")
    print(f"Gerado: {SAIDA}")
    print(f"PNAD TIC ano de referencia: {ano_tic}")


VIEWS = r"""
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
"""

if __name__ == "__main__":
    main()
