import { AlertTriangle } from 'lucide-react';
import { MENSAGEM_CONTA_RESTRITA, MinhaRestricao } from '../lib/restricao';

interface Props {
  restricao: MinhaRestricao | null;
  /** Abre no Chat o aluguel da dívida, onde a pessoa quita. */
  onAbrirAluguel?: (idsolicitacao: number) => void;
  className?: string;
}

/**
 * Faixa vermelha da conta restrita por acordo descumprido (RF052), com o link
 * para o aluguel do acordo. Não aparece para conta livre.
 */
export default function FaixaContaRestrita({ restricao, onAbrirAluguel, className = '' }: Props) {
  if (!restricao?.restrito) return null;
  const aluguel = restricao.alugueis[0];

  return (
    <div
      role="alert"
      className={`bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 font-medium ${className}`}
    >
      <p className="flex items-start gap-1.5">
        <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
        <span>{MENSAGEM_CONTA_RESTRITA}</span>
      </p>
      {aluguel !== undefined && onAbrirAluguel && (
        <button
          type="button"
          onClick={() => onAbrirAluguel(aluguel)}
          className="mt-1.5 ml-5 font-semibold text-red-800 underline hover:text-red-900"
        >
          Abrir o aluguel do acordo
        </button>
      )}
    </div>
  );
}
