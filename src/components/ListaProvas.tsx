import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, ShieldCheck, X } from 'lucide-react';
import {
  listarProvas,
  MENSAGEM_ERRO_LISTAR,
  MomentoProva,
  ProvaRegistrada,
  TEXTO_O_QUE_AS_PROVAS_PROVAM,
  urlProva,
} from '../lib/evidencias';
import { reservarJanela } from '../lib/janelaExterna';
import { useDialogoAcessivel } from '../hooks/useDialogoAcessivel';

/**
 * Tela de verificação das provas de um aluguel (RF050), para as duas
 * partes: cada prova com o momento, a conta que enviou, a impressão digital
 * (SHA-256), o horário do servidor e o carimbo de tempo, e o arquivo por URL
 * assinada enquanto estiver guardado.
 */
interface ListaProvasProps {
  idsolicitacao: number;
  onFechar: () => void;
  /** Nome de cada parte pelo id AlugApp, para dizer quem enviou. */
  autores?: Record<number, string>;
}

export const ROTULO_MOMENTO: Record<MomentoProva, string> = {
  entrega: 'Entrega',
  recebimento: 'Recebimento',
  devolucao: 'Devolução',
  reclamacao: 'Reclamação',
  devolucao_reclamacao: 'Devolução na reclamação',
  livre: 'Prova extra',
};

const MENSAGEM_ERRO_ABRIR = 'Não foi possível abrir o arquivo. Tente novamente.';
/**
 * A URL assinada do arquivo vale 5 min (Edge Function evidencia-url): o link
 * mostrado quando o navegador bloqueia a aba sai da tela antes disso, e o
 * "Abrir" pede uma URL nova.
 */
export const LINK_ARQUIVO_VALE_MS = 4 * 60 * 1000;

const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR');

export default function ListaProvas({ idsolicitacao, onFechar, autores = {} }: ListaProvasProps) {
  const painelRef = useRef<HTMLDivElement>(null);
  const fecharRef = useRef<HTMLButtonElement>(null);
  const [provas, setProvas] = useState<ProvaRegistrada[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [abrindo, setAbrindo] = useState<string | null>(null);
  const [erroAbrir, setErroAbrir] = useState<string | null>(null);
  // Arquivo cuja aba o navegador bloqueou: o link aparece na prova.
  const [linkBloqueado, setLinkBloqueado] = useState<{ id: string; url: string } | null>(null);
  const prazoDoLink = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(prazoDoLink.current), []);

  useDialogoAcessivel(painelRef, { aoFechar: onFechar, focoInicial: fecharRef });

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      setProvas(await listarProvas(idsolicitacao));
    } catch {
      setErro(MENSAGEM_ERRO_LISTAR);
    }
  }, [idsolicitacao]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  // A URL assinada só chega depois do await: na web a aba abre no próprio
  // toque e vai para o arquivo depois (o Safari do iPhone bloqueia em silêncio
  // a aba aberta fora do toque; lib/janelaExterna). Se o navegador bloquear
  // mesmo assim, o link do arquivo aparece para a pessoa tocar.
  const abrir = async (id: string) => {
    if (abrindo) return;
    const janela = reservarJanela('Abrindo o arquivo da prova...');
    setAbrindo(id);
    setErroAbrir(null);
    setLinkBloqueado(null);
    const url = await urlProva(id);
    setAbrindo(null);
    if (!url) {
      janela.fechar();
      setErroAbrir(MENSAGEM_ERRO_ABRIR);
      return;
    }
    if (janela.navegar(url)) return;
    setLinkBloqueado({ id, url });
    window.clearTimeout(prazoDoLink.current);
    prazoDoLink.current = window.setTimeout(
      () => setLinkBloqueado((atual) => (atual?.url === url ? null : atual)),
      LINK_ARQUIVO_VALE_MS
    );
  };

  return (
    <div className="fixed inset-0 z-[90] bg-black/50 flex items-end sm:items-center justify-center sm:p-4">
      <div
        ref={painelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lista-provas-titulo"
        className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col max-h-[88vh]"
      >
        <div className="flex items-center gap-2 pl-4 pr-2 py-1.5 border-b border-gray-100 flex-shrink-0">
          <ShieldCheck className="w-5 h-5 text-blue-600 flex-shrink-0" aria-hidden="true" />
          <h2 id="lista-provas-titulo" className="flex-1 text-base font-bold text-gray-900">
            Provas do aluguel
          </h2>
          <button
            ref={fecharRef}
            type="button"
            onClick={onFechar}
            aria-label="Fechar provas"
            className="w-11 h-11 rounded-full hover:bg-gray-100 flex items-center justify-center"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-3">
          <section className="bg-blue-50 border border-blue-100 rounded-xl px-3 py-2.5">
            <h3 className="text-xs font-bold text-blue-900 mb-1">O que estas provas mostram</h3>
            <p className="text-xs text-blue-900 leading-relaxed">{TEXTO_O_QUE_AS_PROVAS_PROVAM}</p>
          </section>

          {provas === null && !erro && <p className="text-sm text-gray-500">Carregando...</p>}
          {erro && (
            <div className="space-y-2">
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {erro}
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
          {erroAbrir && (
            <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {erroAbrir}
            </p>
          )}
          {provas !== null && provas.length === 0 && (
            <p className="text-sm text-gray-500">Nenhuma prova registrada neste aluguel ainda.</p>
          )}

          {provas !== null && provas.length > 0 && (
            <ul className="space-y-2">
              {provas.map((p) => {
                const titulo = `${ROTULO_MOMENTO[p.momento] ?? p.momento} · ${p.tipo === 'video' ? 'Vídeo' : 'Foto'}`;
                const nome = autores[Number(p.autor)];
                return (
                  <li key={p.id} className="border border-gray-200 rounded-xl p-3 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-bold text-gray-900">{titulo}</p>
                      {p.arquivo_apagado_em ? (
                        <span className="text-[11px] text-gray-500 text-right">Arquivo apagado (prazo de guarda)</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => abrir(p.id)}
                          disabled={abrindo !== null}
                          aria-label={`Abrir ${titulo}`}
                          className="flex-shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 transition disabled:opacity-50 flex items-center gap-1"
                        >
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          {abrindo === p.id ? 'Abrindo...' : 'Abrir'}
                        </button>
                      )}
                    </div>
                    {linkBloqueado?.id === p.id && (
                      <a
                        href={linkBloqueado.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full py-2 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 transition flex items-center justify-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        {`O navegador não abriu sozinho: toque para abrir ${titulo}`}
                      </a>
                    )}
                    <p className="text-xs text-gray-600">
                      {nome
                        ? `Enviada pela conta de ${nome} (id AlugApp ${p.autor})`
                        : `Enviada pela conta id AlugApp ${p.autor}`}
                    </p>
                    {p.desafio_emitido_em && (
                      <p className="text-xs text-gray-600">{`Iniciada no servidor: ${dataHora(p.desafio_emitido_em)}`}</p>
                    )}
                    <p className="text-xs text-gray-600">{`Registrada no servidor: ${dataHora(p.registrado_em)}`}</p>
                    <p className="text-xs text-gray-600">{`Impressão digital: ${p.sha256.slice(0, 12)}…`}</p>
                    <details className="text-[11px] text-gray-500">
                      <summary className="cursor-pointer">Ver a impressão digital completa (SHA-256)</summary>
                      <code className="block break-all mt-1">{p.sha256}</code>
                    </details>
                    <p className={`text-xs font-medium ${p.tsa_em ? 'text-green-700' : 'text-amber-700'}`}>
                      {p.tsa_em ? 'Carimbo de tempo: sim' : 'Carimbo de tempo: pendente'}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="px-4 pt-3 pb-4 border-t border-gray-100 flex-shrink-0">
          <button
            type="button"
            onClick={onFechar}
            className="w-full py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
