/**
 * Gravação das provas do aluguel (RF050): só câmera ao vivo, no site e no
 * Android (WebView do Capacitor), com getUserMedia + MediaRecorder.
 * O servidor limita o vídeo pelo tamanho (até 10 MB); o app para em 60 s.
 */

export const LIMITE_VIDEO_SEGUNDOS = 60;
/** ~1 Mbps: 60 s de vídeo ficam perto de 7,5 MB, abaixo dos 10 MB do servidor. */
export const BITRATE_VIDEO = 1_000_000;

/** Câmera traseira, alvo 720p. Para foto não pede o microfone. */
export const RESTRICOES_CAMERA: MediaStreamConstraints = {
  video: {
    facingMode: 'environment',
    width: { ideal: 1280 },
    height: { ideal: 720 },
  },
  audio: false,
};

/** As restrições de getUserMedia para cada tipo: o vídeo também grava o som (código falado). */
export function restricoesDaCaptura(tipo: 'foto' | 'video'): MediaStreamConstraints {
  return { ...RESTRICOES_CAMERA, audio: tipo === 'video' };
}

const MIMES_VIDEO = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];

/** O primeiro formato que o navegador grava: WebM (VP8/Opus) e, no Safari, MP4. */
export function escolherMimeVideo(suporta: (m: string) => boolean): string | null {
  return MIMES_VIDEO.find((m) => suporta(m)) ?? null;
}

/** Formato de vídeo deste navegador, ou null quando ele não grava vídeo. */
export function mimeVideoDoNavegador(): string | null {
  if (typeof window === 'undefined') return null;
  const gravador = (window as { MediaRecorder?: { isTypeSupported?: (m: string) => boolean } }).MediaRecorder;
  if (!gravador || typeof gravador.isTypeSupported !== 'function') return null;
  return escolherMimeVideo((m) => {
    try {
      return Boolean(gravador.isTypeSupported!(m));
    } catch {
      return false;
    }
  });
}

/** 'video/webm;codecs=vp8,opus' → 'video/webm'. O upload e o servidor usam o tipo base. */
export function tipoBase(mime: string): string {
  return String(mime ?? '').split(';')[0].trim().toLowerCase();
}

export function extensaoDoMime(mime: string): 'jpg' | 'webm' | 'mp4' {
  const base = tipoBase(mime);
  if (base === 'video/webm') return 'webm';
  if (base === 'video/mp4') return 'mp4';
  return 'jpg';
}
