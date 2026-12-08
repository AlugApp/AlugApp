import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle, ShieldCheck, Video, X } from 'lucide-react';
import CameraCaptura, { MENSAGEM_SEM_GRAVACAO } from './CameraCaptura';
import { extensaoDoMime, LIMITE_VIDEO_SEGUNDOS, mimeVideoDoNavegador } from '../lib/gravacao';
import {
  enviarProva,
  iniciarProva,
  listarProvas,
  MENSAGEM_ERRO_LISTAR,
  MomentoProva,
  ProvaRegistrada,
  provasPendentes,
  TipoProva,
} from '../lib/evidencias';
import { useDialogoAcessivel } from '../hooks/useDialogoAcessivel';

/**
 * Provas de um momento do aluguel (RF050, contrato v2 ou maior): mostra o
 * que falta (foto e, quando o contrato exige, vídeo), abre a câmera para
 * cada uma, envia e registra. Quando nada mais falta, chama onConcluido uma
 * vez; quem chamou muda o status do aluguel. No momento "livre" (prova
 * extra) nada é obrigatório: a pessoa registra quantas quiser.
 */
interface RegistroProvasProps {
  idsolicitacao: number;
  momento: MomentoProva;
  autor: number;
  exigeVideo: boolean;
  onConcluido: () => void;
  onFechar: () => void;
}

const TITULOS: Partial<Record<MomentoProva, string>> = {
  entrega: 'Provas da entrega',
  recebimento: 'Provas do recebimento',
  devolucao: 'Provas da devolução',
  livre: 'Prova extra',
};

const EXPLICACOES: Partial<Record<MomentoProva, string>> = {
  entrega: 'Antes de entregar, registre o estado do item com a câmera do app.',
  recebimento: 'Ao receber, registre o estado do item com a câmera do app para confirmar o recebimento.',
  devolucao: 'Antes de devolver, registre o estado do item com a câmera do app.',
  livre: 'Registre uma foto ou um vídeo do item a qualquer momento do aluguel. A outra parte também vê.',
};

const ROTULO_ITEM: Record<TipoProva, string> = {
  foto: 'Foto do item',
  video: `Vídeo do item (até ${LIMITE_VIDEO_SEGUNDOS} s, com o código falado)`,
};

type Captura = { tipo: TipoProva; codigo: string | null; id?: string };
type Envio = {
  tipo: TipoProva;
  arquivo: Blob;
  mime: string;
  id?: string;
  estado: 'enviando' | 'falhou';
  erro?: string;
  podeRepetir?: boolean;
};

export default function RegistroProvas({
  idsolicitacao,
  momento,
  autor,
  exigeVideo,
  onConcluido,
  onFechar,
}: RegistroProvasProps) {
  const painelRef = useRef<HTMLDivElement>(null);
  const fecharRef = useRef<HTMLButtonElement>(null);
  const concluidoRef = useRef(false);
  const onConcluidoRef = useRef(onConcluido);
  onConcluidoRef.current = onConcluido;

  const [provas, setProvas] = useState<ProvaRegistrada[] | null>(null);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [captura, setCaptura] = useState<Captura | null>(null);
  const [envio, setEnvio] = useState<Envio | null>(null);
  const [iniciando, setIniciando] = useState<TipoProva | null>(null);
  const [erroInicio, setErroInicio] = useState<string | null>(null);

  const ocupado = envio?.estado === 'enviando' || iniciando !== null;
  useDialogoAcessivel(painelRef, {
    aoFechar: onFechar,
    podeFechar: !ocupado,
    ativo: captura === null,
    focoInicial: fecharRef,
  });

  const carregar = useCallback(async () => {
    setErroCarga(null);
    try {
      setProvas(await listarProvas(idsolicitacao));
    } catch {
      setErroCarga(MENSAGEM_ERRO_LISTAR);
    }
  }, [idsolicitacao]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const livre = momento === 'livre';
  const pendentes = provas ? provasPendentes(provas, momento, autor, exigeVideo) : [];
  const exigidas: TipoProva[] = exigeVideo ? ['foto', 'video'] : ['foto'];

  // Tudo registrado (agora ou numa tentativa anterior): segue o aluguel, uma vez.
  useEffect(() => {
    if (livre || !provas || concluidoRef.current) return;
    if (provasPendentes(provas, momento, autor, exigeVideo).length === 0) {
      concluidoRef.current = true;
      onConcluidoRef.current();
    }
  }, [provas, livre, momento, autor, exigeVideo]);

  /** Abre a câmera. No vídeo, a prova começa antes para o código aparecer na gravação. */
  const abrirCamera = async (tipo: TipoProva) => {
    setErroInicio(null);
    setEnvio(null);
    if (tipo === 'foto') {
      setCaptura({ tipo, codigo: null });
      return;
    }
    const mime = mimeVideoDoNavegador();
    if (!mime) {
      setErroInicio(MENSAGEM_SEM_GRAVACAO);
      return;
    }
    setIniciando('video');
    const iniciada = await iniciarProva({ idsolicitacao, momento, tipo: 'video', extensao: extensaoDoMime(mime) });
    setIniciando(null);
    if (!iniciada.ok) {
      setErroInicio(iniciada.erro);
      return;
    }
    setCaptura({ tipo: 'video', codigo: iniciada.codigo, id: iniciada.id });
  };

  const enviar = async (dados: Omit<Envio, 'estado'>) => {
    setEnvio({ ...dados, estado: 'enviando' });
    const r = await enviarProva({
      idsolicitacao,
      momento,
      tipo: dados.tipo,
      arquivo: dados.arquivo,
      mime: dados.mime,
      idExistente: dados.id,
    });
    if (!r.ok) {
      setEnvio({ ...dados, id: r.podeRepetir ? r.id ?? dados.id : undefined, estado: 'falhou', erro: r.erro, podeRepetir: r.podeRepetir });
      return;
    }
    setEnvio(null);
    const agora = new Date().toISOString();
    setProvas((atuais) => [
      ...(atuais ?? []),
      {
        id: r.prova.id,
        momento,
        tipo: dados.tipo,
        autor,
        sha256: r.prova.sha256,
        registrado_em: r.prova.registrado_em || agora,
        tsa_em: r.prova.carimbo ? agora : null,
        arquivo_apagado_em: null,
      },
    ]);
  };

  const aoCapturar = (arquivo: Blob, mime: string) => {
    const atual = captura;
    setCaptura(null);
    if (!atual) return;
    enviar({ tipo: atual.tipo, arquivo, mime, id: atual.id });
  };

  if (captura) {
    return (
      <CameraCaptura
        tipo={captura.tipo}
        codigo={captura.codigo}
        onCapturado={aoCapturar}
        onCancelar={() => setCaptura(null)}
      />
    );
  }

  const registradasDoMomento = (provas ?? []).filter((p) => p.momento === momento && Number(p.autor) === autor);
  const rotuloRefazer = envio?.tipo === 'video' ? 'Gravar de novo' : 'Tirar outra foto';

  const botaoCaptura = (tipo: TipoProva) => (
    <button
      type="button"
      onClick={() => abrirCamera(tipo)}
      disabled={ocupado}
      className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition disabled:opacity-50 flex items-center justify-center gap-2"
    >
      {tipo === 'foto' ? <Camera className="w-4 h-4" aria-hidden="true" /> : <Video className="w-4 h-4" aria-hidden="true" />}
      {iniciando === tipo ? 'Abrindo...' : tipo === 'foto' ? 'Tirar foto' : 'Gravar vídeo'}
    </button>
  );

  return (
    <div className="fixed inset-0 z-[90] bg-black/50 flex items-end sm:items-center justify-center sm:p-4">
      <div
        ref={painelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="registro-provas-titulo"
        className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col max-h-[88vh]"
      >
        <div className="flex items-center gap-2 pl-4 pr-2 py-1.5 border-b border-gray-100 flex-shrink-0">
          <ShieldCheck className="w-5 h-5 text-blue-600 flex-shrink-0" aria-hidden="true" />
          <h2 id="registro-provas-titulo" className="flex-1 text-base font-bold text-gray-900">
            {TITULOS[momento] ?? 'Provas do aluguel'}
          </h2>
          <button
            ref={fecharRef}
            type="button"
            onClick={onFechar}
            disabled={ocupado}
            aria-label="Fechar provas"
            className="w-11 h-11 rounded-full hover:bg-gray-100 flex items-center justify-center disabled:opacity-50"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-3">
          <p className="text-sm text-gray-700">{EXPLICACOES[momento]}</p>

          {provas === null && !erroCarga && <p className="text-sm text-gray-500">Carregando...</p>}
          {erroCarga && (
            <div className="space-y-2">
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {erroCarga}
              </p>
              <button
                type="button"
                onClick={carregar}
                className="w-full py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50"
              >
                Tentar de novo
              </button>
            </div>
          )}

          {provas !== null && !livre && (
            <ul className="space-y-2">
              {exigidas.map((tipo) => {
                const falta = pendentes.includes(tipo);
                return (
                  <li key={tipo} className="border border-gray-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center gap-2">
                    <span className="flex-1 text-sm font-semibold text-gray-800 flex items-center gap-2">
                      {falta ? (
                        tipo === 'foto' ? <Camera className="w-4 h-4 text-gray-400" aria-hidden="true" /> : <Video className="w-4 h-4 text-gray-400" aria-hidden="true" />
                      ) : (
                        <CheckCircle className="w-4 h-4 text-green-600" aria-hidden="true" />
                      )}
                      {ROTULO_ITEM[tipo]}
                      {!falta && <span className="text-xs font-medium text-green-700">{tipo === 'foto' ? 'Registrada' : 'Registrado'}</span>}
                    </span>
                    {falta && envio?.tipo !== tipo && botaoCaptura(tipo)}
                  </li>
                );
              })}
            </ul>
          )}

          {provas !== null && livre && (
            <>
              <div className="flex flex-col sm:flex-row gap-2">
                {botaoCaptura('foto')}
                {botaoCaptura('video')}
              </div>
              {registradasDoMomento.length > 0 && (
                <p className="text-xs text-green-700 flex items-center gap-1.5">
                  <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  {registradasDoMomento.length === 1
                    ? '1 prova extra registrada.'
                    : `${registradasDoMomento.length} provas extras registradas.`}
                </p>
              )}
            </>
          )}

          {erroInicio && (
            <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {erroInicio}
            </p>
          )}

          {envio?.estado === 'enviando' && (
            <p role="status" className="text-sm text-blue-700 bg-blue-50 rounded-lg px-3 py-2">
              Enviando...
            </p>
          )}
          {envio?.estado === 'falhou' && (
            <div className="space-y-2">
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {envio.erro}
              </p>
              {envio.podeRepetir ? (
                <button
                  type="button"
                  onClick={() => enviar({ tipo: envio.tipo, arquivo: envio.arquivo, mime: envio.mime, id: envio.id })}
                  className="w-full py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition"
                >
                  Tentar de novo
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => abrirCamera(envio.tipo)}
                  className="w-full py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition"
                >
                  {rotuloRefazer}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="px-4 pt-3 pb-4 border-t border-gray-100 space-y-3 flex-shrink-0">
          <p className="text-[11px] text-gray-500">
            A hora e a impressão digital de cada arquivo ficam registradas no servidor.
          </p>
          <button
            type="button"
            onClick={onFechar}
            disabled={ocupado}
            className="w-full py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition disabled:opacity-50"
          >
            {livre ? 'Concluir' : 'Fechar'}
          </button>
        </div>
      </div>
    </div>
  );
}
