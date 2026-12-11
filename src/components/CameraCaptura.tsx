import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Circle, Square } from 'lucide-react';
import {
  BITRATE_VIDEO,
  LIMITE_VIDEO_SEGUNDOS,
  mimeVideoDoNavegador,
  restricoesDaCaptura,
} from '../lib/gravacao';
import type { TipoProva } from '../lib/evidencias';
import { isNativeApp } from '../lib/deepLink';
import { useDialogoAcessivel } from '../hooks/useDialogoAcessivel';

/**
 * Câmera ao vivo das provas (RF050). Só captura na hora: não existe seletor
 * de arquivo nem galeria. Foto = quadro do vídeo num canvas (JPEG); vídeo =
 * MediaRecorder, com o código do servidor na tela, parando sozinho em 60 s.
 * A câmera e o microfone são liberados ao capturar e ao fechar.
 */
interface CameraCapturaProps {
  tipo: TipoProva;
  /** Código de 4 dígitos do servidor, falado no começo do vídeo. */
  codigo?: string | null;
  onCapturado: (arquivo: Blob, mime: string) => void;
  onCancelar: () => void;
}

export const MENSAGEM_SEM_GRAVACAO = 'Este navegador não grava vídeo. Use o app AlugApp ou o Google Chrome.';

/**
 * Texto da falha ao abrir a câmera, pelo tipo do erro do getUserMedia: a
 * pessoa precisa saber se negou a permissão, se não há câmera ou se outro
 * app está com ela. Na foto não se fala de microfone (ela não o pede). No
 * app Android, a permissão negada de vez só volta pelas Configurações.
 */
export function mensagemErroCamera(erro: unknown, tipo: TipoProva, nativo: boolean): string {
  const nome = erro && typeof erro === 'object' && 'name' in erro ? String((erro as { name: unknown }).name) : '';
  const recursos = tipo === 'video' ? 'a câmera e o microfone' : 'a câmera';
  switch (nome) {
    // PermissionDeniedError: nome antigo do Chrome. SecurityError: a página não pode pedir.
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return nativo
        ? `O AlugApp não tem permissão para usar ${recursos}. Libere em Configurações > Apps > AlugApp > Permissões e tente de novo.`
        : `Permita o acesso ${tipo === 'video' ? 'à câmera e ao microfone' : 'à câmera'} para continuar. Se você negou antes, libere nas permissões do site (no ícone ao lado do endereço) e tente de novo.`;
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return tipo === 'video'
        ? 'Não encontramos câmera ou microfone neste aparelho.'
        : 'Não encontramos uma câmera neste aparelho.';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return `${tipo === 'video' ? 'A câmera ou o microfone está' : 'A câmera está'} em uso por outro app ou não respondeu. Feche os outros apps que usam a câmera e tente de novo.`;
    default:
      return 'Não foi possível abrir a câmera. Volte e tente de novo.';
  }
}

/** Navegador sem getUserMedia (antigo, ou a página fora de HTTPS). */
export const MENSAGEM_SEM_CAMERA = 'Este navegador não abre a câmera. Use o app AlugApp ou o Google Chrome atualizado.';
const MENSAGEM_FALHA_FOTO = 'Não foi possível tirar a foto. Tente de novo.';
const MENSAGEM_FALHA_VIDEO = 'Não foi possível gravar o vídeo. Tente de novo.';
const MENSAGEM_CAMERA_ABRINDO = 'A câmera ainda está abrindo. Tente de novo em instantes.';
/** Lado maior da foto: mantém o JPEG bem abaixo dos 5 MB do servidor. */
const LADO_MAXIMO_FOTO = 1920;

export default function CameraCaptura({ tipo, codigo, onCapturado, onCancelar }: CameraCapturaProps) {
  const painelRef = useRef<HTMLDivElement>(null);
  const cancelarRef = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const gravadorRef = useRef<MediaRecorder | null>(null);
  const pararRef = useRef<number | undefined>(undefined);
  const contadorRef = useRef<number | undefined>(undefined);
  const onCapturadoRef = useRef(onCapturado);
  onCapturadoRef.current = onCapturado;

  const [mimeVideo] = useState(() => (tipo === 'video' ? mimeVideoDoNavegador() : null));
  const semGravacao = tipo === 'video' && !mimeVideo;
  const [erro, setErro] = useState<string | null>(semGravacao ? MENSAGEM_SEM_GRAVACAO : null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [pronta, setPronta] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [processando, setProcessando] = useState(false);
  const [restante, setRestante] = useState(LIMITE_VIDEO_SEGUNDOS);

  useDialogoAcessivel(painelRef, { aoFechar: onCancelar, podeFechar: !gravando, focoInicial: cancelarRef });

  const liberarCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((faixa) => faixa.stop());
    streamRef.current = null;
  }, []);

  const limparTempos = useCallback(() => {
    window.clearTimeout(pararRef.current);
    window.clearInterval(contadorRef.current);
  }, []);

  // Abre a câmera (e o microfone, no vídeo). Ao fechar, para a gravação sem
  // entregar nada e libera as faixas, mesmo se a permissão chegar depois.
  useEffect(() => {
    if (semGravacao) return undefined;
    let fechada = false;
    const dispositivos = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!dispositivos || typeof dispositivos.getUserMedia !== 'function') {
      setErro(MENSAGEM_SEM_CAMERA);
      return undefined;
    }
    dispositivos
      .getUserMedia(restricoesDaCaptura(tipo))
      .then((stream) => {
        if (fechada) {
          stream.getTracks().forEach((faixa) => faixa.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          const tocando = video.play?.();
          if (tocando && typeof tocando.catch === 'function') tocando.catch(() => undefined);
        }
        setPronta(true);
      })
      .catch((e: unknown) => {
        if (!fechada) setErro(mensagemErroCamera(e, tipo, isNativeApp()));
      });
    return () => {
      fechada = true;
      limparTempos();
      const gravador = gravadorRef.current;
      if (gravador) {
        gravador.ondataavailable = null;
        gravador.onstop = null;
        if (gravador.state !== 'inactive') {
          try {
            gravador.stop();
          } catch {
            // já parado
          }
        }
      }
      liberarCamera();
    };
  }, [tipo, semGravacao, liberarCamera, limparTempos]);

  const tirarFoto = () => {
    const video = videoRef.current;
    if (!video || !pronta || processando) return;
    const largura = video.videoWidth;
    const altura = video.videoHeight;
    if (!largura || !altura) {
      setAviso(MENSAGEM_CAMERA_ABRINDO);
      return;
    }
    const escala = Math.min(1, LADO_MAXIMO_FOTO / Math.max(largura, altura));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(largura * escala);
    canvas.height = Math.round(altura * escala);
    const contexto = canvas.getContext('2d');
    if (!contexto) {
      setAviso(MENSAGEM_FALHA_FOTO);
      return;
    }
    contexto.drawImage(video, 0, 0, canvas.width, canvas.height);
    setAviso(null);
    setProcessando(true);
    canvas.toBlob(
      (foto) => {
        setProcessando(false);
        if (!foto) {
          setAviso(MENSAGEM_FALHA_FOTO);
          return;
        }
        liberarCamera();
        onCapturadoRef.current(foto, 'image/jpeg');
      },
      'image/jpeg',
      0.85,
    );
  };

  const pararGravacao = () => {
    const gravador = gravadorRef.current;
    if (gravador && gravador.state !== 'inactive') gravador.stop();
  };

  const gravar = () => {
    const stream = streamRef.current;
    if (!stream || !mimeVideo || gravando) return;
    let gravador: MediaRecorder;
    try {
      gravador = new MediaRecorder(stream, { mimeType: mimeVideo, videoBitsPerSecond: BITRATE_VIDEO });
    } catch {
      setAviso(MENSAGEM_FALHA_VIDEO);
      return;
    }
    const pedacos: Blob[] = [];
    gravador.ondataavailable = (e: BlobEvent) => {
      if (e.data && e.data.size > 0) pedacos.push(e.data);
    };
    gravador.onstop = () => {
      limparTempos();
      setGravando(false);
      gravadorRef.current = null;
      if (pedacos.length === 0) {
        setAviso(MENSAGEM_FALHA_VIDEO);
        return;
      }
      const mime = gravador.mimeType || mimeVideo;
      liberarCamera();
      onCapturadoRef.current(new Blob(pedacos, { type: mime }), mime);
    };
    gravadorRef.current = gravador;
    setAviso(null);
    setRestante(LIMITE_VIDEO_SEGUNDOS);
    try {
      gravador.start(1000);
    } catch {
      gravadorRef.current = null;
      setAviso(MENSAGEM_FALHA_VIDEO);
      return;
    }
    setGravando(true);
    pararRef.current = window.setTimeout(pararGravacao, LIMITE_VIDEO_SEGUNDOS * 1000);
    contadorRef.current = window.setInterval(() => setRestante((s) => Math.max(0, s - 1)), 1000);
  };

  const titulo = tipo === 'foto' ? 'Foto do item' : 'Vídeo do item';

  return (
    <div
      ref={painelRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-captura-titulo"
      className="fixed inset-0 z-[95] bg-black text-white flex flex-col"
    >
      <div className="px-4 pt-3 pb-2 flex-shrink-0">
        <h2 id="camera-captura-titulo" className="text-base font-bold">{titulo}</h2>
        {!erro && (
          <p className="text-xs text-gray-300 mt-0.5">
            {tipo === 'foto'
              ? 'Enquadre o item inteiro e toque em "Tirar foto".'
              : `Toque em "Gravar", diga o código em voz alta e mostre o item por todos os lados. A gravação para sozinha em ${LIMITE_VIDEO_SEGUNDOS} segundos.`}
          </p>
        )}
      </div>

      <div className="relative flex-1 min-h-0 bg-black">
        {!erro && (
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            aria-label="Imagem da câmera"
            className="w-full h-full object-contain"
          />
        )}
        {tipo === 'video' && codigo && !erro && (
          <p className="absolute top-3 inset-x-3 text-center text-2xl sm:text-3xl font-extrabold tracking-wide bg-black/60 rounded-xl px-3 py-2">
            {`Diga em voz alta: ${codigo.split('').join(' ')}`}
          </p>
        )}
        {gravando && (
          <p className="absolute bottom-3 left-3 flex items-center gap-1.5 text-sm font-semibold bg-red-600/90 rounded-full px-3 py-1">
            <Circle className="w-3 h-3 fill-white" aria-hidden="true" />
            {`Gravando · faltam ${restante} s`}
          </p>
        )}
        {erro && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <p role="alert" className="text-center text-sm bg-white text-red-700 rounded-xl px-4 py-3 max-w-sm">
              {erro}
            </p>
          </div>
        )}
      </div>

      <div className="px-4 pt-3 pb-5 flex-shrink-0 space-y-2 bg-black">
        {aviso && (
          <p role="alert" className="text-xs text-center text-amber-200">
            {aviso}
          </p>
        )}
        <div className="flex gap-2">
          <button
            ref={cancelarRef}
            type="button"
            onClick={onCancelar}
            className="flex-1 py-3 rounded-xl border border-white/40 text-sm font-semibold hover:bg-white/10 transition"
          >
            {erro ? 'Voltar' : 'Cancelar'}
          </button>
          {!erro && tipo === 'foto' && (
            <button
              type="button"
              onClick={tirarFoto}
              disabled={!pronta || processando}
              className="flex-1 py-3 rounded-xl bg-blue-600 text-sm font-semibold hover:bg-blue-700 transition disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <Camera className="w-4 h-4" aria-hidden="true" />
              Tirar foto
            </button>
          )}
          {!erro && tipo === 'video' && !gravando && (
            <button
              type="button"
              onClick={gravar}
              disabled={!pronta}
              className="flex-1 py-3 rounded-xl bg-red-600 text-sm font-semibold hover:bg-red-700 transition disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <Circle className="w-4 h-4 fill-white" aria-hidden="true" />
              Gravar
            </button>
          )}
          {!erro && tipo === 'video' && gravando && (
            <button
              type="button"
              onClick={pararGravacao}
              className="flex-1 py-3 rounded-xl bg-white text-gray-900 text-sm font-semibold hover:bg-gray-100 transition flex items-center justify-center gap-2"
            >
              <Square className="w-4 h-4 fill-gray-900" aria-hidden="true" />
              Parar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
