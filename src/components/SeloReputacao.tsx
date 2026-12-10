import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { RODAPE_REPUTACAO, ReputacaoFactual, buscarReputacao, linhasReputacao } from '../lib/reputacao';

/**
 * Selo de reputação factual (RF054): frases fixas sobre o que o AlugApp
 * registrou (aluguéis realizados, acordos não cumpridos, CPF informado).
 * Visual discreto, sem cor de nota. Enquanto carrega, ou se a conta não
 * existe, foi anonimizada ou a busca falhou, não mostra nada.
 */
export default function SeloReputacao({
  idUsuario,
  titulo,
  className = '',
}: {
  idUsuario: number;
  /** Título opcional acima das frases (ex.: "Sobre Bruno" no cartão do pedido). */
  titulo?: string;
  className?: string;
}) {
  const [reputacao, setReputacao] = useState<ReputacaoFactual | null>(null);

  useEffect(() => {
    let ativo = true;
    setReputacao(null);
    buscarReputacao(idUsuario).then((r) => {
      if (ativo) setReputacao(r);
    });
    return () => {
      ativo = false;
    };
  }, [idUsuario]);

  if (!reputacao) return null;

  return (
    <section aria-label="Fatos do AlugApp" className={`text-xs text-gray-600 ${className}`}>
      {titulo && <p className="font-semibold text-gray-700 mb-1">{titulo}</p>}
      <ul className="space-y-0.5">
        {linhasReputacao(reputacao).map((linha) => {
          const atencao = /^Nenhum aluguel|não cumprid|não informado/.test(linha);
          const Icone = atencao ? AlertCircle : CheckCircle2;
          return (
            <li key={linha} className="flex items-center gap-1.5">
              <Icone className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" aria-hidden="true" />
              <span>{linha}</span>
            </li>
          );
        })}
      </ul>
      <p className="mt-1 text-[10px] text-gray-400">{RODAPE_REPUTACAO}</p>
    </section>
  );
}
