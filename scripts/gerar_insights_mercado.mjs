#!/usr/bin/env node
/**
 * Gera os dados públicos usados no relatório "AlugApp - Insights de Mercado" (Data Studio),
 * para comparar os dados do próprio AlugApp com referências oficiais.
 *
 * Uso:   node AlugApp/scripts/gerar_insights_mercado.mjs
 * Saída:
 *  - AlugApp/insights/dados/*.csv                          (UTF-8, vírgula, decimal com ponto)
 *  - AlugApp/supabase/migrations/20261111_insights_mercado.sql
 *      tabelas ref_* com os dados públicos + views que cruzam com o banco do AlugApp
 *      (depende de 20261109_insights_views.sql e 20261110_insights_comparativo.sql)
 *
 * Fontes (IBGE / SIDRA, https://apisidra.ibge.gov.br):
 *   7060  IPCA por grupo, item e subitem (a partir de jan/2020)       -> preço de compra
 *   6715  POF 2017-2018: despesa média mensal familiar por tipo         -> gasto das famílias
 *   9923  Censo 2022: população urbana e rural                          -> proximidade
 *   9928  Censo 2022: domicílios por tipo e condição de ocupação        -> espaço e moradia
 *   9514  Censo 2022: população por idade                               -> perfil etário
 *   10059 Censo 2022: pessoas de 18+ que frequentavam ensino superior   -> universitários
 *   7334  PNAD Contínua TIC: % que usou internet, por faixa etária      -> potencial digital
 *   7387  PNAD Contínua TIC: % dos internautas que usam celular
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA = join(RAIZ, 'insights', 'dados');
const SQL = join(RAIZ, 'supabase', 'migrations', '20261111_insights_mercado.sql');
const SIDRA = 'https://apisidra.ibge.gov.br/values';

const UF = {
  11: ['RO', 'Rondônia'], 12: ['AC', 'Acre'], 13: ['AM', 'Amazonas'], 14: ['RR', 'Roraima'],
  15: ['PA', 'Pará'], 16: ['AP', 'Amapá'], 17: ['TO', 'Tocantins'], 21: ['MA', 'Maranhão'],
  22: ['PI', 'Piauí'], 23: ['CE', 'Ceará'], 24: ['RN', 'Rio Grande do Norte'], 25: ['PB', 'Paraíba'],
  26: ['PE', 'Pernambuco'], 27: ['AL', 'Alagoas'], 28: ['SE', 'Sergipe'], 29: ['BA', 'Bahia'],
  31: ['MG', 'Minas Gerais'], 32: ['ES', 'Espírito Santo'], 33: ['RJ', 'Rio de Janeiro'],
  35: ['SP', 'São Paulo'], 41: ['PR', 'Paraná'], 42: ['SC', 'Santa Catarina'],
  43: ['RS', 'Rio Grande do Sul'], 50: ['MS', 'Mato Grosso do Sul'], 51: ['MT', 'Mato Grosso'],
  52: ['GO', 'Goiás'], 53: ['DF', 'Distrito Federal'],
};

/**
 * Ligação entre as categorias do AlugApp (tabela public.categoria) e as categorias públicas.
 * "Outros" fica sem equivalente: não há um item do IPCA ou da POF que represente essa categoria.
 */
const MAPA = {
  Ferramentas: { pof: { 8024: 'Manutenção do lar' }, ipca: { 7454: 'Reparos (ferragens, material elétrico e hidráulico)' } },
  Esportes: { pof: { 8016: 'Recreações e esportes' }, ipca: { 7730: 'Recreação (inclui bicicleta e instrumentos)' } },
  'Eletrônicos': { pof: { 111442: 'Eletrodomésticos', 103594: 'Celular e acessórios' }, ipca: { 7521: 'Aparelhos eletroeletrônicos' } },
  'Móveis': { pof: { 8026: 'Mobiliários e artigos do lar' }, ipca: { 7487: 'Móveis e utensílios' } },
};

// Itens do IPCA mostrados no gráfico de evolução de preços (inclui os do MAPA)
const IPCA_SERIE = {
  7169: 'IPCA geral',
  7454: 'Reparos (ferramentas)',
  7730: 'Recreação (esportes)',
  7521: 'Eletroeletrônicos',
  7487: 'Móveis e utensílios',
  7736: 'Bicicleta',
  47640: 'Videogame',
};

// ---------------------------------------------------------------- utilitários
async function getJson(url, tentativas = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i >= tentativas) throw new Error(`Falha ao consultar ${url}: ${e.message}`);
      await new Promise((ok) => setTimeout(ok, 2000 * i));
    }
  }
}

/** Consulta o SIDRA. Linhas: D1 = território, D2 = variável, D3 = período, D4+ = classificações. */
async function sidra(caminho) {
  const dados = await getJson(`${SIDRA}${caminho}?formato=json`);
  return dados.slice(1).map((r) => ({ ...r, valor: Number(r.V) })).filter((r) => Number.isFinite(r.valor));
}

const regiao = (r) => (r.D1N === 'Brasil' ? 'Brasil' : (UF[Number(r.D1C)]?.[1] ?? r.D1N));
const sigla = (r) => (r.D1N === 'Brasil' ? 'BR' : UF[Number(r.D1C)][0]);
const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;
const fmt = (n, casas = 1) => n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

function csv(linhas) {
  const cols = Object.keys(linhas[0]);
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [cols.join(','), ...linhas.map((l) => cols.map((c) => esc(l[c])).join(','))].join('\n') + '\n';
}

async function salvar(nome, linhas) {
  await writeFile(join(SAIDA, nome), csv(linhas), 'utf8');
  console.log(`  ${nome.padEnd(34)} ${linhas.length} linhas`);
}

// ---------------------------------------------------------------- 1. IPCA (preço de comprar)
async function ipca() {
  const cods = [...new Set([...Object.keys(IPCA_SERIE), ...Object.values(MAPA).flatMap((m) => Object.keys(m.ipca))])];
  const linhas = await sidra(`/t/7060/n1/all/v/63/p/all/c315/${cods.join(',')}`);
  const porCod = {};
  for (const r of linhas) (porCod[r.D4C] ??= []).push({ mes: r.D3C, v: r.valor });
  const hist = {};
  for (const [cod, pts] of Object.entries(porCod)) {
    let idx = 100;
    hist[cod] = pts.sort((a, b) => a.mes.localeCompare(b.mes)).map((p) => ({ mes: p.mes, idx: (idx *= 1 + p.v / 100) }));
  }
  const resumo = (cod) => {
    const h = hist[cod];
    const ult = h.at(-1);
    return {
      alta_desde_2020_pct: r1(ult.idx - 100),
      variacao_12m_pct: r1((ult.idx / h.at(-13).idx - 1) * 100),
      mes_referencia: `${ult.mes.slice(0, 4)}-${ult.mes.slice(4)}-01`,
    };
  };
  const serie = [];
  for (const [cod, nome] of Object.entries(IPCA_SERIE)) {
    for (const h of hist[cod]) {
      serie.push({ mes: `${h.mes.slice(0, 4)}-${h.mes.slice(4)}-01`, categoria: nome, indice_base_100: r2(h.idx) });
    }
  }
  await salvar('01_ipca_precos_serie.csv', serie);
  const porCategoria = Object.entries(MAPA).map(([cat, m]) => {
    const [cod, nome] = Object.entries(m.ipca)[0];
    return { categoria: cat, item_ipca: nome, ...resumo(cod) };
  });
  return { porCategoria, geral: resumo('7169') };
}

// ---------------------------------------------------------------- 2. POF (gasto das famílias)
async function pof() {
  const cods = [...Object.values(MAPA).flatMap((m) => Object.keys(m.pof)), '103538'];
  const linhas = await sidra(`/t/6715/n1/all/v/1201/p/all/c339/7999/c12190/${cods.join(',')}`);
  const consumo = linhas.find((r) => r.D5C === '103538').valor;
  const porCategoria = [];
  for (const [cat, m] of Object.entries(MAPA)) {
    for (const [cod, nome] of Object.entries(m.pof)) {
      const v = linhas.find((r) => r.D5C === cod).valor;
      porCategoria.push({ categoria: cat, tipo_despesa_pof: nome, despesa_mensal_reais: r2(v), pct_do_consumo: r2((v / consumo) * 100) });
    }
  }
  return { porCategoria, consumo };
}

// ---------------------------------------------------------------- 3. Censo: urbanização e moradia
async function urbanizacao() {
  const linhas = await sidra('/t/9923/n1/all/n3/all/v/93/p/2022/c1/6795,1');
  const d = {};
  for (const r of linhas) {
    d[r.D1C] ??= { regiao: regiao(r), uf: sigla(r) };
    d[r.D1C][r.D4C === '1' ? 'urbana' : 'total'] = r.valor;
  }
  const saida = Object.values(d).map((x) => ({
    regiao: x.regiao, uf: x.uf, uf_iso: x.uf === 'BR' ? '' : `BR-${x.uf}`, nivel: x.uf === 'BR' ? 'País' : 'UF',
    populacao_total: x.total, populacao_urbana: x.urbana, pct_urbana: r1((x.urbana / x.total) * 100),
  })).sort((a, b) => b.pct_urbana - a.pct_urbana);
  await salvar('02_censo_urbanizacao_uf.csv', saida);
  return Object.fromEntries(saida.map((s) => [s.uf, s]));
}

async function moradia() {
  const linhas = await sidra('/t/9928/n1/all/n3/53/v/381/p/2022/c137/13233/c63/95826,1055/c125/2932,3247');
  const v = (uf, cond, tipo) => linhas.find((r) => sigla(r) === uf && r.D5C === cond && r.D6C === tipo).valor;
  const saida = ['BR', 'DF'].map((uf) => ({
    regiao: uf === 'BR' ? 'Brasil' : 'Distrito Federal',
    pct_apartamento: r1((v(uf, '95826', '3247') / v(uf, '95826', '2932')) * 100),
    pct_alugado: r1((v(uf, '1055', '2932') / v(uf, '95826', '2932')) * 100),
  }));
  await salvar('03_censo_moradia.csv', saida);
  return Object.fromEntries(saida.map((s, i) => [i ? 'DF' : 'BR', s]));
}

// ---------------------------------------------------------------- 4. Jovens e ensino superior
async function jovens() {
  const faixas = { '18 a 24': [6575, 6576, 93087], adultos: [6575, 6576, 93087, 93088, 93089, 93090, 93091, 93092, 93093, 93094, 93095, 93096, 93097, 93098, 49108, 49109, 60040, 60041, 6653] };
  const pop = await sidra(`/t/9514/n1/all/n3/all/v/93/p/2022/c2/6794/c287/${faixas.adultos.join(',')}/c286/113635`);
  const soma = {};
  for (const r of pop) {
    const k = r.D1C;
    soma[k] ??= { jovens: 0, adultos: 0 };
    soma[k].adultos += r.valor;
    if (faixas['18 a 24'].includes(Number(r.D5C))) soma[k].jovens += r.valor;
  }
  const grad = await sidra('/t/10059/n1/all/n3/all/v/13284/p/2022/c11798/95307/c58/100052/c2/6794/c86/95251');
  const saida = grad.map((r) => ({
    regiao: regiao(r), uf: sigla(r), uf_iso: sigla(r) === 'BR' ? '' : `BR-${sigla(r)}`,
    universitarios_18_24: r.valor, populacao_18_24: soma[r.D1C].jovens,
    pct_18_24_na_graduacao: r1((r.valor / soma[r.D1C].jovens) * 100),
    pct_18_24_entre_adultos: r1((soma[r.D1C].jovens / soma[r.D1C].adultos) * 100),
  })).sort((a, b) => b.pct_18_24_na_graduacao - a.pct_18_24_na_graduacao);
  await salvar('04_censo_jovens_ensino_superior_uf.csv', saida);
  return { BR: saida.find((s) => s.uf === 'BR'), DF: saida.find((s) => s.uf === 'DF'), rankDF: saida.filter((s) => s.uf !== 'BR').findIndex((s) => s.uf === 'DF') + 1 };
}

// ---------------------------------------------------------------- 5. Internet (PNAD TIC)
async function internet() {
  const linhas = await sidra('/t/7334/n1/all/n3/53/v/10659/p/last/c58/95253');
  const cel = await sidra('/t/7387/n1/all/n3/53/v/5000/p/last/c680/33224');
  const g = (rows, uf) => rows.find((r) => sigla(r) === uf).valor;
  return { ano: linhas[0].D3N, totBR: g(linhas, 'BR'), totDF: g(linhas, 'DF'), celBR: g(cel, 'BR') };
}

// ---------------------------------------------------------------- 6. Migration SQL (dados públicos + views de comparação)
function gerarSql(k) {
  const L = [];
  L.push('-- =====================================================================');
  L.push('-- ARQUIVO GERADO por AlugApp/scripts/gerar_insights_mercado.mjs - não edite à mão.');
  L.push('-- Épico 11 - comparação dos dados do AlugApp com dados públicos do IBGE:');
  L.push('--   categorias do app x gasto das famílias (POF) x preço de compra (IPCA)');
  L.push('--   usuários de 18 a 24 anos do app x população e universitários (Censo 2022)');
  L.push('-- Depende de 20261109_insights_views.sql e 20261110_insights_comparativo.sql.');
  L.push('-- Não expõe dados pessoais: as views só trazem contagens e médias.');
  L.push('-- =====================================================================');
  L.push('');
  L.push('create schema if not exists insights;');
  L.push('');
  L.push('drop table if exists insights.ref_pof_categoria, insights.ref_ipca_categoria, insights.ref_jovens cascade;');
  L.push('');
  L.push('create table insights.ref_pof_categoria (categoria text, tipo_despesa_pof text, despesa_mensal numeric, pct_do_consumo numeric);');
  L.push('insert into insights.ref_pof_categoria values\n  ' + k.pof.porCategoria.map((p) => `(${q(p.categoria)},${q(p.tipo_despesa_pof)},${p.despesa_mensal_reais},${p.pct_do_consumo})`).join(',\n  ') + ';');
  L.push('');
  L.push('create table insights.ref_ipca_categoria (categoria text, item_ipca text, alta_desde_2020_pct numeric, variacao_12m_pct numeric, mes_referencia date);');
  L.push('insert into insights.ref_ipca_categoria values\n  ' + k.ipca.porCategoria.map((p) => `(${q(p.categoria)},${q(p.item_ipca)},${p.alta_desde_2020_pct},${p.variacao_12m_pct},${q(p.mes_referencia)})`).join(',\n  ') + ';');
  L.push('');
  L.push('create table insights.ref_jovens (regiao text, pct_18_24_entre_adultos numeric, pct_18_24_na_graduacao numeric);');
  L.push('insert into insights.ref_jovens values\n  ' + ['BR', 'DF'].map((u) => `(${q(u === 'BR' ? 'Brasil' : 'DF')},${k.jov[u].pct_18_24_entre_adultos},${k.jov[u].pct_18_24_na_graduacao})`).join(',\n  ') + ';');
  L.push('');
  L.push(`-- ---------------------------------------------------------------------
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
  ('Preço de compra por grupo do IPCA', 'IBGE - IPCA (SIDRA, tabela 7060)', ${q(k.ipca.geral.mes_referencia.slice(0, 7))}),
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
`);
  return L.join('\n');
}

// ---------------------------------------------------------------- 7. Tabelas de texto
async function tabelasTexto(k) {
  const altas = k.ipca.porCategoria.map((c) => c.alta_desde_2020_pct);
  const gastoTotal = k.pof.porCategoria.reduce((a, p) => a + p.despesa_mensal_reais, 0);

  const achados = [
    {
      ordem: 1,
      achado: `Comprar itens das categorias do AlugApp custa de ${fmt(Math.min(...altas))}% a ${fmt(Math.max(...altas))}% mais do que em 2020 (IPCA geral: ${fmt(k.ipca.geral.alta_desde_2020_pct)}%)`,
      fonte: 'IBGE, IPCA (SIDRA 7060)',
      funcao_alugapp: 'Diária com desconto automático para semana e mês e cálculo do total do período',
      requisitos: 'RF015, RF023',
      resultado_usuario: 'Usar o item pagando só pelos dias de uso',
    },
    {
      ordem: 2,
      achado: `As famílias gastam R$ ${fmt(gastoTotal, 2)} por mês com ferramentas, esportes, eletrônicos e móveis, as mesmas categorias do AlugApp`,
      fonte: 'IBGE, POF 2017-2018 (SIDRA 6715)',
      funcao_alugapp: 'Anúncio do item parado com fotos, categoria, estado de conservação e regras de uso',
      requisitos: 'RF013, RF014, RF016, RF017',
      resultado_usuario: 'Transformar o que está guardado em renda extra',
    },
    {
      ordem: 3,
      achado: `${fmt(k.urb.DF.pct_urbana)}% da população do DF é urbana, ${fmt(k.mor.DF.pct_apartamento)}% dos domicílios são apartamentos e ${fmt(k.mor.DF.pct_alugado)}% são alugados`,
      fonte: 'IBGE, Censo 2022 (SIDRA 9923 e 9928)',
      funcao_alugapp: 'Geolocalização do anúncio e filtro por raio de 1, 3, 5 e 10 km',
      requisitos: 'RF018, RF020',
      resultado_usuario: 'Achar o item perto de casa, sem precisar de espaço para guardá-lo',
    },
    {
      ordem: 4,
      achado: `O DF tem a maior taxa de jovens de 18 a 24 anos na graduação do país (${fmt(k.jov.DF.pct_18_24_na_graduacao)}%, contra ${fmt(k.jov.BR.pct_18_24_na_graduacao)}% no Brasil)`,
      fonte: 'IBGE, Censo 2022 (SIDRA 10059 e 9514)',
      funcao_alugapp: 'Catálogo com busca e filtros por categoria, período e preço',
      requisitos: 'RF019, RF022',
      resultado_usuario: 'Alugar por poucos dias o que só se usa de vez em quando',
    },
    {
      ordem: 5,
      achado: `${fmt(k.net.totDF)}% da população do DF usa internet e ${fmt(k.net.celBR)}% dos internautas do país acessam pelo celular`,
      fonte: `IBGE, PNAD Contínua TIC ${k.net.ano} (SIDRA 7334 e 7387)`,
      funcao_alugapp: 'App Android com câmera para vistoria, chat e notificações em tempo real',
      requisitos: 'RF026, RF027, RF028, RF030, RF038',
      resultado_usuario: 'Fazer todo o aluguel pelo celular, com prova fotográfica',
    },
    {
      ordem: 6,
      achado: 'O receio de negociar com desconhecidos é a principal barreira do consumo colaborativo',
      fonte: 'CNDL/SPC Brasil (2019), citado no documento do projeto',
      funcao_alugapp: 'CPF validado e criptografado, MFA, chat moderado, fotos na entrega e avaliações',
      requisitos: 'RF002, RF008, RF026, RF027, RF029',
      resultado_usuario: 'Alugar de um desconhecido com segurança e histórico',
    },
  ];
  await salvar('05_achados_funcoes.csv', achados);

  const publicoAlvo = [
    { ordem: 1, segmento: 'Universitários e jovens adultos do DF', dado: `${fmt(k.jov.DF.pct_18_24_na_graduacao)}% dos jovens de 18 a 24 anos do DF estão na graduação (${k.jov.rankDF}º lugar entre as UFs)`, porta_de_entrada: 'Eletrônicos, equipamentos esportivos e móveis por poucos dias' },
    { ordem: 2, segmento: 'Moradores de apartamento e de imóvel alugado', dado: `${fmt(k.mor.DF.pct_apartamento)}% dos domicílios do DF são apartamentos e ${fmt(k.mor.DF.pct_alugado)}% são alugados`, porta_de_entrada: 'Ferramentas e itens grandes que não cabem em casa' },
    { ordem: 3, segmento: 'Quem tem itens parados em casa', dado: `R$ ${fmt(gastoTotal, 2)} por mês em ferramentas, esportes, eletrônicos e móveis por família (POF)`, porta_de_entrada: 'Anunciar e acompanhar o faturamento no dashboard do locador' },
    { ordem: 4, segmento: 'Público urbano e conectado', dado: `${fmt(k.urb.DF.pct_urbana)}% da população do DF é urbana e ${fmt(k.net.totDF)}% usa internet`, porta_de_entrada: 'Busca por raio de distância no app Android e no site' },
  ];
  await salvar('06_publico_alvo.csv', publicoAlvo);

  const ods = [
    { ordem: 1, ods: 'ODS 12: Consumo e produção responsáveis', meta: '12.5: reduzir a geração de resíduos por prevenção, redução, reciclagem e reúso', contribuicao: 'Cada aluguel evita a compra de um item novo que ficaria parado' },
    { ordem: 2, ods: 'ODS 11: Cidades e comunidades sustentáveis', meta: '11.6: reduzir o impacto ambiental negativo per capita das cidades', contribuicao: 'Compartilhamento entre vizinhos, com busca por raio de distância' },
    { ordem: 3, ods: 'ODS 8: Trabalho decente e crescimento econômico', meta: '8.4: melhorar a eficiência no consumo de recursos', contribuicao: 'Itens parados viram renda extra para o locador' },
    { ordem: 4, ods: 'ODS 10: Redução das desigualdades', meta: '10.2: promover a inclusão social e econômica de todos', contribuicao: 'Acesso a bens caros pagando só os dias de uso' },
  ];
  await salvar('07_ods.csv', ods);
}

// ---------------------------------------------------------------- main
await mkdir(SAIDA, { recursive: true });
console.log(`Gerando CSVs em ${SAIDA}`);
const k = {};
k.ipca = await ipca();
k.pof = await pof();
k.urb = await urbanizacao();
k.mor = await moradia();
k.jov = await jovens();
k.net = await internet();
await tabelasTexto(k);
await writeFile(SQL, gerarSql(k), 'utf8');
console.log(`  migration: ${SQL}`);
console.log('\nNúmeros-chave:', JSON.stringify({ ipca: k.ipca, pof: k.pof.porCategoria, moradia: k.mor, jovens: { BR: k.jov.BR, DF: k.jov.DF, rankDF: k.jov.rankDF }, internet: k.net }, null, 1));
