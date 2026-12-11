import React, { useEffect, useRef, useState } from 'react';
import { Flag, X } from 'lucide-react';
import { useTratarVoltar } from '../hooks/useTratarVoltar';
import {
  LIMITE_DETALHE_DENUNCIA,
  MOTIVOS_DENUNCIA,
  MotivoDenuncia,
  denunciarAvaliacao,
} from '../lib/avaliacoes';

/**
 * Denúncia de uma avaliação (RF055): a pessoa escolhe o motivo e, se quiser,
 * explica; "Outro motivo" exige a explicação. O servidor confere tudo de novo
 * (uma denúncia por pessoa, limite por dia) e a mensagem dele aparece aqui.
 */
interface ModalDenunciarAvaliacaoProps {
  idavaliacao: number;
  aberto: boolean;
  onFechar: () => void;
}

export default function ModalDenunciarAvaliacao({ idavaliacao, aberto, onFechar }: ModalDenunciarAvaliacaoProps) {
  if (!aberto) return null;
  // Montado a cada abertura: o formulário começa sempre vazio.
  return <PainelDenuncia idavaliacao={idavaliacao} onFechar={onFechar} />;
}

function PainelDenuncia({ idavaliacao, onFechar }: { idavaliacao: number; onFechar: () => void }) {
  const [motivo, setMotivo] = useState<MotivoDenuncia | null>(null);
  const [detalhe, setDetalhe] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviada, setEnviada] = useState<string | null>(null);
  const painelRef = useRef<HTMLDivElement>(null);
  const fecharRef = useRef<HTMLButtonElement>(null);
  // Quem abriu recria onFechar a cada render; o efeito lê sempre o atual.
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
        painel.querySelectorAll<HTMLElement>('button, input, textarea, [tabindex]:not([tabindex="-1"])')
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

  const exigeDetalhe = motivo === 'outro';
  const podeEnviar = motivo !== null && !enviando && (!exigeDetalhe || detalhe.trim() !== '');

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!motivo || !podeEnviar) return;
    setEnviando(true);
    setErro(null);
    const res = await denunciarAvaliacao(idavaliacao, motivo, detalhe);
    setEnviando(false);
    if (res.ok) setEnviada(res.mensagem);
    else setErro(res.mensagem);
  };

  return (
    <div className="fixed inset-0 z-[90] bg-black/50 flex items-end sm:items-center justify-center sm:p-4">
      <div
        ref={painelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-denuncia-titulo"
        className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col max-h-[88vh]"
      >
        <div className="flex items-center gap-2 pl-4 pr-2 py-1.5 border-b border-gray-100 flex-shrink-0">
          <Flag className="w-5 h-5 text-red-600 flex-shrink-0" aria-hidden="true" />
          <h2 id="modal-denuncia-titulo" className="flex-1 text-base font-bold text-gray-900">
            Denunciar avaliação
          </h2>
          <button
            ref={fecharRef}
            type="button"
            onClick={onFechar}
            disabled={enviando}
            aria-label="Fechar denúncia"
            className="w-11 h-11 rounded-full hover:bg-gray-100 flex items-center justify-center disabled:opacity-50"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        {enviada ? (
          <div className="px-4 py-5 space-y-4">
            <p role="status" className="text-sm text-gray-800">
              {enviada}
            </p>
            <button
              type="button"
              onClick={onFechar}
              className="w-full py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700"
            >
              Fechar
            </button>
          </div>
        ) : (
          <form onSubmit={enviar} className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3">
            <p className="text-xs text-gray-600">
              A denúncia vai para a equipe do AlugApp, que decide se a avaliação sai do perfil. Quem escreveu a
              avaliação não fica sabendo quem denunciou.
            </p>

            <fieldset className="space-y-1.5">
              <legend className="text-sm font-semibold text-gray-900 mb-1">Por que você está denunciando?</legend>
              {MOTIVOS_DENUNCIA.map((m) => (
                <label key={m.id} className="flex items-center gap-2 text-sm text-gray-800 cursor-pointer py-1">
                  <input
                    type="radio"
                    name="motivo-denuncia"
                    value={m.id}
                    checked={motivo === m.id}
                    onChange={() => setMotivo(m.id)}
                    disabled={enviando}
                    className="w-4 h-4"
                  />
                  <span>{m.rotulo}</span>
                </label>
              ))}
            </fieldset>

            <div>
              <label htmlFor="detalhe-denuncia" className="block text-sm font-semibold text-gray-900 mb-1">
                {exigeDetalhe ? 'Conte o motivo' : 'Quer explicar? (opcional)'}
              </label>
              <textarea
                id="detalhe-denuncia"
                value={detalhe}
                onChange={(e) => setDetalhe(e.target.value)}
                maxLength={LIMITE_DETALHE_DENUNCIA}
                rows={3}
                disabled={enviando}
                aria-describedby="detalhe-denuncia-contador"
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <p id="detalhe-denuncia-contador" className="text-[11px] text-gray-400 text-right">
                {detalhe.length}/{LIMITE_DETALHE_DENUNCIA}
              </p>
            </div>

            {erro && (
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {erro}
              </p>
            )}

            <div className="flex gap-2 pb-1">
              <button
                type="button"
                onClick={onFechar}
                disabled={enviando}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-gray-700 text-sm font-semibold hover:bg-gray-50 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={!podeEnviar}
                className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {enviando ? 'Enviando...' : 'Enviar denúncia'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
