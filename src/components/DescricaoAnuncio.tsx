import { useId, useLayoutEffect, useRef, useState } from 'react';

/**
 * Descrição do anúncio no detalhe: mostra 3 linhas e, quando o texto passa
 * disso, o botão "Ver mais" abre o resto (antes o restante não podia ser lido).
 */
export default function DescricaoAnuncio({ texto }: { texto: string }) {
  const idTexto = useId();
  const ref = useRef<HTMLParagraphElement>(null);
  const [aberta, setAberta] = useState(false);
  const [cortada, setCortada] = useState(false);

  // Outro anúncio aberto na mesma tela começa fechado.
  useLayoutEffect(() => {
    setAberta(false);
  }, [texto]);

  // Só dá para saber se o texto foi cortado medindo; mede de novo quando a largura muda.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || aberta) return undefined;
    const medir = () => setCortada(el.scrollHeight > el.clientHeight + 1);
    medir();
    const observador = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(medir) : null;
    observador?.observe(el);
    window.addEventListener('resize', medir);
    return () => {
      observador?.disconnect();
      window.removeEventListener('resize', medir);
    };
  }, [texto, aberta]);

  return (
    <>
      <p
        ref={ref}
        id={idTexto}
        className={`text-gray-500 text-xs leading-relaxed break-words ${aberta ? '' : 'line-clamp-3'}`}
      >
        {texto}
      </p>
      {(cortada || aberta) && (
        <button
          type="button"
          onClick={() => setAberta((v) => !v)}
          aria-expanded={aberta}
          aria-controls={idTexto}
          className="mt-1 py-1 text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline"
        >
          {aberta ? 'Ver menos' : 'Ver mais'}
        </button>
      )}
    </>
  );
}
