import { areaDaFotoContida, fracoesDaPosicao } from '../fotoContida';

// RF022 — tela do item: voltar, favorito e setas acompanham a foto em qualquer zoom.
describe('Área da foto na tela do item', () => {
  test('[AUT-143] calcula onde a foto aparece (deitada, em pé, no topo ou no centro) para prender os botões nos cantos dela', () => {
    // Foto deitada (3:2) num espaço alto, alinhada ao topo (computador).
    const deitada = areaDaFotoContida(454, 486, 1200, 800, 0.5, 0);
    expect(deitada).not.toBeNull();
    expect(deitada!.left).toBeCloseTo(0, 6);
    expect(deitada!.top).toBeCloseTo(0, 6);
    expect(deitada!.width).toBeCloseTo(454, 6);
    expect(deitada!.height).toBeCloseTo(302.67, 1);

    // A mesma foto centralizada (celular): sobra faixa igual em cima e embaixo.
    const centro = areaDaFotoContida(390, 390, 1200, 800);
    expect(centro!.top).toBeCloseTo(65, 6);
    expect(centro!.height).toBeCloseTo(260, 6);

    // Foto em pé (2:3): ocupa a altura toda e fica no meio na horizontal.
    const empe = areaDaFotoContida(454, 486, 800, 1200, 0.5, 0);
    expect(empe!.height).toBeCloseTo(486, 6);
    expect(empe!.width).toBeCloseTo(324, 6);
    expect(empe!.left).toBeCloseTo(65, 6);
    expect(empe!.top).toBeCloseTo(0, 6);

    // Foto ainda carregando ou quebrada: sem área (os botões usam o espaço todo).
    expect(areaDaFotoContida(454, 486, 0, 0)).toBeNull();
    expect(areaDaFotoContida(0, 486, 1200, 800)).toBeNull();

    // object-position calculado pelo navegador.
    expect(fracoesDaPosicao('50% 0%')).toEqual([0.5, 0]);
    expect(fracoesDaPosicao('50% 50%')).toEqual([0.5, 0.5]);
    expect(fracoesDaPosicao('10.5% 100%')).toEqual([0.105, 1]);
    expect(fracoesDaPosicao('')).toEqual([0.5, 0.5]);
  });
});
