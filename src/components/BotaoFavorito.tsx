import React, { useState } from 'react';
import { Heart } from 'lucide-react';
import { useFavoritos } from '../contexts/FavoritosContext';

/**
 * Coração de favoritar (#191).
 * - `card`: canto superior direito dos cards. No computador aparece ao passar
 *   o mouse; em telas de toque fica sempre visível; favoritado, sempre aparece.
 * - `detalhe`: botão redondo fixo, usado na tela do item.
 * Não aparece no anúncio da própria pessoa nem sem a tabela no banco.
 */
interface BotaoFavoritoProps {
  iditem: number;
  nome: string;
  ehMeu?: boolean;
  /** false em anúncio removido: só deixa desfavoritar. */
  podeFavoritar?: boolean;
  variante?: 'card' | 'detalhe';
  className?: string;
}

export default function BotaoFavorito({
  iditem, nome, ehMeu = false, podeFavoritar = true, variante = 'card', className = '',
}: BotaoFavoritoProps) {
  const fav = useFavoritos();
  const [pulsar, setPulsar] = useState(false);
  if (!fav?.ativo || ehMeu) return null;

  const marcado = fav.ehFavorito(iditem);
  if (!marcado && !podeFavoritar) return null;
  const rotulo = marcado ? `Remover ${nome} dos favoritos` : `Favoritar ${nome}`;

  const visibilidade = variante === 'card' && !marcado
    ? 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100'
    : 'opacity-100';
  const tamanho = variante === 'card' ? 'w-9 h-9' : 'w-10 h-10';

  return (
    <button
      type="button"
      aria-pressed={marcado}
      aria-label={rotulo}
      title={marcado ? 'Remover dos favoritos' : 'Salvar nos favoritos'}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!marcado) setPulsar(true);
        fav.alternar(iditem, nome);
      }}
      className={`${tamanho} rounded-full bg-white/90 hover:bg-white shadow-md flex items-center justify-center transition-opacity duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${visibilidade} ${className}`}
    >
      <Heart
        aria-hidden="true"
        onAnimationEnd={() => setPulsar(false)}
        className={`w-5 h-5 transition-colors ${marcado ? 'fill-red-500 text-red-500' : 'text-gray-700'} ${pulsar ? 'animate-coracao' : ''}`}
      />
    </button>
  );
}
