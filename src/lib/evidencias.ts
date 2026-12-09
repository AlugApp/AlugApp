import { supabase } from './supabaseClient';
import { extensaoDoMime, tipoBase } from './gravacao';

/**
 * Provas do aluguel (RF050), só em aluguéis com contrato v2 ou maior.
 * Fluxo: evidencia-iniciar cria a prova no servidor (com o código de 4
 * dígitos, no vídeo) e devolve uma URL assinada de upload; o app envia o
 * arquivo ao bucket privado "evidencias"; evidencia-registrar confere o
 * arquivo, calcula o SHA-256 e grava a hora do servidor (até 15 min depois
 * de iniciar). Quem lê o arquivo pede uma URL assinada a evidencia-url.
 */

export type MomentoProva = 'entrega' | 'recebimento' | 'devolucao' | 'reclamacao' | 'devolucao_reclamacao' | 'livre';
export type TipoProva = 'foto' | 'video';

export interface ProvaRegistrada {
  id: string;
  momento: MomentoProva;
  tipo: TipoProva;
  autor: number;
  sha256: string;
  registrado_em: string;
  tsa_em: string | null;
  arquivo_apagado_em: string | null;
  /** Quando o servidor emitiu a prova (e o código, no vídeo). */
  desafio_emitido_em?: string;
  /** Reclamação que já usou esta prova (Entrega 3); nulo enquanto está livre. */
  idreclamacao?: number | null;
}

/** Igual nos Termos (seção "Provas do aluguel"), na tela de provas e no dossiê. */
export const TEXTO_O_QUE_AS_PROVAS_PROVAM =
  'Esta prova mostra que o arquivo, com a impressão digital indicada, foi enviado pela conta indicada entre a emissão do código e o registro no servidor, e que não foi alterado desde então. Com carimbo de tempo, uma entidade independente confirma que a impressão digital existia naquele horário. A prova não garante que o arquivo foi capturado pela câmera do app, quem segurava o celular, nem que o item mudou de mãos.';

export const MENSAGEM_PRAZO_VENCIDO = 'O tempo para enviar esta prova acabou. Grave de novo.';
const TRECHO_PRAZO_VENCIDO = 'O tempo para enviar esta prova acabou';
/** evidencia-registrar: 404 "Prova não encontrada." (a prova sumiu) ≠ 404 do arquivo ausente. */
const TRECHO_PROVA_SUMIU = 'Prova não encontrada';
const MENSAGEM_INICIAR_FALHOU = 'Não foi possível começar a prova. Confira a internet e tente de novo.';
const MENSAGEM_ENVIO_FALHOU = 'Não foi possível enviar o arquivo. Confira a internet e tente de novo.';
const MENSAGEM_REGISTRO_FALHOU = 'Não foi possível registrar a prova. Confira a internet e tente de novo.';
const MENSAGEM_ARQUIVO_RECUSADO = 'O arquivo foi recusado. Grave de novo.';
const MENSAGEM_REFAZER = 'Não foi possível continuar esta prova. Grave de novo.';
export const MENSAGEM_ERRO_LISTAR = 'Não foi possível carregar as provas. Tente novamente.';

const BUCKET = 'evidencias';
/** Colunas lidas pelo app, pelo nome (nunca o caminho no bucket nem o token do carimbo). */
const COLUNAS_PROVA = 'id, momento, tipo, autor, sha256, desafio_emitido_em, registrado_em, tsa_em, arquivo_apagado_em, idreclamacao';

/**
 * Provas iniciadas e ainda não registradas, por id: o caminho e o token da
 * URL assinada de upload. Permitem repetir o envio da mesma prova (mesmo id)
 * sem pedir outra ao servidor, dentro dos 15 minutos.
 */
const enviosPendentes = new Map<string, { path: string; token: string; enviado: boolean }>();

type ErroFuncao = { status: number | null; mensagem: string | null };

/** Status HTTP e a mensagem { error } de uma Edge Function que respondeu com erro. */
async function lerErroFuncao(error: unknown, data: unknown): Promise<ErroFuncao> {
  const erro = error as { context?: { status?: number; json?: () => Promise<any>; clone?: () => any } } | null;
  const contexto = erro?.context;
  const status = typeof contexto?.status === 'number' ? contexto.status : null;
  let mensagem: string | null = null;
  if (contexto && typeof contexto.json === 'function') {
    try {
      const leitor = typeof contexto.clone === 'function' ? contexto.clone() : contexto;
      const corpo = await leitor.json();
      if (corpo?.error) mensagem = String(corpo.error);
    } catch {
      // resposta sem JSON: fica só o status
    }
  }
  const doCorpo = (data as { error?: unknown } | null)?.error;
  if (!mensagem && doCorpo) mensagem = String(doCorpo);
  return { status, mensagem };
}

/** Recusa do servidor (4xx com mensagem): tentar de novo do mesmo jeito não adianta. */
function recusaDoServidor({ status, mensagem }: ErroFuncao): boolean {
  return status !== null && status >= 400 && status < 500 && Boolean(mensagem);
}

type ResultadoIniciar = { ok: true; id: string; codigo: string | null } | { ok: false; erro: string; podeRepetir: boolean };

/**
 * Cria a prova no servidor. No vídeo, o código vem daqui e tem de aparecer
 * na tela durante a gravação, por isso o app inicia antes de gravar.
 */
export async function iniciarProva(p: {
  idsolicitacao: number;
  momento: MomentoProva;
  tipo: TipoProva;
  extensao: 'jpg' | 'webm' | 'mp4';
}): Promise<ResultadoIniciar> {
  try {
    const { data, error } = await supabase.functions.invoke('evidencia-iniciar', {
      body: { idsolicitacao: p.idsolicitacao, momento: p.momento, tipo: p.tipo, extensao: p.extensao },
    });
    if (error || !data?.id || !data?.path || !data?.token) {
      const det = await lerErroFuncao(error, data);
      if (recusaDoServidor(det)) return { ok: false, erro: det.mensagem!, podeRepetir: false };
      return { ok: false, erro: MENSAGEM_INICIAR_FALHOU, podeRepetir: true };
    }
    const id = String(data.id);
    enviosPendentes.set(id, { path: String(data.path), token: String(data.token), enviado: false });
    return { ok: true, id, codigo: data.codigo ? String(data.codigo) : null };
  } catch {
    return { ok: false, erro: MENSAGEM_INICIAR_FALHOU, podeRepetir: true };
  }
}

/** O objeto já está no bucket (a resposta do envio anterior se perdeu). */
function jaEnviado(error: unknown): boolean {
  const e = error as { message?: string; statusCode?: string | number; error?: string } | null;
  return String(e?.statusCode ?? '') === '409' || /already exists|duplicate/i.test(`${e?.message ?? ''} ${e?.error ?? ''}`);
}

export type ResultadoEnvio =
  | { ok: true; prova: { id: string; sha256: string; carimbo: boolean; registrado_em: string } }
  | { ok: false; erro: string; podeRepetir: boolean; id?: string };

/**
 * Inicia (se ainda não foi), envia o arquivo à URL assinada e registra a
 * prova. Falha de rede devolve podeRepetir com o id: repetir com
 * idExistente usa a mesma prova. Prazo vencido ou arquivo recusado pedem
 * uma gravação nova (podeRepetir false).
 */
export async function enviarProva(p: {
  idsolicitacao: number;
  momento: MomentoProva;
  tipo: TipoProva;
  arquivo: Blob;
  mime: string;
  idExistente?: string;
}): Promise<ResultadoEnvio> {
  let id = p.idExistente;
  if (!id) {
    const iniciada = await iniciarProva({
      idsolicitacao: p.idsolicitacao,
      momento: p.momento,
      tipo: p.tipo,
      extensao: extensaoDoMime(p.mime),
    });
    if (!iniciada.ok) return iniciada;
    id = iniciada.id;
  }
  const envio = enviosPendentes.get(id);
  if (!envio) return { ok: false, erro: MENSAGEM_REFAZER, podeRepetir: false };

  if (!envio.enviado) {
    try {
      // Com Blob, o storage-js manda o tipo do próprio Blob (ignora contentType), e o
      // bucket só aceita o tipo base: 'video/webm', nunca 'video/webm;codecs=...'.
      const contentType = tipoBase(p.mime);
      const corpo = new Blob([p.arquivo], { type: contentType });
      const { error } = await supabase.storage
        .from(BUCKET)
        .uploadToSignedUrl(envio.path, envio.token, corpo, { contentType });
      if (error && !jaEnviado(error)) return { ok: false, erro: MENSAGEM_ENVIO_FALHOU, podeRepetir: true, id };
    } catch {
      return { ok: false, erro: MENSAGEM_ENVIO_FALHOU, podeRepetir: true, id };
    }
    envio.enviado = true;
  }

  try {
    const { data, error } = await supabase.functions.invoke('evidencia-registrar', { body: { id } });
    if (error || !data?.sha256) {
      const det = await lerErroFuncao(error, data);
      if (det.mensagem?.includes(TRECHO_PRAZO_VENCIDO)) {
        enviosPendentes.delete(id);
        return { ok: false, erro: MENSAGEM_PRAZO_VENCIDO, podeRepetir: false };
      }
      if (det.status === 404 && !det.mensagem?.includes(TRECHO_PROVA_SUMIU)) {
        // O arquivo não chegou ao bucket: repetir envia de novo.
        envio.enviado = false;
        return { ok: false, erro: MENSAGEM_ENVIO_FALHOU, podeRepetir: true, id };
      }
      if (det.status === 404) {
        // A prova não existe mais no servidor (pendente apagada): começa outra.
        enviosPendentes.delete(id);
        return { ok: false, erro: MENSAGEM_REFAZER, podeRepetir: false };
      }
      if (det.status === 422 || recusaDoServidor(det)) {
        enviosPendentes.delete(id);
        return { ok: false, erro: det.mensagem ?? MENSAGEM_ARQUIVO_RECUSADO, podeRepetir: false };
      }
      return { ok: false, erro: MENSAGEM_REGISTRO_FALHOU, podeRepetir: true, id };
    }
    enviosPendentes.delete(id);
    return {
      ok: true,
      prova: {
        id,
        sha256: String(data.sha256),
        carimbo: Boolean(data.carimbo),
        registrado_em: String(data.registrado_em ?? ''),
      },
    };
  } catch {
    return { ok: false, erro: MENSAGEM_REGISTRO_FALHOU, podeRepetir: true, id };
  }
}

/**
 * Provas registradas do aluguel (o servidor só mostra às partes as que já
 * têm registro), da mais antiga para a mais nova. Falha de leitura lança
 * erro: quem chama não pode tratar como "nenhuma prova".
 */
export async function listarProvas(idsolicitacao: number): Promise<ProvaRegistrada[]> {
  const { data, error } = await supabase
    .from('evidencia')
    .select(COLUNAS_PROVA)
    .eq('idsolicitacao', idsolicitacao)
    .not('registrado_em', 'is', null)
    .order('registrado_em', { ascending: true });
  if (error) throw new Error(error.message || MENSAGEM_ERRO_LISTAR);
  return ((data as unknown as ProvaRegistrada[] | null) ?? []).map((p) => ({ ...p, autor: Number(p.autor) }));
}

/** URL assinada (5 minutos) para abrir o arquivo, ou null se não puder. */
export async function urlProva(id: string): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke('evidencia-url', { body: { id } });
    if (error || !data?.url) return null;
    return String(data.url);
  } catch {
    return null;
  }
}

/** Provas obrigatórias de cada momento: foto e, quando o contrato exige, vídeo. */
const MOMENTOS_COM_EXIGENCIA: MomentoProva[] = ['entrega', 'recebimento', 'devolucao', 'reclamacao', 'devolucao_reclamacao'];

/**
 * Momentos da reclamação: o servidor (conferir_provas_reclamacao) só aceita
 * provas ainda sem reclamação, então as já usadas não contam como feitas.
 */
const MOMENTOS_DA_RECLAMACAO: MomentoProva[] = ['reclamacao', 'devolucao_reclamacao'];

/** O que ainda falta a este autor neste momento. Prova extra (livre) não tem obrigação. */
export function provasPendentes(
  lista: ProvaRegistrada[],
  momento: MomentoProva,
  autor: number,
  exigeVideo: boolean,
): TipoProva[] {
  if (!MOMENTOS_COM_EXIGENCIA.includes(momento)) return [];
  const exigidas: TipoProva[] = exigeVideo ? ['foto', 'video'] : ['foto'];
  const soLivres = MOMENTOS_DA_RECLAMACAO.includes(momento);
  return exigidas.filter(
    (tipo) =>
      !lista.some(
        (p) =>
          p.momento === momento &&
          p.tipo === tipo &&
          Number(p.autor) === autor &&
          p.registrado_em &&
          (!soLivres || p.idreclamacao == null),
      ),
  );
}
