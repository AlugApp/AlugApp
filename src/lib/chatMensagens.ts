export interface MensagemChatItem {
  idmensagem: number;
  idsolicitacao?: number;
  /** Mensagem de conversa antes do aluguel (tabela mensagem_conversa). */
  idconversa?: number;
  idremetente: number;
  conteudo: string;
  criado_em: string;
}

/** Os ids das tabelas mensagem e mensagem_conversa podem coincidir; a chave separa as duas. */
export function chaveMensagem(m: Pick<MensagemChatItem, 'idmensagem' | 'idconversa'>): string {
  return m.idconversa != null ? `c${m.idmensagem}` : `s${m.idmensagem}`;
}

const MESES_PT = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function obterChaveDiaLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'data-invalida';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Deduplica por mensagem (chaveMensagem) e ordena em ordem cronológica crescente (timestamp + idmensagem). */
export function ordenarMensagensCronologicamente<T extends MensagemChatItem>(lista: T[]): T[] {
  const mapa = new Map<string, T>();
  for (const item of lista) {
    mapa.set(chaveMensagem(item), item);
  }
  return Array.from(mapa.values()).sort((a, b) => {
    const ta = Date.parse(a.criado_em);
    const tb = Date.parse(b.criado_em);
    const validA = Number.isFinite(ta);
    const validB = Number.isFinite(tb);
    if (validA && validB && ta !== tb) return ta - tb;
    if (validA !== validB) return validA ? -1 : 1;
    return a.idmensagem - b.idmensagem;
  });
}

export function formatarRotuloDiaChat(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';

  const hojeKey = obterChaveDiaLocal(now.toISOString());
  const ontemDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12, 0, 0);
  const ontemKey = `${ontemDate.getFullYear()}-${pad2(ontemDate.getMonth() + 1)}-${pad2(ontemDate.getDate())}`;
  const msgKey = obterChaveDiaLocal(iso);

  if (msgKey === hojeKey) return 'Hoje';
  if (msgKey === ontemKey) return 'Ontem';
  return `${d.getDate()} de ${MESES_PT[d.getMonth()]} de ${d.getFullYear()}`;
}

export function formatarDataHoraEnvio(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';

  const hora = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const rotulo = formatarRotuloDiaChat(iso, now);
  if (rotulo === 'Hoje' || rotulo === 'Ontem') {
    return `${rotulo} às ${hora}`;
  }
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} às ${hora}`;
}

export function formatarDataHoraCompleta(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} às ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function agruparMensagensPorDia<T extends MensagemChatItem>(
  lista: T[],
  now: Date = new Date()
): Array<{ diaKey: string; diaLabel: string; mensagens: T[] }> {
  const ordenadas = ordenarMensagensCronologicamente(lista);
  const grupos: Array<{ diaKey: string; diaLabel: string; mensagens: T[] }> = [];

  for (const msg of ordenadas) {
    const diaKey = obterChaveDiaLocal(msg.criado_em);
    const ultimo = grupos[grupos.length - 1];
    if (!ultimo || ultimo.diaKey !== diaKey) {
      grupos.push({
        diaKey,
        diaLabel: formatarRotuloDiaChat(msg.criado_em, now),
        mensagens: [msg],
      });
    } else {
      ultimo.mensagens.push(msg);
    }
  }

  return grupos;
}
