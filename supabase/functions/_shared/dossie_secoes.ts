// Conteúdo do dossiê da reclamação (RF053), sem nenhum import: a Edge Function
// dossie-gerar desenha estas seções no PDF e o Jest do app as testa
// (src/lib/__tests__/dossieSecoes.test.ts).
//
// O dossiê só tem o que as duas partes já veem no app: o anexo de
// identificação com o CPF mascarado (nunca o anexo completo), o contrato, a
// linha do tempo, as provas, as propostas e as mensagens do Chat do aluguel.

/**
 * Igual ao de src/lib/evidencias.ts (o app não importa de supabase/ e o Deno
 * não importa de src/): src/lib/__tests__/dossieTextoProvas.test.ts trava os
 * dois iguais.
 */
export const TEXTO_O_QUE_AS_PROVAS_PROVAM =
  'Esta prova mostra que o arquivo, com a impressão digital indicada, foi enviado pela conta indicada entre a emissão do código e o registro no servidor, e que não foi alterado desde então. Com carimbo de tempo, uma entidade independente confirma que a impressão digital existia naquele horário. A prova não garante que o arquivo foi capturado pela câmera do app, quem segurava o celular, nem que o item mudou de mãos.';

/** Títulos das seções, nesta ordem. */
export const TITULOS_SECOES_DOSSIE = [
  'Identificação das partes',
  'Contrato',
  'Linha do tempo',
  'Provas registradas',
  'O que as provas provam',
  'Propostas e respostas',
  'Mensagens do Chat',
  'Sobre este documento',
] as const;

// -----------------------------------------------------------------------------
// Dados (espelho do jsonb de public.dados_dossie_server)
// -----------------------------------------------------------------------------

/** Papel de quem fez algo: 'locador', 'locatario' ou 'outro' (conta que não é parte). */
export type PapelDossie = 'locador' | 'locatario' | 'outro';

export interface EventoLinhaDoTempo {
  quando: string;
  /** Código do evento (ver textoDoEvento). */
  evento: string;
  papel?: string | null;
  idreclamacao?: number | null;
}

export interface ProvaDossie {
  momento: string;
  tipo: string;
  autor: string;
  autor_id: number | null;
  sha256: string;
  desafio_emitido_em: string | null;
  registrado_em: string;
  tsa_em: string | null;
  arquivo_apagado_em: string | null;
  idreclamacao?: number | null;
}

export interface MensagemDossie {
  quando: string;
  autor: string;
  autor_id: number | null;
  texto: string;
}

export interface PropostaDossie {
  idreclamacao: number;
  rodada: number;
  autor: string;
  valor_centavos: number;
  mensagem: string | null;
  criada_em: string;
  prazo_em: string | null;
  resposta: string | null;
  respondida_em: string | null;
}

export interface ReclamacaoDossie {
  idreclamacao: number;
  aberta_por: string;
  motivos: string[];
  descricao: string | null;
  teto_centavos: number | null;
  status: string;
  valor_acordado_centavos: number | null;
  aberta_em: string;
  encerrada_em: string | null;
}

export interface DadosDossie {
  /** A reclamação deste dossiê. */
  idreclamacao: number;
  idsolicitacao: number;
  /** Nome do item do anúncio, para o cabeçalho. */
  item: string | null;
  /** Quem pediu o dossiê. */
  gerado_para: { papel: string; id: number };
  /** Anexo de identificação mascarado (contrato_aluguel.anexo_identificacao). */
  partes: {
    anexo_identificacao: string | null;
    anexo_hash_sha256: string | null;
    anexo_gerado_em: string | null;
  };
  contrato: {
    texto: string;
    hash: string;
    versao: string;
    versao_numero: number | null;
    /** Data de cada aceite; do IP só se ele foi registrado (o IP não sai no dossiê). */
    aceites: {
      locatario_em: string | null;
      locatario_ip_registrado: boolean;
      locador_em: string | null;
      locador_ip_registrado: boolean;
    };
  } | null;
  linha_do_tempo: EventoLinhaDoTempo[];
  /** Só as provas registradas no servidor, na ordem do registro. */
  provas: ProvaDossie[];
  /** Mensagens do Chat do aluguel até mensagens_ate (encerramento desta reclamação). */
  mensagens: MensagemDossie[];
  mensagens_ate: string | null;
  propostas: PropostaDossie[];
  /** Todas as reclamações do aluguel (no máximo uma de cada lado). */
  reclamacoes: ReclamacaoDossie[];
}

export interface SecaoDossie {
  titulo: string;
  linhas: string[];
}

// -----------------------------------------------------------------------------
// Texto para a fonte do PDF
// -----------------------------------------------------------------------------

// Helvetica do PDF (StandardFonts do pdf-lib) usa WinAnsi: ASCII visível,
// Latin-1 (0xA0 a 0xFF) e estes 27 caracteres. Qualquer outro faz o pdf-lib
// lançar erro ao desenhar.
const WINANSI_EXTRAS = [
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d,
  0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e,
  0x0178,
];

function ehEspaco(cp: number): boolean {
  return (
    cp === 0x09 ||
    cp === 0x0b ||
    cp === 0x0c ||
    cp === 0xa0 ||
    (cp >= 0x2000 && cp <= 0x200a) ||
    cp === 0x202f ||
    cp === 0x205f ||
    cp === 0x3000
  );
}

// Invisíveis que só acompanham outro caractere (hífen opcional, largura zero,
// seletores de variação, tons de pele e marcas de bandeira de emoji): somem,
// para que um emoji composto vire um "?" só.
function ehInvisivel(cp: number): boolean {
  return (
    cp === 0xad ||
    (cp >= 0x200b && cp <= 0x200f) ||
    cp === 0x2060 ||
    cp === 0xfeff ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff) ||
    (cp >= 0xe0000 && cp <= 0xe007f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

/**
 * Deixa o texto desenhável pela Helvetica do PDF: acentos do português ficam;
 * quebras de linha viram '\n'; tabulação e espaços especiais viram espaço;
 * caracteres de controle e invisíveis somem; o resto (emoji, outros
 * alfabetos) vira '?', um por caractere.
 */
export function paraTextoPdf(texto: string | null | undefined): string {
  const t = String(texto ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n');
  let saida = '';
  for (let i = 0; i < t.length; i++) {
    const cp = t.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    if (cp === 0x0a || cp === 0x2028 || cp === 0x2029) {
      saida += '\n';
    } else if (ehEspaco(cp)) {
      saida += ' ';
    } else if (ehInvisivel(cp) || cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) {
      // some
    } else if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa1 && cp <= 0xff) || WINANSI_EXTRAS.indexOf(cp) >= 0) {
      saida += String.fromCharCode(cp);
    } else {
      saida += '?';
    }
  }
  return saida;
}

/**
 * Quebra o texto em linhas que cabem em `larguraMax`, medidas por `medir`
 * (no PDF, a largura na fonte e no tamanho usados). Cada '\n' começa uma
 * linha nova; parágrafo vazio vira linha vazia; espaços seguidos viram um só;
 * palavra maior que a largura (link, impressão digital) é cortada onde for
 * preciso. Cada palavra é medida uma vez e a largura da linha é a soma (o PDF
 * desenha os caracteres lado a lado), para o Chat longo não custar caro.
 */
export function quebrarEmLinhas(texto: string, larguraMax: number, medir: (s: string) => number): string[] {
  const linhas: string[] = [];
  const espaco = medir(' ');
  for (const paragrafo of texto.split('\n')) {
    const palavras = paragrafo.split(' ').filter((p) => p.length > 0);
    if (palavras.length === 0) {
      linhas.push('');
      continue;
    }
    let atual = '';
    let larguraAtual = 0;
    for (const palavra of palavras) {
      const larguraPalavra = medir(palavra);
      if (atual && larguraAtual + espaco + larguraPalavra <= larguraMax) {
        atual += ` ${palavra}`;
        larguraAtual += espaco + larguraPalavra;
        continue;
      }
      if (atual) linhas.push(atual);
      if (larguraPalavra <= larguraMax) {
        atual = palavra;
        larguraAtual = larguraPalavra;
        continue;
      }
      // Palavra maior que a linha: corta onde for preciso.
      let pedaco = '';
      let larguraPedaco = 0;
      for (const ch of Array.from(palavra)) {
        const larguraCh = medir(ch);
        if (pedaco && larguraPedaco + larguraCh > larguraMax) {
          linhas.push(pedaco);
          pedaco = ch;
          larguraPedaco = larguraCh;
        } else {
          pedaco += ch;
          larguraPedaco += larguraCh;
        }
      }
      atual = pedaco;
      larguraAtual = larguraPedaco;
    }
    linhas.push(atual);
  }
  return linhas;
}

// -----------------------------------------------------------------------------
// Datas e valores
// -----------------------------------------------------------------------------

const FUSO = 'America/Sao_Paulo';

interface PartesData {
  dia: string;
  mes: string;
  ano: string;
  hora: string;
  minuto: string;
  segundo: string;
}

function partesNoFuso(d: Date): PartesData {
  try {
    const partes = new Intl.DateTimeFormat('pt-BR', {
      timeZone: FUSO,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(d);
    const v = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? '';
    return { dia: v('day'), mes: v('month'), ano: v('year'), hora: v('hour'), minuto: v('minute'), segundo: v('second') };
  } catch {
    // Sem base de fusos: horário de Brasília sem horário de verão (UTC-3).
    const b = new Date(d.getTime() - 3 * 3600 * 1000);
    const p2 = (n: number) => String(n).padStart(2, '0');
    return {
      dia: p2(b.getUTCDate()),
      mes: p2(b.getUTCMonth() + 1),
      ano: String(b.getUTCFullYear()),
      hora: p2(b.getUTCHours()),
      minuto: p2(b.getUTCMinutes()),
      segundo: p2(b.getUTCSeconds()),
    };
  }
}

/** 'DD/MM/AAAA HH:MM:SS' no horário de Brasília; texto que não é data volta como veio. */
export function formatarDataHoraBrasilia(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = partesNoFuso(d);
  return `${p.dia}/${p.mes}/${p.ano} ${p.hora}:${p.minuto}:${p.segundo}`;
}

/** 'DD/MM/AAAA' no horário de Brasília ('AAAA-MM-DD' é lida como data, sem fuso). */
export function formatarDataBrasilia(iso: string | null | undefined): string {
  if (!iso) return '';
  const soData = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (soData) return `${soData[3]}/${soData[2]}/${soData[1]}`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = partesNoFuso(d);
  return `${p.dia}/${p.mes}/${p.ano}`;
}

/** Centavos inteiros como no contrato: 'R$ 1.500,00'. */
export function formatarCentavos(centavos: number | null | undefined): string {
  if (centavos === null || centavos === undefined || !Number.isFinite(centavos)) return '';
  const negativo = centavos < 0;
  const abs = Math.round(Math.abs(centavos));
  const reais = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const cents = String(abs % 100).padStart(2, '0');
  return `${negativo ? '-' : ''}R$ ${reais},${cents}`;
}

// -----------------------------------------------------------------------------
// Rótulos
// -----------------------------------------------------------------------------

export const ROTULO_MOTIVO_DOSSIE: Record<string, string> = {
  nao_funciona: 'Chegou sem funcionar',
  nao_entregue: 'Não foi entregue',
  dano: 'Voltou com dano',
  atraso: 'Devolvido com atraso',
  nao_devolvido: 'Não foi devolvido',
};

export const ROTULO_STATUS_RECLAMACAO_DOSSIE: Record<string, string> = {
  aberta: 'Em negociação',
  pausada_mp: 'Pausada por uma disputa no Mercado Pago',
  aguardando_pagamento: 'Acordo: aguardando pagamento',
  aguardando_estorno: 'Acordo: aguardando estorno',
  acordo_cumprido: 'Acordo cumprido',
  sem_acordo: 'Sem acordo',
  acordo_descumprido: 'Acordo não cumprido',
  resolvida_no_mp: 'Resolvida no Mercado Pago',
};

export const ROTULO_MOMENTO_DOSSIE: Record<string, string> = {
  entrega: 'Entrega',
  recebimento: 'Recebimento',
  devolucao: 'Devolução',
  reclamacao: 'Reclamação',
  devolucao_reclamacao: 'Devolução na reclamação',
  livre: 'Prova extra',
};

function papelMinusculo(papel: string | null | undefined): string {
  if (papel === 'locador') return 'locador';
  if (papel === 'locatario') return 'locatário';
  return 'outra conta';
}

function papelMaiusculo(papel: string | null | undefined): string {
  if (papel === 'locador') return 'Locador';
  if (papel === 'locatario') return 'Locatário';
  return 'Outra conta';
}

function contaDe(papel: string | null | undefined, id: number | null | undefined): string {
  const nome = papelMaiusculo(papel);
  return id === null || id === undefined ? nome : `${nome} (id AlugApp ${id})`;
}

function rotuloMotivos(motivos: string[] | null | undefined): string {
  const lista = (motivos ?? []).map((m) => ROTULO_MOTIVO_DOSSIE[m] ?? m);
  return lista.length ? lista.join(', ') : 'sem motivo informado';
}

function rotuloStatus(status: string): string {
  return ROTULO_STATUS_RECLAMACAO_DOSSIE[status] ?? status;
}

// -----------------------------------------------------------------------------
// Seções
// -----------------------------------------------------------------------------

function linhasPartes(dados: DadosDossie): string[] {
  const { anexo_identificacao, anexo_hash_sha256, anexo_gerado_em } = dados.partes ?? {
    anexo_identificacao: null,
    anexo_hash_sha256: null,
    anexo_gerado_em: null,
  };
  if (!anexo_identificacao) {
    return [
      'O anexo de identificação deste aluguel não foi gerado. As partes estão identificadas no contrato (seção 2) pelo nome e pelo id AlugApp.',
    ];
  }
  const linhas = anexo_identificacao.split('\n');
  linhas.push('');
  if (anexo_hash_sha256) linhas.push(`Impressão digital do anexo (SHA-256): ${anexo_hash_sha256}`);
  if (anexo_gerado_em) linhas.push(`Anexo gerado em ${formatarDataHoraBrasilia(anexo_gerado_em)}.`);
  return linhas;
}

function linhaAceite(quem: string, em: string | null, ipRegistrado: boolean): string {
  if (!em) return `Aceite do ${quem}: não registrado.`;
  return `Aceite do ${quem}: ${formatarDataHoraBrasilia(em)}${ipRegistrado ? ', com o endereço IP registrado pelo AlugApp' : ''}.`;
}

function linhasContrato(dados: DadosDossie): string[] {
  const c = dados.contrato;
  if (!c) return ['Este aluguel não tem contrato registrado no AlugApp.'];
  const aceites = c.aceites ?? {
    locatario_em: null,
    locatario_ip_registrado: false,
    locador_em: null,
    locador_ip_registrado: false,
  };
  const linhas = [
    `Modelo do contrato: ${c.versao}${c.versao_numero ? ` (versão ${c.versao_numero})` : ''}.`,
    `Impressão digital do texto (SHA-256): ${c.hash}`,
    linhaAceite('locatário', aceites.locatario_em, aceites.locatario_ip_registrado),
    linhaAceite('locador', aceites.locador_em, aceites.locador_ip_registrado),
  ];
  if (aceites.locatario_ip_registrado || aceites.locador_ip_registrado) {
    linhas.push('O endereço IP de cada aceite fica guardado pelo AlugApp e não aparece neste documento.');
  }
  linhas.push('', 'Texto do contrato aceito:', '');
  return linhas.concat((c.texto ?? '').split('\n'));
}

/** Frase de um evento da linha do tempo (sem a data). */
export function textoDoEvento(e: EventoLinhaDoTempo, reclamacoes: ReclamacaoDossie[] = []): string {
  const id = e.idreclamacao;
  const rec = id === null || id === undefined ? undefined : reclamacoes.find((r) => r.idreclamacao === id);
  const nRec = `reclamação nº ${id ?? '?'}`;
  const Papel = papelMaiusculo(e.papel);
  switch (e.evento) {
    case 'pedido':
      return 'Locatário pediu o aluguel e aceitou o contrato.';
    case 'aceite_locador':
      return 'Locador aceitou o pedido e o contrato.';
    case 'pagamento_aprovado':
      return 'Pagamento do aluguel aprovado no Mercado Pago.';
    case 'entrega_registrada':
      return 'Locador registrou a entrega do item.';
    case 'recebimento_confirmado':
      return 'Locatário confirmou o recebimento do item.';
    case 'recebimento_confirmado_automatico':
      return 'Recebimento confirmado automaticamente: o locatário não confirmou nem reclamou em 48 h.';
    case 'devolucao_informada':
      return 'Locatário informou que devolveu o item.';
    case 'aluguel_concluido':
      return 'Aluguel concluído.';
    case 'aluguel_concluido_automatico':
      return 'Aluguel concluído automaticamente: o locador não confirmou a devolução nem reclamou em 48 h.';
    case 'aluguel_encerrado':
      return 'Aluguel encerrado.';
    case 'reclamacao_aberta':
      return `${Papel} abriu a ${nRec} (${rotuloMotivos(rec?.motivos)}).`;
    case 'reclamacao_pausada':
      return `A ${nRec} foi pausada por uma disputa no Mercado Pago.`;
    case 'devolucao_registrada':
      return `${Papel} registrou a devolução do item na ${nRec}.`;
    case 'devolucao_valida':
      return `A devolução registrada na ${nRec} passou a valer: não foi contestada em 48 h.`;
    case 'devolucao_contestada':
      return `${Papel} contestou a devolução registrada na ${nRec}: disse que não recebeu o item.`;
    case 'acordo_formado': {
      const valor = formatarCentavos(rec?.valor_acordado_centavos);
      return `${Papel} aceitou a proposta e formou acordo na ${nRec}${valor ? ` (${valor})` : ''}.`;
    }
    case 'por_fora_oferecido':
      return `${Papel} informou que pagou fora do app o valor do acordo da ${nRec}.`;
    case 'por_fora_confirmado':
      return `${Papel} confirmou que recebeu o pagamento fora do app do acordo da ${nRec}.`;
    case 'por_fora_negado':
      return `${Papel} negou ter recebido o pagamento fora do app do acordo da ${nRec}.`;
    case 'quitado':
      return `${Papel} quitou o acordo da ${nRec} depois do prazo.`;
    case 'reclamacao_encerrada':
      return `A ${nRec} foi encerrada: ${rec ? rotuloStatus(rec.status) : 'situação não informada'}.`;
    default:
      return e.evento;
  }
}

function instante(iso: string): number {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}

function linhasLinhaDoTempo(dados: DadosDossie): string[] {
  const eventos = (dados.linha_do_tempo ?? [])
    .map((e, i) => ({ e, i }))
    .sort((a, b) => instante(a.e.quando) - instante(b.e.quando) || a.i - b.i)
    .map(({ e }) => `${formatarDataHoraBrasilia(e.quando)} — ${textoDoEvento(e, dados.reclamacoes ?? [])}`);
  return eventos.length ? eventos : ['Nenhum evento registrado.'];
}

function linhasProvas(dados: DadosDossie): string[] {
  const provas = dados.provas ?? [];
  if (!provas.length) return ['Nenhuma prova registrada neste aluguel.'];
  const linhas: string[] = ['Fotos e vídeos registrados pelo app neste aluguel, na ordem do registro no servidor.', ''];
  for (const p of provas) {
    const rotulo = ROTULO_MOMENTO_DOSSIE[p.momento] ?? p.momento;
    let momento = rotulo;
    if (p.idreclamacao) {
      momento = /reclamação$/i.test(rotulo)
        ? `${rotulo} nº ${p.idreclamacao}`
        : `${rotulo} (reclamação nº ${p.idreclamacao})`;
    }
    const tipo = p.tipo === 'video' ? 'Vídeo' : p.tipo === 'foto' ? 'Foto' : p.tipo;
    linhas.push(`${momento} · ${tipo}`);
    linhas.push(`Enviada pela conta do ${papelMinusculo(p.autor)}${p.autor_id !== null && p.autor_id !== undefined ? ` (id AlugApp ${p.autor_id})` : ''}.`);
    linhas.push(`Impressão digital (SHA-256): ${p.sha256}`);
    const registro = formatarDataHoraBrasilia(p.registrado_em);
    if (p.desafio_emitido_em) {
      const inicio = p.tipo === 'video' ? 'Código falado emitido em' : 'Envio iniciado em';
      linhas.push(`${inicio} ${formatarDataHoraBrasilia(p.desafio_emitido_em)}; registro no servidor em ${registro}.`);
    } else {
      linhas.push(`Registro no servidor em ${registro}.`);
    }
    linhas.push(p.tsa_em ? `Carimbo de tempo: recebido em ${formatarDataHoraBrasilia(p.tsa_em)}.` : 'Carimbo de tempo: pendente');
    linhas.push(
      p.arquivo_apagado_em
        ? `Arquivo apagado em ${formatarDataBrasilia(p.arquivo_apagado_em)} (prazo de guarda).`
        : 'Arquivo guardado: baixe pelo app, em Provas do aluguel.',
    );
    linhas.push('');
  }
  linhas.pop();
  return linhas;
}

function linhaResposta(p: PropostaDossie): string {
  const em = p.respondida_em ? ` em ${formatarDataHoraBrasilia(p.respondida_em)}` : '';
  switch (p.resposta) {
    case 'aceita':
      return `Resposta: aceita${em}.`;
    case 'recusada':
      return `Resposta: recusada${em}.`;
    case 'contraproposta':
      return `Resposta: contraproposta${em}.`;
    case 'expirada':
      return 'Resposta: nenhuma até o prazo (proposta expirada).';
    case 'substituida':
      return `Resposta: substituída${em}, quando o dano foi acrescentado à reclamação.`;
    case null:
    case undefined:
    case '':
      return 'Resposta: aguardando.';
    default:
      return `Resposta: ${p.resposta}${em}.`;
  }
}

function linhasPropostas(dados: DadosDossie): string[] {
  const reclamacoes = [...(dados.reclamacoes ?? [])].sort((a, b) => instante(a.aberta_em) - instante(b.aberta_em));
  if (!reclamacoes.length) return ['Nenhuma reclamação registrada.'];
  const linhas: string[] = [];
  for (const r of reclamacoes) {
    if (linhas.length) linhas.push('');
    linhas.push(`Reclamação nº ${r.idreclamacao}, aberta pelo ${papelMinusculo(r.aberta_por)} em ${formatarDataHoraBrasilia(r.aberta_em)}.`);
    linhas.push(`Motivos: ${rotuloMotivos(r.motivos)}.`);
    if (r.descricao && r.descricao.trim()) linhas.push(`Descrição: ${r.descricao.trim()}`);
    if (r.teto_centavos !== null && r.teto_centavos !== undefined) {
      linhas.push(`Teto do valor pelo contrato: ${formatarCentavos(r.teto_centavos)}.`);
    }
    linhas.push(
      `Situação: ${rotuloStatus(r.status)}${r.encerrada_em ? ` (encerrada em ${formatarDataHoraBrasilia(r.encerrada_em)})` : ''}.`,
    );
    if (r.valor_acordado_centavos !== null && r.valor_acordado_centavos !== undefined) {
      linhas.push(`Valor acordado: ${formatarCentavos(r.valor_acordado_centavos)}.`);
    }
    const propostas = (dados.propostas ?? [])
      .filter((p) => p.idreclamacao === r.idreclamacao)
      .map((p, i) => ({ p, i }))
      .sort((a, b) => instante(a.p.criada_em) - instante(b.p.criada_em) || a.i - b.i)
      .map(({ p }) => p);
    if (!propostas.length) {
      linhas.push('Nenhuma proposta registrada.');
      continue;
    }
    for (const p of propostas) {
      linhas.push('');
      linhas.push(
        `Rodada ${p.rodada} — proposta do ${papelMinusculo(p.autor)} em ${formatarDataHoraBrasilia(p.criada_em)}: ${formatarCentavos(p.valor_centavos)}.`,
      );
      if (p.mensagem && p.mensagem.trim()) linhas.push(`Mensagem: "${p.mensagem.trim()}"`);
      if (p.prazo_em) linhas.push(`Prazo para responder: ${formatarDataHoraBrasilia(p.prazo_em)}.`);
      linhas.push(linhaResposta(p));
    }
  }
  return linhas;
}

function linhasMensagens(dados: DadosDossie): string[] {
  const ate = dados.mensagens_ate
    ? ` até o encerramento da reclamação nº ${dados.idreclamacao} (${formatarDataHoraBrasilia(dados.mensagens_ate)})`
    : '';
  const linhas = [`Mensagens do Chat deste aluguel, desde o pedido${ate}, com o horário do servidor.`, ''];
  const mensagens = (dados.mensagens ?? [])
    .map((m, i) => ({ m, i }))
    .sort((a, b) => instante(a.m.quando) - instante(b.m.quando) || a.i - b.i)
    .map(({ m }) => `${formatarDataHoraBrasilia(m.quando)} — ${contaDe(m.autor, m.autor_id)}: ${m.texto}`);
  if (!mensagens.length) return [linhas[0], '', 'Nenhuma mensagem no Chat deste aluguel nesse período.'];
  return linhas.concat(mensagens);
}

function linhasSobre(dados: DadosDossie, geradoEm: string): string[] {
  const para = dados.gerado_para;
  const quem = para
    ? `, a pedido da conta do ${papelMinusculo(para.papel)} (id AlugApp ${para.id})`
    : '';
  return [
    `Gerado em ${formatarDataHoraBrasilia(geradoEm)} (horário de Brasília)${quem}.`,
    'Este documento é um registro emitido pelo AlugApp com os dados guardados no app. O AlugApp não é parte do contrato de aluguel e não decide a disputa entre as partes.',
    'Os horários vêm do relógio do servidor do AlugApp e estão no horário de Brasília.',
    'Os arquivos de foto e vídeo não fazem parte deste documento. Cada parte pode baixá-los pelo app, em Provas do aluguel, enquanto estiverem guardados (1 ano depois do encerramento das reclamações deste aluguel). A impressão digital de cada arquivo, na seção Provas registradas, permite conferir que o arquivo baixado é o mesmo que foi registrado.',
    'A impressão digital (SHA-256) deste PDF fica registrada pelo AlugApp no momento em que ele é gerado. Para conferir que o arquivo não foi alterado, calcule o SHA-256 do PDF e compare com o registro do AlugApp.',
  ];
}

/**
 * As 8 seções do dossiê, na ordem de TITULOS_SECOES_DOSSIE, com o texto já
 * preparado para a fonte do PDF (paraTextoPdf). Cada linha é um parágrafo
 * (o PDF quebra as longas); linha vazia separa blocos.
 */
export function montarSecoesDossie(dados: DadosDossie, geradoEm: string): SecaoDossie[] {
  const linhas: string[][] = [
    linhasPartes(dados),
    linhasContrato(dados),
    linhasLinhaDoTempo(dados),
    linhasProvas(dados),
    [TEXTO_O_QUE_AS_PROVAS_PROVAM],
    linhasPropostas(dados),
    linhasMensagens(dados),
    linhasSobre(dados, geradoEm),
  ];
  return TITULOS_SECOES_DOSSIE.map((titulo, i) => ({
    titulo: paraTextoPdf(titulo),
    linhas: linhas[i].map((l) => paraTextoPdf(l)),
  }));
}
