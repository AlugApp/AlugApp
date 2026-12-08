/**
 * Limites dos campos do app (#197): tamanho dos textos, faixa dos valores e
 * regras da indisponibilidade do anúncio. As mesmas faixas são conferidas no
 * banco (migration 20261208_limites_campos.sql).
 */

export const LIMITES_TEXTO = {
  tituloAnuncio: 60,
  descricaoAnuncio: 500,
  outraCategoria: 60,
  nomeCompleto: 80,
  email: 254,
  senha: 72,
  rua: 120,
  numero: 10,
  complemento: 60,
  bairro: 60,
  cidade: 60,
  bio: 300,
  mensagemChat: 2000,
  comentarioAvaliacao: 300,
  observacoesPedido: 500,
  busca: 100,
} as const;

/** Valor por diária: maior que zero e menor que um milhão. */
export const VALOR_MAXIMO = 1_000_000;
export const VALOR_MAXIMO_TEXTO = 'R$ 999.999,99';
/** Semanal e mensal saem da diária (7 e 30 dias), então o teto acompanha. */
export const VALOR_MAXIMO_SEMANAL = VALOR_MAXIMO * 7;
export const VALOR_MAXIMO_MENSAL = VALOR_MAXIMO * 30;
export const DESCONTO_MAXIMO = 99;
/**
 * Valor de reposição (RF048): de R$ 1,00 a R$ 1.000.000,00, inclusive. Faixa
 * própria, conferida também no banco (20261216_anuncio_protecao.sql).
 */
export const VALOR_REPOSICAO_MINIMO = 1;
export const VALOR_REPOSICAO_MAXIMO = 1_000_000;
export const VALOR_REPOSICAO_MINIMO_TEXTO = 'R$ 1,00';
export const VALOR_REPOSICAO_MAXIMO_TEXTO = 'R$ 1.000.000,00';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

// ── Valores em reais ──────────────────────────────────────────────────────────

/**
 * Deixa no campo só o que forma um valor válido: dígitos, uma vírgula (ponto
 * vira vírgula), até 2 casas decimais e até 6 dígitos antes da vírgula (7 no
 * valor de reposição, que vai até R$ 1.000.000,00). Sinal de menos e letras
 * nunca entram.
 */
export function sanitizarValor(entrada: string, digitosInteiros = 6): string {
  const limpo = String(entrada ?? '').replace(/[^\d.,]/g, '');
  const i = limpo.search(/[.,]/);
  const inteiroBruto = (i >= 0 ? limpo.slice(0, i) : limpo).replace(/\D/g, '');
  const inteiro = inteiroBruto.slice(0, digitosInteiros).replace(/^0+(?=\d)/, '');
  if (i < 0) return inteiro;
  const decimais = limpo.slice(i + 1).replace(/\D/g, '').slice(0, 2);
  return `${inteiro || '0'},${decimais}`;
}

/** Lê "25,50" ou "25.5" como número; texto vazio ou inválido vira 0. */
export function lerValor(texto: string | number | null | undefined): number {
  const n = Number(String(texto ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

/** Valor guardado no banco para mostrar no campo: 25.5 → "25,50". */
export function valorParaCampo(valor: number | string | null | undefined): string {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? n.toFixed(2).replace('.', ',') : '';
}

/** Mensagem de erro do valor por diária, ou null quando está certo. */
export function validarValorDiaria(valor: number): string | null {
  if (!(valor > 0)) return 'O valor por diária deve ser maior que R$ 0,00.';
  if (valor >= VALOR_MAXIMO) return `O valor por diária deve ser no máximo ${VALOR_MAXIMO_TEXTO}.`;
  return null;
}

/**
 * Valor de reposição do item (RF048): quanto custa repor o item se ele se
 * perder, não voltar ou quebrar sem conserto. Obrigatório, de R$ 1,00 a
 * R$ 1.000.000,00 (a mesma mensagem do banco).
 */
export function validarValorReposicao(valor: number): string | null {
  if (!(valor > 0)) return 'Informe o valor de reposição do item.';
  if (valor < VALOR_REPOSICAO_MINIMO || valor > VALOR_REPOSICAO_MAXIMO) {
    return `O valor de reposição deve ser de ${VALOR_REPOSICAO_MINIMO_TEXTO} a ${VALOR_REPOSICAO_MAXIMO_TEXTO}.`;
  }
  return null;
}

/** Diária de atraso (RF048): cobrada por dia de atraso na devolução; mesma faixa da diária. */
export function validarDiariaAtraso(valor: number): string | null {
  if (!(valor > 0)) return 'Informe a diária de atraso.';
  if (valor >= VALOR_MAXIMO) return `A diária de atraso deve ser no máximo ${VALOR_MAXIMO_TEXTO}.`;
  return null;
}

/** Desconto: só dígitos, sem zero à esquerda, de 0 a 99. */
export function sanitizarDesconto(entrada: string): string {
  const digitos = String(entrada ?? '').replace(/\D/g, '').slice(0, 2);
  return digitos.replace(/^0+(?=\d)/, '');
}

export function lerDesconto(texto: string | number): number {
  const n = Math.trunc(Number(texto) || 0);
  return Math.min(DESCONTO_MAXIMO, Math.max(0, n));
}

/** Filtro de preço do Início: os dois de 0 a 1 milhão, e o mínimo não passa do máximo. */
export function validarFaixaPreco(minimo: string, maximo: string): string | null {
  const temMin = minimo.trim() !== '';
  const temMax = maximo.trim() !== '';
  const min = lerValor(minimo);
  const max = lerValor(maximo);
  if ((temMin && min > VALOR_MAXIMO) || (temMax && max > VALOR_MAXIMO)) {
    return 'Use valores de R$ 0 a R$ 1.000.000.';
  }
  if (temMin && temMax && min > max) return 'O preço mínimo deve ser menor ou igual ao máximo.';
  return null;
}

// ── Textos ────────────────────────────────────────────────────────────────────

/** Mensagem quando o texto passa do limite, ou null. */
export function validarTamanho(rotulo: string, texto: string, limite: number): string | null {
  return texto.length > limite ? `${rotulo} pode ter no máximo ${limite} caracteres (hoje tem ${texto.length}).` : null;
}

// ── Indisponibilidade do anúncio ──────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');
const chaveDia = (ano: number, mes: number, dia: number) => `${ano}-${pad(mes + 1)}-${pad(dia)}`;

/** Dias da semana bloqueados toda semana (sentinelas "REC:0" a "REC:6"). */
export function diasRecorrentes(datas: string[]): Set<number> {
  return new Set(
    datas
      .filter((d) => d.startsWith('REC:'))
      .map((d) => Number(d.slice(4)))
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
  );
}

export type ResultadoIndisponibilidade = { ok: true } | { ok: false; mensagem: string };

/**
 * Confere se o anúncio continua alugável: nem todos os dias da semana
 * bloqueados e, em cada mês entre `inicio` e `fim` ('AAAA-MM-DD', inclusive),
 * pelo menos um dia livre.
 */
export function verificarIndisponibilidade(datas: string[], inicio: string, fim: string): ResultadoIndisponibilidade {
  const recorrentes = diasRecorrentes(datas);
  if (recorrentes.size >= 7) {
    return { ok: false, mensagem: 'Não dá para bloquear todos os dias da semana: o anúncio ficaria sem nenhum dia para alugar.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio) || !/^\d{4}-\d{2}-\d{2}$/.test(fim) || fim < inicio) return { ok: true };

  const especificas = new Set(datas.filter((d) => !d.startsWith('REC:')));
  let ano = Number(inicio.slice(0, 4));
  let mes = Number(inicio.slice(5, 7)) - 1;
  const anoFim = Number(fim.slice(0, 4));
  const mesFim = Number(fim.slice(5, 7)) - 1;

  while (ano < anoFim || (ano === anoFim && mes <= mesFim)) {
    const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
    let temLivre = false;
    for (let dia = 1; dia <= ultimo && !temLivre; dia++) {
      const chave = chaveDia(ano, mes, dia);
      if (chave < inicio || chave > fim) continue;
      const semana = new Date(Date.UTC(ano, mes, dia)).getUTCDay();
      if (!recorrentes.has(semana) && !especificas.has(chave)) temLivre = true;
    }
    if (!temLivre) {
      return { ok: false, mensagem: `Deixe pelo menos um dia livre em ${MESES[mes]} de ${ano}: sem isso, ninguém consegue alugar o item nesse mês.` };
    }
    mes += 1;
    if (mes > 11) { mes = 0; ano += 1; }
  }
  return { ok: true };
}
