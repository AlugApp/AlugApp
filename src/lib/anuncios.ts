import { supabase } from './supabaseClient';
import { STATUS_ALUGUEL_ATIVOS_E_PENDENTES } from './aluguel';

/**
 * Exclusão lógica de anúncio (RF021).
 *
 * Excluir um anúncio só preenche item.excluido_em. O item continua no banco,
 * então o histórico de aluguéis, os pagamentos, o chat, as fotos e as
 * avaliações continuam ligados a ele. A busca, Meus Anúncios e as contagens
 * do anunciante escondem os anúncios removidos.
 * Regras no banco: supabase/migrations/20261204_item_exclusao_logica.sql.
 */

export const MENSAGEM_ANUNCIO_EM_USO =
  'Este anúncio possui uma solicitação pendente ou um aluguel ativo em andamento e não pode ser excluído até ser concluído ou cancelado.';

export const CONFIRMACAO_EXCLUIR_ANUNCIO =
  'Ele deixa de aparecer na busca e em Meus Anúncios. ' +
  'O histórico de aluguéis, as conversas e os pagamentos continuam guardados.';

export const SUCESSO_EXCLUIR_ANUNCIO =
  'Os aluguéis feitos com ele continuam no seu Histórico.';

export type ResultadoExclusao = { ok: true } | { ok: false; mensagem: string };

/** Pendente ou em andamento: enquanto houver um, o anúncio não pode ser excluído. */
export async function anuncioTemAluguelEmAberto(iditem: number): Promise<boolean> {
  const { data } = await supabase
    .from('solicitacao_aluguel')
    .select('idsolicitacao')
    .eq('iditem', iditem)
    .in('status', [...STATUS_ALUGUEL_ATIVOS_E_PENDENTES])
    .limit(1);
  return !!data && data.length > 0;
}

export async function excluirAnuncio(iditem: number, idlocador: string): Promise<ResultadoExclusao> {
  const { data, error } = await supabase
    .from('item')
    .update({ excluido_em: new Date().toISOString() })
    .eq('iditem', iditem)
    .eq('idlocador', idlocador)
    .select('iditem');

  if (error) {
    // trg_item_exclusao_logica recusa quando um pedido entrou depois da checagem da tela.
    if (/aluguéis ativos/i.test(error.message || '')) {
      return { ok: false, mensagem: MENSAGEM_ANUNCIO_EM_USO };
    }
    return { ok: false, mensagem: 'Não foi possível excluir o anúncio: ' + error.message };
  }
  if (!data || data.length === 0) {
    return { ok: false, mensagem: 'Você não tem permissão para excluir este anúncio.' };
  }
  return { ok: true };
}

// ── Validade do anúncio (#198) ────────────────────────────────────────────────
//
// O anúncio vale 1 ano (item.expira_em). Depois disso sai do Início, não aceita
// pedido novo e aparece como "Expirado" em Meus Anúncios, com "Renovar por
// mais 1 ano". Regras no banco: supabase/migrations/20261209_anuncio_validade.sql.

/** A partir de quantos dias antes do fim o app oferece a renovação. */
export const DIAS_AVISO_RENOVACAO = 30;

const pad2 = (n: number) => String(n).padStart(2, '0');
const isoLocal = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** 'AAAA-MM-DD' → 'DD/MM/AAAA'. */
export function formatarDataBR(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-');
  return a && m && d ? `${d}/${m}/${a}` : iso;
}

/** Anúncio sem data de validade (antes da migration) nunca expira. */
export function anuncioExpirado(expiraEm: string | null | undefined, agora: Date = new Date()): boolean {
  if (!expiraEm) return false;
  const fim = new Date(expiraEm).getTime();
  return Number.isFinite(fim) && fim <= agora.getTime();
}

/** Último dia do anúncio no fuso do aparelho ('AAAA-MM-DD'), ou null sem validade. */
export function ultimoDiaAnuncio(expiraEm: string | null | undefined): string | null {
  if (!expiraEm) return null;
  const d = new Date(expiraEm);
  return Number.isFinite(d.getTime()) ? isoLocal(d) : null;
}

/** Dias inteiros até expirar (0 quando já expirou), ou null sem validade. */
export function diasParaExpirar(expiraEm: string | null | undefined, agora: Date = new Date()): number | null {
  if (!expiraEm) return null;
  const fim = new Date(expiraEm).getTime();
  if (!Number.isFinite(fim)) return null;
  return Math.max(0, Math.ceil((fim - agora.getTime()) / 86_400_000));
}

/** Expirado ou perto de expirar: Meus Anúncios mostra "Renovar por mais 1 ano". */
export function podeRenovar(expiraEm: string | null | undefined, agora: Date = new Date()): boolean {
  const dias = diasParaExpirar(expiraEm, agora);
  return dias !== null && dias <= DIAS_AVISO_RENOVACAO;
}

/** Filtro "Data do anúncio" do Início: de 1 ano atrás até hoje (anúncio mais antigo já expirou). */
export function limitesFiltroDataAnuncio(hoje: Date = new Date()): { min: string; max: string } {
  const min = new Date(hoje.getFullYear() - 1, hoje.getMonth(), hoje.getDate());
  return { min: isoLocal(min), max: isoLocal(hoje) };
}

export function validarFiltroDataAnuncio(de: string, ate: string, hoje: Date = new Date()): string | null {
  const { min, max } = limitesFiltroDataAnuncio(hoje);
  if ((de && de < min) || (ate && ate < min)) {
    return `Os anúncios valem 1 ano: escolha datas a partir de ${formatarDataBR(min)}.`;
  }
  if ((de && de > max) || (ate && ate > max)) return 'A data do anúncio não pode ser depois de hoje.';
  if (de && ate && de > ate) return 'A data inicial deve ser igual ou anterior à final.';
  return null;
}

/** Coluna ainda não criada (app publicado antes da migration). */
export function ehErroColunaAusente(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && (error.code === '42703' || /expira_em/.test(error.message || ''));
}

export type ResultadoRenovacao = { ok: true; expiraEm: string } | { ok: false; mensagem: string };

/**
 * Renova por mais 1 ano. O app só pede: o gatilho trg_item_validade troca a
 * data por "agora + 1 ano" na hora do servidor.
 */
export async function renovarAnuncio(iditem: number, idlocador: string): Promise<ResultadoRenovacao> {
  const pedido = new Date();
  pedido.setFullYear(pedido.getFullYear() + 1);
  const { data, error } = await supabase
    .from('item')
    .update({ expira_em: pedido.toISOString() })
    .eq('iditem', iditem)
    .eq('idlocador', idlocador)
    .select('iditem, expira_em');

  if (error) return { ok: false, mensagem: 'Não foi possível renovar o anúncio: ' + error.message };
  if (!data || data.length === 0) return { ok: false, mensagem: 'Você não tem permissão para renovar este anúncio.' };
  return { ok: true, expiraEm: String(data[0].expira_em) };
}

// ── Fotos do anúncio ──────────────────────────────────────────────────────────

/**
 * Resultado do envio de uma foto: `url` quando o arquivo já está no Storage,
 * `idfoto` quando a linha em fotoitem também foi confirmada. Sem `idfoto`, a
 * foto conta como não enviada; a tela guarda a `url` e a devolve na nova
 * tentativa, para não subir o arquivo de novo nem gravar a linha duas vezes.
 */
export type EnvioFoto = { idfoto?: number; url?: string };

/**
 * idfoto da linha de fotoitem com esta url no anúncio: null se não há,
 * undefined se a leitura falhou (aí não dá para saber se ela foi gravada).
 */
export async function buscarFotoRegistrada(iditem: number, url: string): Promise<number | null | undefined> {
  try {
    const { data, error } = await supabase
      .from('fotoitem')
      .select('idfoto')
      .eq('iditem', iditem)
      .eq('url_foto', url)
      .limit(1);
    if (error || !Array.isArray(data)) return undefined;
    return data.length > 0 ? Number((data[0] as { idfoto: number }).idfoto) : null;
  } catch {
    return undefined;
  }
}

/**
 * Sobe uma foto do anúncio e grava em fotoitem na posição `ordem`, para a
 * tela contar e avisar quais fotos não subiram (A6 da varredura). O nome do
 * arquivo começa pelo id do anúncio porque o Storage só aceita foto de
 * anúncio do próprio dono (20261213_varredura_seguranca.sql): por isso o
 * anúncio é criado antes.
 *
 * Com `urlJaEnviada` (o arquivo subiu numa tentativa anterior, mas a linha
 * não foi confirmada), não sobe de novo: a linha pode ter sido gravada com a
 * resposta perdida no caminho, então primeiro procura por ela; só grava se
 * não achar. Se nem a procura responder, não grava, para não duplicar a foto.
 */
export async function enviarFotoAnuncio(
  iditem: number, arquivo: File, ordem: number, urlJaEnviada?: string,
): Promise<EnvioFoto> {
  if (urlJaEnviada) {
    const existente = await buscarFotoRegistrada(iditem, urlJaEnviada);
    if (existente === undefined) return { url: urlJaEnviada };
    if (existente !== null) return { idfoto: existente, url: urlJaEnviada };
    return registrarFotoAnuncio(iditem, urlJaEnviada, ordem);
  }
  try {
    const nome = `${iditem}-${Date.now()}-${ordem}`;
    const { error: erroEnvio } = await supabase.storage.from('items').upload(nome, arquivo);
    if (erroEnvio) return {};
    const url = `https://${String(process.env.REACT_APP_SUPABASE_URL).replace('https://', '')}/storage/v1/object/public/items/${nome}`;
    return registrarFotoAnuncio(iditem, url, ordem);
  } catch {
    return {};
  }
}

/**
 * Grava em fotoitem a foto cujo arquivo já está no Storage. Para quem já
 * procurou a linha (buscarFotoRegistrada) e não achou; senão, use enviarFotoAnuncio.
 */
export async function registrarFotoAnuncio(iditem: number, url: string, ordem: number): Promise<EnvioFoto> {
  try {
    const { data, error } = await supabase
      .from('fotoitem')
      .insert([{ iditem, url_foto: url, ordem_exibicao: ordem }])
      .select('idfoto')
      .single();
    if (error || !data) return { url };
    return { idfoto: Number((data as { idfoto: number }).idfoto), url };
  } catch {
    return { url };
  }
}

/** Posições das fotos na tela, para a mensagem: "foto 2", "fotos 1 e 3", "fotos 1, 2 e 4". */
export function descreverFotos(posicoes: number[]): string {
  if (posicoes.length <= 1) return `foto ${posicoes[0] ?? ''}`.trim();
  return `fotos ${posicoes.slice(0, -1).join(', ')} e ${posicoes[posicoes.length - 1]}`;
}
