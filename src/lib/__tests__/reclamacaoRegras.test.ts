import {
  DadosJanela,
  diasAtraso,
  formatarPrazo,
  motivosDisponiveis,
  provaObrigatoria,
  reaisTextoParaCentavos,
  rodadaPermiteContraproposta,
  tempoRestante,
  tetoCentavos,
  validarValorProposta,
} from '../reclamacaoRegras';

const janela = (d: Partial<Omit<DadosJanela, 'agora'>> & { agora: string }): DadosJanela => ({
  status: 'aguardando_entrega',
  papel: 'locatario',
  dataInicio: '2027-01-10',
  dataFim: '2027-01-15',
  entregaRegistradaEm: '2027-01-08T15:00:00-03:00',
  devolucaoInformadaEm: null,
  ...d,
  agora: new Date(d.agora),
});

// RF051 — Reclamação dos dois lados (o banco decide; a tela só oferece o que cabe)
describe('Regras da reclamação na interface (RF051)', () => {
  test('[AUT-203] locatário vê "não funciona" no recebimento e "não entregue" a partir do início', () => {
    expect(motivosDisponiveis(janela({ agora: '2027-01-09T12:00:00-03:00' }))).toEqual(['nao_funciona']);
    expect(motivosDisponiveis(janela({ agora: '2027-01-10T00:00:00-03:00' }))).toEqual(['nao_funciona', 'nao_entregue']);
    // Em "aprovado" vale a desistência, não a reclamação.
    expect(motivosDisponiveis(janela({ status: 'aprovado', agora: '2027-01-10T10:00:00-03:00' }))).toEqual([]);
    // A janela fecha com a confirmação automática: 48 h depois do mais tardio entre o início e a entrega.
    expect(motivosDisponiveis(janela({ agora: '2027-01-12T00:00:00-03:00' }))).toEqual(['nao_funciona', 'nao_entregue']);
    expect(motivosDisponiveis(janela({ agora: '2027-01-12T00:00:01-03:00' }))).toEqual([]);
    expect(
      motivosDisponiveis(janela({ entregaRegistradaEm: '2027-01-11T09:00:00-03:00', agora: '2027-01-13T08:59:00-03:00' }))
    ).toEqual(['nao_funciona', 'nao_entregue']);
    // O locador não abre nada no recebimento.
    expect(motivosDisponiveis(janela({ papel: 'locador', agora: '2027-01-10T10:00:00-03:00' }))).toEqual([]);
  });

  test('[AUT-204] locador vê dano, atraso e não devolvido nas 48 h da devolução informada', () => {
    const base = {
      status: 'aguardando_devolucao',
      papel: 'locador' as const,
      dataFim: '2027-01-10',
      devolucaoInformadaEm: '2027-01-12T10:00:00-03:00',
    };
    expect(motivosDisponiveis(janela({ ...base, agora: '2027-01-14T09:59:59-03:00' }))).toEqual([
      'dano',
      'atraso',
      'nao_devolvido',
    ]);
    expect(motivosDisponiveis(janela({ ...base, dataFim: '2027-01-12', agora: '2027-01-14T09:59:59-03:00' }))).toEqual([
      'dano',
      'nao_devolvido',
    ]);
    expect(motivosDisponiveis(janela({ ...base, agora: '2027-01-14T10:00:01-03:00' }))).toEqual([]);
    // O locatário não reclama depois de informar a devolução.
    expect(motivosDisponiveis(janela({ ...base, papel: 'locatario', agora: '2027-01-13T10:00:00-03:00' }))).toEqual([]);
  });

  test('[AUT-205] não devolvido sem devolução informada só a partir de 7 dias após o fim', () => {
    const base = { status: 'em_andamento', papel: 'locador' as const, dataFim: '2027-01-10' };
    expect(motivosDisponiveis(janela({ ...base, agora: '2027-01-16T23:59:00-03:00' }))).toEqual([]);
    expect(motivosDisponiveis(janela({ ...base, agora: '2027-01-17T00:00:00-03:00' }))).toEqual(['nao_devolvido']);
    // Com o aluguel já em reclamação (o locatário abriu antes), a janela do locador conta do mesmo fato.
    expect(motivosDisponiveis(janela({ ...base, status: 'em_reclamacao', agora: '2027-01-17T00:00:00-03:00' }))).toEqual([
      'nao_devolvido',
    ]);
    expect(
      motivosDisponiveis(janela({ ...base, status: 'em_reclamacao', papel: 'locatario', agora: '2027-01-17T00:00:00-03:00' }))
    ).toEqual([]);
  });

  test('[AUT-206] teto do locador soma reposição (dano/não devolvido) e atraso; do locatário é o aluguel', () => {
    const locador = { papel: 'locador' as const, valorAluguel: 10000, valorReposicao: 60000, diariaAtraso: 2000, diasAtraso: 3 };
    expect(tetoCentavos({ ...locador, motivos: ['atraso'] })).toBe(6000);
    expect(tetoCentavos({ ...locador, motivos: ['dano', 'atraso'] })).toBe(66000);
    expect(tetoCentavos({ ...locador, motivos: ['nao_devolvido'], diasAtraso: 0 })).toBe(60000);
    expect(
      tetoCentavos({ papel: 'locatario', motivos: ['nao_entregue'], valorAluguel: 10000, valorReposicao: 60000, diariaAtraso: 2000, diasAtraso: 3 })
    ).toBe(10000);

    // Dias de calendário em Brasília, nunca negativos.
    expect(diasAtraso('2027-01-10', '2027-01-13')).toBe(3);
    expect(diasAtraso('2027-01-10', '2027-01-09')).toBe(0);
    expect(diasAtraso('2027-01-10', '2027-01-13T01:00:00-03:00')).toBe(3);
    expect(diasAtraso('2027-01-10', '2027-01-13T02:00:00Z')).toBe(2);
  });

  test('[AUT-207] valida valor da proposta', () => {
    const fora = 'Informe um valor entre R$ 0,01 e o teto de R$ 600,00.';
    expect(validarValorProposta(0, 60000)).toBe(fora);
    expect(validarValorProposta(60001, 60000)).toBe(fora);
    expect(validarValorProposta(-100, 60000)).toBe(fora);
    expect(validarValorProposta(1.5, 60000)).toBe('Use um valor em centavos inteiros.');
    expect(validarValorProposta(100, 60000)).toBeNull();
    expect(validarValorProposta(60000, 60000)).toBeNull();
  });

  test('[AUT-208] prova obrigatória e rodadas', () => {
    expect(provaObrigatoria(['atraso'])).toBe(false);
    expect(provaObrigatoria(['nao_entregue'])).toBe(false);
    expect(provaObrigatoria(['dano', 'atraso'])).toBe(true);
    expect(provaObrigatoria(['nao_funciona'])).toBe(true);
    expect(rodadaPermiteContraproposta(1)).toBe(true);
    expect(rodadaPermiteContraproposta(2)).toBe(true);
    expect(rodadaPermiteContraproposta(3)).toBe(false);
  });

  test('valor digitado em reais, prazo e tempo restante em Brasília', () => {
    expect(reaisTextoParaCentavos('600')).toBe(60000);
    expect(reaisTextoParaCentavos('600,00')).toBe(60000);
    expect(reaisTextoParaCentavos('R$ 10,5')).toBe(1050);
    expect(reaisTextoParaCentavos('1.234,56')).toBe(123456);
    expect(reaisTextoParaCentavos('1.234')).toBe(123400);
    expect(reaisTextoParaCentavos('10.5')).toBe(1050);
    expect(Number.isInteger(reaisTextoParaCentavos('10,555'))).toBe(false);
    expect(reaisTextoParaCentavos('dez reais')).toBeNaN();
    expect(reaisTextoParaCentavos('')).toBeNaN();

    expect(formatarPrazo('2027-01-17T13:00:00Z')).toBe('17/01/2027 às 10:00');
    expect(formatarPrazo('2027-01-18T02:30:00Z')).toBe('17/01/2027 às 23:30');

    const agora = new Date('2027-01-14T10:00:00-03:00');
    expect(tempoRestante('2027-01-16T13:00:00-03:00', agora)).toBe('faltam 2 dias e 3 h');
    expect(tempoRestante('2027-01-15T10:00:00-03:00', agora)).toBe('faltam 1 dia');
    expect(tempoRestante('2027-01-14T15:00:00-03:00', agora)).toBe('faltam 5 h');
    expect(tempoRestante('2027-01-14T10:20:00-03:00', agora)).toBe('faltam 20 min');
    expect(tempoRestante('2027-01-14T09:00:00-03:00', agora)).toBe('prazo encerrado');
  });
});
