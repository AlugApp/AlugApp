/** Retângulo, em px, que a foto ocupa dentro do próprio elemento <img>. */
export interface AreaFoto {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Onde a foto aparece de verdade quando o <img> usa object-fit: contain.
 * A foto é reduzida até caber inteira e sobra uma faixa vazia nas laterais
 * ou em cima e embaixo; o tamanho dessa faixa muda com a janela e com o zoom.
 * Os botões que ficam sobre a foto (voltar, favorito, setas) usam este
 * retângulo para ficarem sempre nos cantos da foto, e não da faixa vazia.
 *
 * posX e posY são o object-position em fração: 0 = início, 0,5 = centro, 1 = fim.
 * Devolve null se algum tamanho ainda não for conhecido (foto carregando).
 */
export function areaDaFotoContida(
  larguraMoldura: number,
  alturaMoldura: number,
  larguraFoto: number,
  alturaFoto: number,
  posX = 0.5,
  posY = 0.5,
): AreaFoto | null {
  const medidas = [larguraMoldura, alturaMoldura, larguraFoto, alturaFoto];
  if (!medidas.every((n) => Number.isFinite(n) && n > 0)) return null;
  const escala = Math.min(larguraMoldura / larguraFoto, alturaMoldura / alturaFoto);
  const width = larguraFoto * escala;
  const height = alturaFoto * escala;
  return {
    left: (larguraMoldura - width) * posX,
    top: (alturaMoldura - height) * posY,
    width,
    height,
  };
}

/** Converte o object-position calculado pelo navegador ("50% 0%") em frações. */
export function fracoesDaPosicao(objectPosition: string): [number, number] {
  const partes = (objectPosition || '').trim().split(/\s+/);
  const fracao = (parte?: string) => {
    const m = parte?.match(/^(-?\d+(?:\.\d+)?)%$/);
    return m ? Number(m[1]) / 100 : 0.5;
  };
  return [fracao(partes[0]), fracao(partes[1])];
}
