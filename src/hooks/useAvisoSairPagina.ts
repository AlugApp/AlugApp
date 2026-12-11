import { useEffect } from 'react';
import { Capacitor } from '@capacitor/core';

/**
 * Rede de segurança do botão voltar no navegador (A11): enquanto `ativo`, sair
 * da página (fechar a aba, recarregar ou um voltar que passe das entradas do
 * site) mostra o aviso do próprio navegador antes. O voltar do site já
 * pergunta antes de sair do formulário; isto cobre o voltar que o navegador
 * leva para fora do site sem passar pelo site (o Chrome pula, no voltar, as
 * entradas criadas sem um toque na página). No app, o voltar não sai da página.
 */
export function useAvisoSairPagina(ativo: boolean) {
  useEffect(() => {
    if (!ativo || Capacitor.isNativePlatform()) return undefined;
    const avisar = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Navegadores mais antigos só mostram o aviso com o returnValue preenchido.
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [ativo]);
}
