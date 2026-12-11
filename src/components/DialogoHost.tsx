import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle, Info, XCircle } from 'lucide-react';
import { ouvirDialogos, PedidoDialogo, responderDialogo, TomDialogo } from '../lib/dialogo';
import { useTratarVoltar } from '../hooks/useTratarVoltar';

const ESTILO: Record<TomDialogo, { icone: React.ReactNode; fundoIcone: string; botao: string }> = {
  padrao: {
    icone: <Info className="w-6 h-6 text-blue-600" />,
    fundoIcone: 'bg-blue-50',
    botao: 'bg-blue-600 hover:bg-blue-700 focus-visible:ring-blue-300',
  },
  perigo: {
    icone: <AlertTriangle className="w-6 h-6 text-red-600" />,
    fundoIcone: 'bg-red-50',
    botao: 'bg-red-600 hover:bg-red-700 focus-visible:ring-red-300',
  },
  sucesso: {
    icone: <CheckCircle className="w-6 h-6 text-green-600" />,
    fundoIcone: 'bg-green-50',
    botao: 'bg-blue-600 hover:bg-blue-700 focus-visible:ring-blue-300',
  },
  erro: {
    icone: <XCircle className="w-6 h-6 text-red-600" />,
    fundoIcone: 'bg-red-50',
    botao: 'bg-blue-600 hover:bg-blue-700 focus-visible:ring-blue-300',
  },
};

/** Mostra as janelas pedidas por confirmar() e avisar() (lib/dialogo.ts), uma de cada vez. */
export default function DialogoHost() {
  const [fila, setFila] = useState<PedidoDialogo[]>([]);
  const botaoPrincipal = useRef<HTMLButtonElement>(null);
  const atual = fila[0];

  useEffect(() => ouvirDialogos(setFila), []);

  // O botão voltar (Android e navegador) responde como o Esc: Cancelar ou fechar o aviso.
  useTratarVoltar(
    () => {
      if (atual) responderDialogo(atual.id, false);
    },
    Boolean(atual),
    'dialogo',
  );

  useEffect(() => {
    if (!atual) return;
    botaoPrincipal.current?.focus();
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        responderDialogo(atual.id, false);
      }
    };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [atual]);

  if (!atual) return null;

  const estilo = ESTILO[atual.tom ?? 'padrao'];
  const ehConfirmacao = atual.tipo === 'confirmar';
  const textoPrincipal = atual.textoConfirmar ?? (ehConfirmacao ? 'Confirmar' : 'Entendi');
  const idTitulo = `dialogo-titulo-${atual.id}`;
  const idMensagem = `dialogo-mensagem-${atual.id}`;

  return (
    <div
      data-testid="dialogo-fundo"
      className="fixed inset-0 z-[100] bg-black/50 flex items-end sm:items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) responderDialogo(atual.id, false);
      }}
    >
      <div
        role={ehConfirmacao ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={atual.titulo ? idTitulo : undefined}
        aria-describedby={idMensagem}
        className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-5"
      >
        <div className="flex items-start gap-3">
          <div className={`w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0 ${estilo.fundoIcone}`}>
            {estilo.icone}
          </div>
          <div className="flex-1 min-w-0 pt-0.5">
            {atual.titulo && (
              <h2 id={idTitulo} className="text-base font-bold text-gray-900">
                {atual.titulo}
              </h2>
            )}
            <p id={idMensagem} className={`text-sm text-gray-600 leading-relaxed whitespace-pre-line ${atual.titulo ? 'mt-1' : ''}`}>
              {atual.mensagem}
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          {ehConfirmacao && (
            <button
              type="button"
              onClick={() => responderDialogo(atual.id, false)}
              className="px-4 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition"
            >
              {atual.textoCancelar ?? 'Cancelar'}
            </button>
          )}
          <button
            ref={botaoPrincipal}
            type="button"
            onClick={() => responderDialogo(atual.id, true)}
            className={`px-4 py-2.5 rounded-xl text-sm font-semibold text-white transition focus:outline-none focus-visible:ring-4 ${estilo.botao}`}
          >
            {textoPrincipal}
          </button>
        </div>
      </div>
    </div>
  );
}
