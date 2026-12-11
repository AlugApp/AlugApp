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
//
// A vírgula é o separador decimal. O ponto pode ser milhar ("2.000") ou o
// decimal de quem tem só ponto no teclado ("25.5"): seguido de exatamente 3
// dígitos é milhar; seguido de 1 ou 2 dígitos (ou no fim, enquanto a pessoa
// digita) é decimal. Antes, todo ponto virava vírgula e "2.000" ia para o
// contrato como R$ 2,00 (A7 da varredura). Só vale como decimal o ponto
// único depois de 1 a 3 dígitos: depois de outro ponto de milhar,
// "1.000.00" é um milhar incompleto (cem mil, enquanto a pessoa digita
// "1.000.000"), não R$ 1.000,00.

/** O ponto do texto (sem vírgula) é o decimal: "25.5", "2.00", "7.". */
function pontoEhDecimal(texto: string): boolean {
  return /^\d{1,3}\.\d{0,2}$/.test(texto);
}

/** Dígitos da parte inteira de um texto sem vírgula, pela regra acima. */
function contarDigitosInteiros(texto: string): number {
  return pontoEhDecimal(texto) ? texto.indexOf('.') : texto.replace(/\./g, '').length;
}

/**
 * Deixa no campo só o que forma um valor: dígitos, pontos de milhar, uma
 * vírgula, até 2 casas decimais e até 6 dígitos na parte inteira (7 no valor
 * de reposição, que vai até R$ 1.000.000,00), mais um. O dígito a mais entra
 * para a validação recusar o valor com a mensagem de máximo: se ele fosse
 * descartado, quem digitou "10.000.000" ficaria com "10.000.00" e outro valor
 * válido iria para o contrato sem aviso. Sinal de menos e letras nunca
 * entram. Lê da esquerda para a direita e descarta o caractere que deixaria o
 * valor sem sentido, para funcionar digitando, colando ou apagando no meio:
 * "2.000" fica "2.000" (dois mil); "25.5" fica decimal; "R$ 1.234,56" colado
 * fica "1.234,56"; ponto depois de "0", ou de 4 dígitos sem 3 dígitos depois,
 * só pode ser decimal e vira vírgula; um 4º dígito depois do ponto mostra que
 * ele não era separador.
 */
export function sanitizarValor(entrada: string, digitosInteiros = 6): string {
  const limite = digitosInteiros + 1;
  const limpo = String(entrada ?? '').replace(/[^\d.,]/g, '');
  let saida = '';
  for (let i = 0; i < limpo.length; i++) {
    const c = limpo[i];
    const virgula = saida.indexOf(',');
    if (virgula >= 0) {
      // Depois da vírgula: só dígitos, até 2 casas.
      if (c >= '0' && c <= '9' && saida.length - virgula - 1 < 2) saida += c;
      continue;
    }
    const ponto = saida.lastIndexOf('.');
    // Dígitos depois do último ponto (null sem ponto).
    const grupo = ponto >= 0 ? saida.length - ponto - 1 : null;

    if (c === ',') {
      if (saida === '') saida = '0,';
      else if (saida.endsWith('.')) saida = `${saida.slice(0, -1)},`;
      else if (grupo !== null && grupo !== 3) {
        // "1.34" + vírgula (um dígito de "1.234,56" apagado): o ponto não era
        // milhar; a vírgula vale e os pontos saem.
        const semPontos = saida.replace(/\./g, '');
        if (semPontos.length <= limite) saida = `${semPontos},`;
      } else saida += ',';
      continue;
    }

    if (c === '.') {
      if (saida === '') {
        // Ponto no começo: sobra de milhar (o "1" de "1.234" apagado) sai; ".5" vira "0,5".
        if (!/^\d{3}(?=$|[.,])/.test(limpo.slice(i + 1))) saida = '0,';
      } else if (grupo === null) {
        // Milhar depois de 1 a 3 dígitos sem zero à esquerda; senão o ponto é decimal.
        if (/^[1-9]\d{0,2}$/.test(saida)) saida += '.';
        // Depois de 4 dígitos ou mais e com 3 dígitos logo depois, o ponto ainda
        // é milhar, só que fora do lugar: sai sem mudar o valor. Um "1" inserido
        // no começo de "999.999,99" deixa "1999999,99", quase dois milhões, com
        // o erro de máximo, e não R$ 1.999,99.
        else if (/^[1-9]/.test(saida) && /^\d{3}(?=$|[.,])/.test(limpo.slice(i + 1))) continue;
        else saida += ',';
      } else if (grupo === 3) {
        saida += '.';
      }
      // Outro ponto depois de 1 ou 2 dígitos seria um segundo separador decimal: fica de fora.
      continue;
    }

    // Dígito. Sem zero à esquerda.
    if (saida === '0') {
      saida = c;
      continue;
    }
    let candidato = saida + c;
    // Quarto dígito depois do ponto: o ponto não era separador (dígito inserido no meio de "1.234").
    if (grupo === 3) candidato = candidato.replace(/\./g, '');
    if (contarDigitosInteiros(candidato) <= limite) saida = candidato;
  }
  return saida;
}

/** Número de um texto já passado por sanitizarValor. */
function numeroDoCampo(texto: string): number {
  const virgula = texto.indexOf(',');
  if (virgula >= 0) {
    return Number(`${texto.slice(0, virgula).replace(/\./g, '') || '0'}.${texto.slice(virgula + 1) || '0'}`);
  }
  if (pontoEhDecimal(texto)) {
    const ponto = texto.indexOf('.');
    return Number(`${texto.slice(0, ponto)}.${texto.slice(ponto + 1) || '0'}`);
  }
  // Sem ponto, ou só pontos de milhar (o último grupo pode estar incompleto).
  const digitos = texto.replace(/\./g, '');
  return digitos === '' ? 0 : Number(digitos);
}

/**
 * Lê o valor com a mesma regra do campo: "25,50", "25.5", "2.000",
 * "1.234,56" e "R$ 2.000,00" viram 25,5, 25,5, 2000, 1234,56 e 2000. Texto
 * vazio ou inválido vira 0; número entra como está.
 */
export function lerValor(texto: string | number | null | undefined): number {
  if (typeof texto === 'number') return Number.isFinite(texto) ? texto : 0;
  const n = numeroDoCampo(sanitizarValor(String(texto ?? ''), Number.POSITIVE_INFINITY));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Valor que o app entendeu do campo, para a pessoa conferir: "2.000" →
 * "R$ 2.000,00". null com o campo vazio.
 */
export function valorEntendido(texto: string | null | undefined): string | null {
  if (!/\d/.test(String(texto ?? ''))) return null;
  return `R$ ${lerValor(texto).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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
