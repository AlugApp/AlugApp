import { useCallback, useEffect, useRef } from 'react';

/**
 * Saída automática da tela depois de salvar ("salvo com sucesso" e, um
 * instante depois, volta). Só sai com a tela ainda aberta: se a pessoa já saiu
 * antes (botão voltar, seta do topo, barra inferior), ou saiu antes de o envio
 * terminar, nada acontece. Sem isso, o tempo vencido levava a pessoa de volta
 * de onde ela estivesse e empilhava a tela de destino de novo.
 *
 *   const agendarSaida = useSaidaAgendada(onGoBack);
 *   agendarSaida(1500);
 */
export function useSaidaAgendada(sair: () => void): (ms: number) => void {
  const sairRef = useRef(sair);
  sairRef.current = sair;
  const timerRef = useRef<number | undefined>(undefined);
  const abertaRef = useRef(false);

  useEffect(() => {
    abertaRef.current = true;
    return () => {
      abertaRef.current = false;
      window.clearTimeout(timerRef.current);
    };
  }, []);

  return useCallback((ms: number) => {
    if (!abertaRef.current) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      if (abertaRef.current) sairRef.current();
    }, ms);
  }, []);
}
