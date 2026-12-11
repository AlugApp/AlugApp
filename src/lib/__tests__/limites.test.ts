import {
  LIMITES_TEXTO, VALOR_REPOSICAO_MAXIMO, VALOR_REPOSICAO_MINIMO, lerDesconto, lerValor, sanitizarDesconto,
  sanitizarValor, validarDiariaAtraso, validarFaixaPreco,
  validarTamanho, validarValorDiaria, validarValorReposicao, valorEntendido, valorParaCampo, verificarIndisponibilidade,
} from '../limites';

/** O que fica no campo digitando tecla a tecla (cada tecla passa pelo onChange). */
function digitar(texto: string, digitosInteiros?: number): string[] {
  const passos: string[] = [];
  let campo = '';
  for (const tecla of texto) {
    campo = sanitizarValor(campo + tecla, digitosInteiros);
    passos.push(campo);
  }
  return passos;
}

// RF042 — Limites e validações dos campos (issue #197)
describe('Limites dos campos (#197)', () => {
  test('[AUT-106] valor por diária: só dígitos e vírgula, maior que zero e menor que 1 milhão', () => {
    expect(sanitizarValor('-25')).toBe('25');
    // Ponto seguido de 3 dígitos é milhar (A7): "12.345" é doze mil, não 12,34.
    expect(sanitizarValor('abc12.345')).toBe('12.345');
    expect(sanitizarValor('0007')).toBe('7');
    // Um dígito além dos 6 entra, para a validação mostrar o erro de máximo; o seguinte, não.
    expect(sanitizarValor('12345678')).toBe('1234567');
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
    // O campo da reposição aceita 7 dígitos antes da vírgula; os outros, 6. Mais
    // um dígito entra em cada um, para a validação recusar com a mensagem de máximo.
    expect(sanitizarValor('1000000,00', 7)).toBe('1000000,00');
    expect(sanitizarValor('123456789', 7)).toBe('12345678');
    expect(validarValorReposicao(lerValor(sanitizarValor('123456789', 7)))).toBe(foraDaFaixa);
    expect(sanitizarValor('10000000')).toBe('1000000');
    expect(validarDiariaAtraso(lerValor(sanitizarValor('10000000')))).toContain('R$ 999.999,99');

    expect(validarDiariaAtraso(0)).toBe('Informe a diária de atraso.');
    expect(validarDiariaAtraso(1_000_000)).toContain('R$ 999.999,99');
    expect(validarDiariaAtraso(1500)).toBeNull();
    expect(validarDiariaAtraso(999_999.99)).toBeNull();
  });
});

// Varredura do front-end, lote 2 (A7): "2.000" virava R$ 2,00
describe('Ponto de milhar nos campos de valor (A7)', () => {
  test('[AUT-276] digitando tecla a tecla: ponto seguido de 3 dígitos é milhar, vírgula é decimal', () => {
    // Enquanto o ponto tem 1 ou 2 dígitos depois, vale como decimal; o 3º dígito o torna milhar.
    expect(digitar('2.000')).toEqual(['2', '2.', '2.0', '2.00', '2.000']);
    expect(digitar('2.000').map(lerValor)).toEqual([2, 2, 2, 2, 2000]);
    expect(digitar('1.234,56').pop()).toBe('1.234,56');
    expect(digitar('1.000.000', 7).pop()).toBe('1.000.000');
    expect(digitar('25.5').pop()).toBe('25.5');
    expect(digitar('25.50').pop()).toBe('25.50');
    expect(digitar('25,50').pop()).toBe('25,50');
    expect(digitar('0.5').pop()).toBe('0,5');
    expect(digitar('1234.5').pop()).toBe('1234,5');
    expect(digitar('2.000,005').pop()).toBe('2.000,00');

    expect(lerValor('1.234,56')).toBe(1234.56);
    expect(lerValor('1.000.000')).toBe(1_000_000);
    expect(lerValor('25.5')).toBe(25.5);
    expect(lerValor('25.50')).toBe(25.5);
    expect(lerValor('25,50')).toBe(25.5);

    // Apagando do fim, cada passo continua no campo como está.
    for (const valor of ['1.000.000,50', '25.50', '2.000']) {
      for (let n = valor.length; n > 0; n--) expect(sanitizarValor(valor.slice(0, n), 7)).toBe(valor.slice(0, n));
    }
  });

  test('[AUT-277] colando: "R$ 2.000,00", "1.234,56" e "1.000.000" ficam com o valor certo, e o valor entendido aparece formatado', () => {
    expect(sanitizarValor('R$ 2.000,00', 7)).toBe('2.000,00');
    expect(sanitizarValor('R$ 1.234,56')).toBe('1.234,56');
    expect(sanitizarValor('R$ 25,50')).toBe('25,50');
    expect(sanitizarValor('1.000.000', 7)).toBe('1.000.000');
    expect(sanitizarValor('25.5')).toBe('25.5');
    expect(lerValor('R$ 2.000,00')).toBe(2000);
    expect(lerValor('R$ 1.234,56')).toBe(1234.56);
    expect(lerValor(25.5)).toBe(25.5);

    expect(valorEntendido('2.000')).toBe('R$ 2.000,00');
    expect(valorEntendido('1.234,56')).toBe('R$ 1.234,56');
    expect(valorEntendido('1.000.000')).toBe('R$ 1.000.000,00');
    expect(valorEntendido('25.5')).toBe('R$ 25,50');
    expect(valorEntendido('25,50')).toBe('R$ 25,50');
    expect(valorEntendido('')).toBeNull();

    // Quem já está no campo continua igual se passar de novo pela limpeza.
    for (const valor of ['2.000,00', '1.234,56', '1.000.000', '25.5', '0,5', '1.000.00']) {
      expect(sanitizarValor(valor, 7)).toBe(valor);
    }
    // A reposição de "2.000" chega ao contrato como dois mil, e o filtro do Início também.
    expect(validarValorReposicao(lerValor('2.000'))).toBeNull();
    expect(lerValor(sanitizarValor('2.000', 7))).toBe(2000);
    expect(validarFaixaPreco('2.000', '1.500')).toMatch(/mínimo deve ser menor ou igual/);
    expect(validarFaixaPreco('1.500', '2.000')).toBeNull();
  });

  test('[AUT-278] apagando ou inserindo no meio não embaralha o valor, e o limite de dígitos continua', () => {
    // "1.234,56" com o 2 apagado: a vírgula vale e o ponto que sobrou sai.
    expect(sanitizarValor('1.34,56')).toBe('134,56');
    // "1.234,56" com o 1 apagado: o ponto do começo sai.
    expect(sanitizarValor('.234,56')).toBe('234,56');
    // "1.234.567" com o 3 apagado.
    expect(sanitizarValor('1.24.567', 7)).toBe('124567');
    // Dígito inserido no meio de "1.234": o ponto deixa de ser milhar.
    expect(sanitizarValor('1.2934')).toBe('12934');
    // Separadores repetidos, vírgula no começo e zero à esquerda.
    expect(sanitizarValor('5..000')).toBe('5.000');
    expect(sanitizarValor('2.,5')).toBe('2,5');
    expect(sanitizarValor(',,5')).toBe('0,5');
    expect(sanitizarValor('0.500')).toBe('0,50');
    expect(sanitizarValor('007')).toBe('7');

    // 6 dígitos na parte inteira (7 na reposição) e mais um, com ou sem ponto:
    // a tecla que passa disso não entra.
    expect(digitar('999.999,99').pop()).toBe('999.999,99');
    expect(digitar('1.000.0000').pop()).toBe('1.000.000');
    expect(digitar('12.345.6789', 7).pop()).toBe('12.345.678');
    expect(sanitizarValor('12345678')).toBe('1234567');
  });
});

// Revisão do lote 2: o dígito acima do limite era descartado e sobrava outro valor válido
describe('Valor acima do máximo recebe o erro de máximo', () => {
  const foraDaFaixa = 'O valor de reposição deve ser de R$ 1,00 a R$ 1.000.000,00.';

  test('[AUT-302] digitando, colando ou inserindo acima do máximo, o valor lido passa do máximo e a validação recusa', () => {
    // Os casos da revisão: antes ficavam "10.000.00", "1000000,00", "100000,00" e "1.000.00".
    expect(digitar('10.000.000', 7).pop()).toBe('10.000.000');
    expect(lerValor('10.000.000')).toBe(10_000_000);
    expect(validarValorReposicao(lerValor(digitar('10.000.000', 7).pop()))).toBe(foraDaFaixa);

    expect(digitar('10.000.000,00', 7).pop()).toBe('10.000.000,00');
    expect(validarValorReposicao(lerValor(digitar('10.000.000,00', 7).pop()))).toBe(foraDaFaixa);

    expect(digitar('1.000.000,00').pop()).toBe('1.000.000,00');
    expect(validarValorDiaria(lerValor(digitar('1.000.000,00').pop()))).toMatch(/no máximo R\$ 999\.999,99/);
    expect(validarDiariaAtraso(lerValor(digitar('1.000.000,00').pop()))).toMatch(/no máximo R\$ 999\.999,99/);

    // Filtro do Início (até R$ 1.000.000, campo de 7 dígitos): um milhão vale; dez milhões dá o erro.
    expect(lerValor(digitar('1.000.000', 7).pop())).toBe(1_000_000);
    expect(validarFaixaPreco(digitar('1.000.000', 7).pop()!, '')).toBeNull();
    expect(validarFaixaPreco(digitar('10.000.000', 7).pop()!, '')).toMatch(/R\$ 0 a R\$ 1\.000\.000/);
    expect(validarFaixaPreco('', digitar('10.000.000', 7).pop()!)).toMatch(/R\$ 0 a R\$ 1\.000\.000/);

    // Bem acima do máximo: a tecla que sobra não entra, mas o que fica continua acima do máximo.
    expect(digitar('100.000.000', 7).pop()).toBe('100.000.00');
    expect(lerValor('100.000.00')).toBe(10_000_000);
    expect(validarValorReposicao(lerValor('100.000.00'))).toBe(foraDaFaixa);
    expect(validarValorDiaria(lerValor(sanitizarValor('99999.999')))).toMatch(/no máximo/);

    // Inserindo um dígito no meio de um valor no limite: o ponto fora do lugar sai e o valor fica acima do máximo.
    expect(sanitizarValor('1999.999,99')).toBe('1999999,99');
    expect(validarValorDiaria(lerValor(sanitizarValor('1999.999,99')))).toMatch(/no máximo/);
    expect(sanitizarValor('1.0000.000', 7)).toBe('10000000');
    expect(sanitizarValor('1234.567')).toBe('1234567');

    // Depois de pontos de milhar, o último grupo incompleto é milhar incompleto, não centavos.
    expect(lerValor('1.000.00')).toBe(100_000);
    expect(lerValor('1.000.0')).toBe(10_000);
    expect(valorEntendido('10.000.00')).toBe('R$ 1.000.000,00');
    // Um ponto só, depois de 1 a 3 dígitos, segue decimal.
    expect(lerValor('25.5')).toBe(25.5);
    expect(lerValor('2.00')).toBe(2);

    // Para cada campo, qualquer número de 9 acima do limite (com ou sem pontos e centavos),
    // digitado ou colado, é lido acima do máximo; até o limite, é lido como foi digitado.
    const errados: string[] = [];
    for (const digitos of [6, 7]) {
      for (let n = 1; n <= digitos + 4; n++) {
        const inteiro = '9'.repeat(n);
        const comPontos = inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
        for (const texto of [inteiro, comPontos, `${comPontos},99`]) {
          const pretendido = Number(inteiro) + (texto.endsWith(',99') ? 0.99 : 0);
          for (const campo of [digitar(texto, digitos).pop()!, sanitizarValor(texto, digitos)]) {
            const lido = lerValor(campo);
            const certo = n <= digitos ? Math.abs(lido - pretendido) < 0.001 : lido >= 10 ** digitos;
            if (!certo) errados.push(`${digitos} dígitos: "${texto}" ficou "${campo}" = ${lido}`);
          }
        }
      }
    }
    expect(errados).toEqual([]);
  });
});
