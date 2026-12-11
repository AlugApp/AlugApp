import { useEffect, useRef } from 'react';
import { CamadaVoltar, registrarVoltar, TratadorVoltar } from '../lib/voltar';

/**
 * Trata o botão voltar (do Android e do navegador) enquanto `ativo`; quem
 * registrou por último, na camada mais alta, é chamado primeiro (lib/voltar.ts).
 * A tela pode recriar `tratar` a cada render: vale sempre o atual, sem mudar a ordem.
 *
 *   useTratarVoltar(() => setConversa(null), conversa !== null, 'tela');
 */
export function useTratarVoltar(tratar: TratadorVoltar, ativo = true, camada: CamadaVoltar = 'janela') {
  const tratarRef = useRef(tratar);
  tratarRef.current = tratar;

  useEffect(() => {
    if (!ativo) return undefined;
    return registrarVoltar((continuar) => tratarRef.current(continuar), camada);
  }, [ativo, camada]);
}
