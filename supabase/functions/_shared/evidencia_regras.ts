// Regras das provas do aluguel (foto e vídeo), sem nenhum import: o Deno usa este
// arquivo pelas Edge Functions evidencia-* e o Jest do app o importa
// (src/lib/__tests__/evidenciaRegras.test.ts). Quem decide de verdade a janela e o
// registro é o banco (evidencia_registrar_server); aqui ficam as conferências que a
// Edge Function faz antes de chamar o banco e o pedido de carimbo de tempo RFC 3161.

export const LIMITES_PROVA = {
  videoMaxBytes: 10485760, // 10 MB
  fotoMaxBytes: 5242880, // 5 MB
  janelaMs: 900000, // 15 min entre a emissão do desafio e o registro
} as const;

export type TipoProva = 'foto' | 'video';

export const MENSAGEM_PRAZO_VENCIDO = 'O tempo para enviar esta prova acabou. Grave de novo.';

/** Tipo base do MIME, sem parâmetros (`video/webm;codecs=vp8` → `video/webm`). */
export function mimeBase(mime: string): string {
  return String(mime ?? '').split(';')[0].trim().toLowerCase();
}

/** Devolve a mensagem de recusa do arquivo, ou null quando ele pode ser registrado. */
export function validarArquivoProva(tipo: TipoProva, mime: string, tamanho: number): string | null {
  const base = mimeBase(mime);
  if (tipo === 'foto') {
    if (base !== 'image/jpeg') return 'Formato de foto não aceito.';
  } else if (base !== 'video/webm' && base !== 'video/mp4') {
    return 'Formato de vídeo não aceito.';
  }
  if (!Number.isFinite(tamanho) || tamanho <= 0) return 'O arquivo da prova está vazio.';
  if (tipo === 'foto' && tamanho > LIMITES_PROVA.fotoMaxBytes) return 'A foto passou de 5 MB.';
  if (tipo === 'video' && tamanho > LIMITES_PROVA.videoMaxBytes) return 'O vídeo passou de 10 MB.';
  return null;
}

/** true se `agora` está entre a emissão do desafio e 15 min depois (inclusive). */
export function dentroDaJanela(desafioEmitidoEm: string, agora: Date): boolean {
  const emitido = Date.parse(normalizarTimestamp(desafioEmitidoEm));
  const instante = agora.getTime();
  if (!Number.isFinite(emitido) || !Number.isFinite(instante)) return false;
  const passou = instante - emitido;
  return passou >= 0 && passou <= LIMITES_PROVA.janelaMs;
}

/**
 * true só quando `agora` já passou da janela de 15 min mais `folgaMs`. Data ilegível
 * → false (quem decide é o banco). Serve à Edge Function para não baixar à toa um
 * arquivo que o banco vai recusar; a folga cobre a diferença entre os relógios.
 */
export function prazoVencido(desafioEmitidoEm: string, agora: Date, folgaMs = 0): boolean {
  const emitido = Date.parse(normalizarTimestamp(desafioEmitidoEm));
  const instante = agora.getTime();
  if (!Number.isFinite(emitido) || !Number.isFinite(instante)) return false;
  return instante - emitido > LIMITES_PROVA.janelaMs + folgaMs;
}

// O PostgREST devolve timestamptz em ISO 8601; o formato de texto do Postgres
// ('2026-12-08 10:00:00.123456+00') também é aceito.
function normalizarTimestamp(valor: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(
    String(valor ?? '').trim(),
  );
  if (!m) return String(valor ?? '');
  const fracao = m[3] ? m[3].slice(0, 4) : '';
  let fuso = m[4] ?? 'Z';
  if (/^[+-]\d{2}$/.test(fuso)) fuso += ':00';
  else if (/^[+-]\d{4}$/.test(fuso)) fuso = `${fuso.slice(0, 3)}:${fuso.slice(3)}`;
  return `${m[1]}T${m[2]}${fracao}${fuso}`;
}

// TimeStampReq (RFC 3161) em DER: SEQUENCE { version 1, messageImprint { sha256, hash },
// certReq TRUE }, sem nonce e sem política.
const PREFIXO_PEDIDO_TSA = [
  0x30, 0x39, // SEQUENCE, 57 bytes
  0x02, 0x01, 0x01, // version = 1
  0x30, 0x31, // MessageImprint, 49 bytes
  0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, // sha256, NULL
  0x04, 0x20, // OCTET STRING, 32 bytes
];
const SUFIXO_PEDIDO_TSA = [0x01, 0x01, 0xff]; // certReq = TRUE

/** Pedido de carimbo de tempo RFC 3161 para um hash SHA-256 (32 bytes). */
export function montarPedidoTsa(sha256: Uint8Array): Uint8Array {
  if (!sha256 || sha256.length !== 32) {
    throw new Error('O hash SHA-256 precisa ter 32 bytes.');
  }
  const pedido = new Uint8Array(PREFIXO_PEDIDO_TSA.length + 32 + SUFIXO_PEDIDO_TSA.length);
  pedido.set(PREFIXO_PEDIDO_TSA, 0);
  pedido.set(sha256, PREFIXO_PEDIDO_TSA.length);
  pedido.set(SUFIXO_PEDIDO_TSA, PREFIXO_PEDIDO_TSA.length + 32);
  return pedido;
}

// Lê o comprimento DER que começa em `pos`. Devolve a posição do conteúdo.
function inicioDoConteudo(bytes: Uint8Array, pos: number): number | null {
  if (pos >= bytes.length) return null;
  const primeiro = bytes[pos];
  if (primeiro < 0x80) return pos + 1;
  const n = primeiro & 0x7f;
  if (n === 0 || n > 4 || pos + n >= bytes.length) return null;
  return pos + 1 + n;
}

function contemSequencia(bytes: Uint8Array, trecho: Uint8Array): boolean {
  if (trecho.length === 0) return true;
  for (let i = 0; i + trecho.length <= bytes.length; i++) {
    let igual = true;
    for (let j = 0; j < trecho.length; j++) {
      if (bytes[i + j] !== trecho[j]) {
        igual = false;
        break;
      }
    }
    if (igual) return true;
  }
  return false;
}

/**
 * true se a TimeStampResp traz status 0 (granted) ou 1 (grantedWithMods).
 * TimeStampResp ::= SEQUENCE { status PKIStatusInfo, timeStampToken OPTIONAL };
 * PKIStatusInfo ::= SEQUENCE { status INTEGER, statusString OPTIONAL, failInfo OPTIONAL }.
 * Com `sha256Esperado`, também exige que o carimbo traga aquele hash (o TSTInfo
 * guarda o hash pedido sem alteração).
 */
export function respostaTsaConcedida(resposta: Uint8Array, sha256Esperado?: Uint8Array): boolean {
  if (!resposta || resposta.length < 2 || resposta[0] !== 0x30) return false;
  const inicioStatusInfo = inicioDoConteudo(resposta, 1);
  if (inicioStatusInfo === null || resposta[inicioStatusInfo] !== 0x30) return false;
  const inicioStatus = inicioDoConteudo(resposta, inicioStatusInfo + 1);
  if (inicioStatus === null || inicioStatus + 2 >= resposta.length) return false;
  if (resposta[inicioStatus] !== 0x02 || resposta[inicioStatus + 1] !== 0x01) return false;
  const status = resposta[inicioStatus + 2];
  if (status !== 0 && status !== 1) return false;
  if (sha256Esperado && !contemSequencia(resposta, sha256Esperado)) return false;
  return true;
}

/** Bytes em hexadecimal minúsculo. */
export function paraHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
  }
  return hex;
}

/** Hexadecimal (como o sha256 gravado) em bytes; null se não for hexadecimal válido. */
export function deHex(hex: string): Uint8Array | null {
  const limpo = String(hex ?? '');
  if (limpo.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(limpo)) return null;
  const bytes = new Uint8Array(limpo.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(limpo.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

const ALFABETO_BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Bytes em base64 padrão (com `=`), para guardar o carimbo de tempo. */
export function paraBase64(bytes: Uint8Array): string {
  const partes: string[] = [];
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    partes.push(
      ALFABETO_BASE64[(n >> 18) & 63] + ALFABETO_BASE64[(n >> 12) & 63] +
        ALFABETO_BASE64[(n >> 6) & 63] + ALFABETO_BASE64[n & 63],
    );
  }
  const resto = bytes.length - i;
  if (resto === 1) {
    const n = bytes[i] << 16;
    partes.push(ALFABETO_BASE64[(n >> 18) & 63] + ALFABETO_BASE64[(n >> 12) & 63] + '==');
  } else if (resto === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    partes.push(
      ALFABETO_BASE64[(n >> 18) & 63] + ALFABETO_BASE64[(n >> 12) & 63] + ALFABETO_BASE64[(n >> 6) & 63] + '=',
    );
  }
  return partes.join('');
}

/** Código de desafio de 4 dígitos (o banco gera o código de verdade; este serve a testes e manutenção). */
export function gerarCodigoDesafio(aleatorio: () => number): string {
  const n = Math.min(9999, Math.max(0, Math.floor(aleatorio() * 10000)));
  return String(Number.isFinite(n) ? n : 0).padStart(4, '0');
}

export const MENSAGEM_FORMATO_ARQUIVO = 'Formato de arquivo não aceito.';

/**
 * true se os primeiros bytes são do formato declarado (o Content-Type do upload
 * é só declarado por quem envia): JPEG `FF D8 FF`; WebM `1A 45 DF A3` (EBML);
 * MP4 `ftyp` nos bytes 4 a 7. Outro MIME → false.
 */
export function assinaturaConfere(mime: string, bytes: Uint8Array): boolean {
  const comeca = (inicio: number, esperado: number[]) => {
    if (!bytes || bytes.length < inicio + esperado.length) return false;
    for (let i = 0; i < esperado.length; i++) {
      if (bytes[inicio + i] !== esperado[i]) return false;
    }
    return true;
  };
  switch (mimeBase(mime)) {
    case 'image/jpeg':
      return comeca(0, [0xff, 0xd8, 0xff]);
    case 'video/webm':
      return comeca(0, [0x1a, 0x45, 0xdf, 0xa3]);
    case 'video/mp4':
      return comeca(4, [0x66, 0x74, 0x79, 0x70]);
    default:
      return false;
  }
}

/** true se o valor tem o formato de um uuid (id de uma prova). */
export function ehIdProva(valor: unknown): valor is string {
  return typeof valor === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor);
}

/**
 * true se o erro do banco é uma regra recusando o pedido (raise exception com
 * mensagem para a pessoa). As funções das provas (20261221_evidencias) usam 22023,
 * 42501 e P0002; P0001 é o código padrão de raise exception. Falhas de conexão, de
 * função ausente (PGRST…), de constraint e afins ficam de fora e viram erro interno.
 */
export function ehErroDeRegra(codigo: unknown): boolean {
  return codigo === '22023' || codigo === '42501' || codigo === 'P0002' || codigo === 'P0001';
}

/**
 * true se o erro de evidencia_registrar_server é a recusa da própria prova
 * (22023: já registrada, prazo, formato, tamanho, hash; P0002: prova não
 * encontrada). Só nesse caso a Edge Function apaga o arquivo enviado; qualquer
 * outro erro mantém o arquivo para a pessoa tentar de novo.
 */
export function ehRecusaDoRegistro(codigo: unknown): boolean {
  return codigo === '22023' || codigo === 'P0002';
}

/**
 * true se o erro do Storage (StorageApiError) é "objeto não encontrado": status
 * HTTP 400 ou 404 com statusCode '404', código NoSuchKey/not_found ou mensagem
 * "not found". Outros erros (rede, permissão, 5xx) → false.
 */
export function ehObjetoNaoEncontrado(erro: unknown): boolean {
  if (!erro || typeof erro !== 'object') return false;
  const e = erro as { status?: unknown; statusCode?: unknown; error?: unknown; message?: unknown };
  const status = Number(e.status);
  if (status !== 400 && status !== 404) return false;
  if (String(e.statusCode ?? '') === '404') return true;
  const texto = `${String(e.statusCode ?? '')} ${String(e.error ?? '')} ${String(e.message ?? '')}`;
  return /not[_ ]?found|NoSuchKey/i.test(texto);
}
