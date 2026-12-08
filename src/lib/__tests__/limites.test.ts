import {
  LIMITES_TEXTO, VALOR_REPOSICAO_MAXIMO, VALOR_REPOSICAO_MINIMO, lerDesconto, lerValor, sanitizarDesconto,
  sanitizarValor, validarDiariaAtraso, validarFaixaPreco,
  validarTamanho, validarValorDiaria, validarValorReposicao, valorParaCampo, verificarIndisponibilidade,
} from '../limites';

// RF042 — Limites e validações dos campos (issue #197)
describe('Limites dos campos (#197)', () => {
  test('[AUT-106] valor por diária: só dígitos e vírgula, maior que zero e menor que 1 milhão', () => {
    expect(sanitizarValor('-25')).toBe('25');
    expect(sanitizarValor('abc12.345')).toBe('12,34');
    expect(sanitizarValor('0007')).toBe('7');
    expect(sanitizarValor('1234567')).toBe('123456');
    expect(sanitizarValor(',5')).toBe('0,5');
    expect(lerValor('25,50')).toBe(25.5);
    expect(lerValor('')).toBe(0);
    expect(valorParaCampo(25.5)).toBe('25,50');
    expect(valorParaCampo(0)).toBe('');

    expect(validarValorDiaria(0)).toMatch(/maior que R\$ 0,00/);
    expect(validarValorDiaria(-3)).toMatch(/maior que R\$ 0,00/);
    expect(validarValorDiaria(1_000_000)).toMatch(/999\.999,99/);
    expect(validarValorDiaria(0.01)).toBeNull();
    expect(validarValorDiaria(999_999.99)).toBeNull();
  });

  test('[AUT-107] desconto: número inteiro de 0 a 99, sem negativo', () => {
    expect(sanitizarDesconto('-5')).toBe('5');
    expect(sanitizarDesconto('150')).toBe('15');
    expect(sanitizarDesconto('12,5')).toBe('12');
    expect(sanitizarDesconto('07')).toBe('7');
    expect(sanitizarDesconto('0')).toBe('0');
    expect(lerDesconto('')).toBe(0);
    expect(lerDesconto(100)).toBe(99);
    expect(lerDesconto(-10)).toBe(0);
    expect(lerDesconto('99')).toBe(99);
  });

  test('[AUT-108] filtro de preço do Início: de R$ 0 a R$ 1 milhão e mínimo até o máximo', () => {
    expect(validarFaixaPreco('', '')).toBeNull();
    expect(validarFaixaPreco('0', '1000000')).toBeNull();
    expect(validarFaixaPreco('1000001', '')).toMatch(/R\$ 0 a R\$ 1\.000\.000/);
    expect(validarFaixaPreco('', '2000000')).toMatch(/R\$ 0 a R\$ 1\.000\.000/);
    expect(validarFaixaPreco('50', '10')).toMatch(/mínimo deve ser menor ou igual/);
    expect(validarFaixaPreco('10', '10')).toBeNull();
  });

  test('[AUT-109] indisponibilidade: nem os 7 dias da semana, e cada mês com um dia livre', () => {
    const todaSemana = ['REC:0', 'REC:1', 'REC:2', 'REC:3', 'REC:4', 'REC:5', 'REC:6'];
    expect(verificarIndisponibilidade(todaSemana, '2026-12-05', '2027-12-05')).toEqual({
      ok: false,
      mensagem: expect.stringMatching(/todos os dias da semana/),
    });

    // Domingo a sexta toda semana: em dezembro/2026 (a partir do dia 5) sobram os sábados 5, 12, 19 e 26.
    const semSabado = todaSemana.slice(0, 6);
    expect(verificarIndisponibilidade(semSabado, '2026-12-05', '2027-12-05').ok).toBe(true);
    const sabadosDeDezembro = [...semSabado, '2026-12-05', '2026-12-12', '2026-12-19', '2026-12-26'];
    expect(verificarIndisponibilidade(sabadosDeDezembro, '2026-12-05', '2027-12-05')).toEqual({
      ok: false,
      mensagem: expect.stringMatching(/dezembro de 2026/),
    });

    // Só conta o período do anúncio: no último mês, os dias depois do fim não valem como livres.
    const fimDoAnuncio = [...semSabado, '2027-12-04'];
    expect(verificarIndisponibilidade(fimDoAnuncio, '2026-12-05', '2027-12-05')).toEqual({
      ok: false,
      mensagem: expect.stringMatching(/dezembro de 2027/),
    });
    expect(verificarIndisponibilidade(['2026-12-10'], '2026-12-05', '2027-12-05').ok).toBe(true);
  });

  test('[AUT-110] textos: limites de cada campo e aviso quando passa', () => {
    expect(LIMITES_TEXTO.descricaoAnuncio).toBe(500);
    expect(LIMITES_TEXTO.tituloAnuncio).toBe(60);
    expect(LIMITES_TEXTO.mensagemChat).toBe(2000);
    expect(validarTamanho('A descrição', 'a'.repeat(500), 500)).toBeNull();
    expect(validarTamanho('A descrição', 'a'.repeat(501), 500)).toBe(
      'A descrição pode ter no máximo 500 caracteres (hoje tem 501).'
    );
  });
});

// RF048 — Anúncio protegido: valor de reposição e diária de atraso
describe('Valores de proteção do anúncio (RF048)', () => {
  test('[AUT-153] valor de reposição de R$ 1,00 a R$ 1.000.000,00; diária de atraso de R$ 0,01 a R$ 999.999,99', () => {
    const foraDaFaixa = 'O valor de reposição deve ser de R$ 1,00 a R$ 1.000.000,00.';
    expect(VALOR_REPOSICAO_MINIMO).toBe(1);
    expect(VALOR_REPOSICAO_MAXIMO).toBe(1_000_000);
    expect(validarValorReposicao(0)).toBe('Informe o valor de reposição do item.');
    expect(validarValorReposicao(-1)).toBe('Informe o valor de reposição do item.');
    expect(validarValorReposicao(0.99)).toBe(foraDaFaixa);
    expect(validarValorReposicao(1_000_000.01)).toBe(foraDaFaixa);
    expect(validarValorReposicao(1)).toBeNull();
    expect(validarValorReposicao(1500)).toBeNull();
    expect(validarValorReposicao(1_000_000)).toBeNull();
    // O campo da reposição aceita 7 dígitos antes da vírgula; os outros, 6.
    expect(sanitizarValor('1000000,00', 7)).toBe('1000000,00');
    expect(sanitizarValor('12345678', 7)).toBe('1234567');
    expect(sanitizarValor('1000000')).toBe('100000');

    expect(validarDiariaAtraso(0)).toBe('Informe a diária de atraso.');
    expect(validarDiariaAtraso(1_000_000)).toContain('R$ 999.999,99');
    expect(validarDiariaAtraso(1500)).toBeNull();
    expect(validarDiariaAtraso(999_999.99)).toBeNull();
  });
});
