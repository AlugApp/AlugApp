import React, { useEffect, useRef, useState } from 'react';
import { FileText, X } from 'lucide-react';
import { useTratarVoltar } from '../hooks/useTratarVoltar';

/**
 * Contrato do aluguel (RF049). Modo "aceitar": a pessoa lê, marca a caixa e
 * aceita (o hash mostrado é o que vai para o servidor). Modo "ver": só leitura,
 * com o anexo de identificação quando já existe (depois do pagamento).
 * No celular abre de baixo, quase em tela cheia, e só o texto rola.
 */
interface ModalContratoProps {
  texto: string;
  hash: string;
  modo: 'aceitar' | 'ver';
  rotuloAceite?: string;
  onAceitar?: (hash: string) => void;
  onFechar: () => void;
  anexo?: string | null;
  /** Valor de reposição já formatado, repetido em destaque perto do aceite. */
  valorReposicao?: string;
  enviando?: boolean;
  erro?: string | null;
}

export default function ModalContrato({
  texto,
  hash,
  modo,
  rotuloAceite = 'Aceitar',
  onAceitar,
  onFechar,
  anexo,
  valorReposicao,
  enviando = false,
  erro,
}: ModalContratoProps) {
  const [lido, setLido] = useState(false);
  const aceitar = modo === 'aceitar';
  const painelRef = useRef<HTMLDivElement>(null);
  const fecharRef = useRef<HTMLButtonElement>(null);
  // A tela de trás recria onFechar a cada render; o efeito lê sempre o atual.
  const onFecharRef = useRef(onFechar);
  onFecharRef.current = onFechar;
  const enviandoRef = useRef(enviando);
  enviandoRef.current = enviando;
  // Botão voltar (Android e navegador): como o Esc, fecha fora do envio.
  useTratarVoltar(() => {
    if (!enviando) onFechar();
  });

  // Foco para dentro ao abrir, Esc fecha (fora do envio), Tab não sai do
  // modal e, ao fechar, o foco volta para quem abriu.
  useEffect(() => {
    const origem = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    fecharRef.current?.focus();
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!enviandoRef.current) {
          e.preventDefault();
          onFecharRef.current();
        }
        return;
      }
      const painel = painelRef.current;
      if (e.key !== 'Tab' || !painel) return;
      const focaveis = Array.from(
        painel.querySelectorAll<HTMLElement>('button, input, a[href], textarea, select, [tabindex]:not([tabindex="-1"])')
      ).filter((el) => !el.hasAttribute('disabled'));
      if (focaveis.length === 0) return;
      const primeiro = focaveis[0];
      const ultimo = focaveis[focaveis.length - 1];
      const ativo = document.activeElement;
      const fora = !painel.contains(ativo);
      if (e.shiftKey && (ativo === primeiro || fora)) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && (ativo === ultimo || fora)) {
        e.preventDefault();
        primeiro.focus();
      }
    };
    document.addEventListener('keydown', aoTeclar);
    return () => {
      document.removeEventListener('keydown', aoTeclar);
      if (origem && origem.isConnected) origem.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[90] bg-black/50 flex items-end sm:items-center justify-center sm:p-4">
      <div
        ref={painelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-contrato-titulo"
        className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col max-h-[88vh]"
      >
        <div className="flex items-center gap-2 pl-4 pr-2 py-1.5 border-b border-gray-100 flex-shrink-0">
          <FileText className="w-5 h-5 text-blue-600 flex-shrink-0" aria-hidden="true" />
          <h2 id="modal-contrato-titulo" className="flex-1 text-base font-bold text-gray-900">
            Contrato do aluguel
          </h2>
          <button
            ref={fecharRef}
            type="button"
            onClick={onFechar}
            disabled={enviando}
            aria-label="Fechar contrato"
            className="w-11 h-11 rounded-full hover:bg-gray-100 flex items-center justify-center disabled:opacity-50"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-label="Texto do contrato"
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-gray-800">
            {texto}
          </pre>
          {anexo && (
            <section className="mt-4 pt-3 border-t border-gray-200">
              <h3 className="text-sm font-bold text-gray-900 mb-1">Anexo de identificação</h3>
              <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-gray-800">
                {anexo}
              </pre>
            </section>
          )}
        </div>

        <div className="px-4 pt-3 pb-4 border-t border-gray-100 space-y-3 flex-shrink-0">
          <p className="text-[11px] text-gray-500">
            {`Código do contrato: ${hash.slice(0, 12)}…`}
          </p>
          {valorReposicao && (
            <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              <span className="font-bold">Valor de reposição: {valorReposicao}.</span> Nada é cobrado antes: o AlugApp não cobra caução.
            </p>
          )}
          {erro && (
            <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {erro}
            </p>
          )}
          {aceitar ? (
            <>
              <label className="flex items-start gap-2 text-sm text-gray-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={lido}
                  onChange={(e) => setLido(e.target.checked)}
                  disabled={enviando}
                  className="mt-0.5 w-4 h-4"
                />
                <span>Li e aceito este contrato</span>
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onFechar}
                  disabled={enviando}
                  className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => onAceitar?.(hash)}
                  disabled={!lido || enviando}
                  className="flex-1 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition disabled:opacity-50"
                >
                  {enviando ? 'Enviando...' : rotuloAceite}
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={onFechar}
              className="w-full py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition"
            >
              Fechar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
