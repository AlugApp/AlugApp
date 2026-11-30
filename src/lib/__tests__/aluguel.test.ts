import {
  calcularPrecosPeriodo,
  calcularTotal,
  calcularTotalComDesconto,
  descreverDiasRecorrentes,
  ehDataISOValida,
  formatarDataLocal,
  limparDatasPassadas,
  parseSentinels,
  rangeContemIndisponivel,
  validarPeriodoAluguel,
} from '../aluguel';

// RF015 — preços por período / RF016 — indisponibilidade / RF023 — solicitação de aluguel
describe('Regras de preço e período do aluguel (RF015, RF016, RF023)', () => {
  test('[AUT-019] calcularTotal conta as diárias do período e multiplica pela diária', () => {
    expect(calcularTotal('2026-11-10', '2026-11-12', 50)).toEqual({ dias: 2, total: 100 });
    expect(calcularTotal('2026-11-10', '2026-11-11', 35.5)).toEqual({ dias: 1, total: 35.5 });
    // virada de mês
    expect(calcularTotal('2026-11-28', '2026-12-03', 10)).toEqual({ dias: 5, total: 50 });
  });

  test('[AUT-020] calcularTotal rejeita período vazio, invertido ou com início igual ao fim', () => {
    expect(calcularTotal('', '2026-11-12', 50)).toBeNull();
    expect(calcularTotal('2026-11-12', '', 50)).toBeNull();
    expect(calcularTotal('2026-11-12', '2026-11-10', 50)).toBeNull();
    expect(calcularTotal('2026-11-12', '2026-11-12', 50)).toBeNull();
  });

  test('[AUT-021] rangeContemIndisponivel detecta data pontual bloqueada dentro do período (inclusive bordas)', () => {
    const bloqueadas = ['2026-11-15', '2026-12-25'];
    expect(rangeContemIndisponivel(bloqueadas, '2026-11-14', '2026-11-16')).toBe(true);
    expect(rangeContemIndisponivel(bloqueadas, '2026-11-15', '2026-11-15')).toBe(true);
    expect(rangeContemIndisponivel(bloqueadas, '2026-11-10', '2026-11-15')).toBe(true);
    expect(rangeContemIndisponivel(bloqueadas, '2026-11-16', '2026-11-20')).toBe(false);
    expect(rangeContemIndisponivel(bloqueadas, '', '')).toBe(false);
    // intervalo invertido ou data inexistente deve ser rejeitado
    expect(rangeContemIndisponivel([], '2026-11-20', '2026-11-10')).toBe(true);
    expect(rangeContemIndisponivel([], '2026-02-31', '2026-03-05')).toBe(true);
  });

  test('[AUT-022] rangeContemIndisponivel respeita bloqueio recorrente por dia da semana', () => {
    // REC:0 = domingo, REC:6 = sábado. 10/11/2026 é terça-feira.
    expect(parseSentinels(['REC:0', '2026-11-15', 'REC:6'])).toEqual([0, 6]);
    const fimDeSemana = ['REC:0', 'REC:6'];
    expect(rangeContemIndisponivel(fimDeSemana, '2026-11-10', '2026-11-13')).toBe(false); // ter -> sex
    expect(rangeContemIndisponivel(fimDeSemana, '2026-11-10', '2026-11-14')).toBe(true); // inclui sábado
    expect(rangeContemIndisponivel(['REC:0'], '2026-11-14', '2026-11-14')).toBe(false); // só sábado
  });

  test('[AUT-023] calcularPrecosPeriodo aplica 7/30 diárias e os descontos semanal e mensal', () => {
    expect(calcularPrecosPeriodo(50, '10', '20')).toEqual({
      semanalBase: 350,
      mensalBase: 1500,
      semanalFinal: 315,
      mensalFinal: 1200,
    });
    expect(calcularPrecosPeriodo(50, '0', '0')).toMatchObject({ semanalFinal: 350, mensalFinal: 1500 });
    expect(calcularPrecosPeriodo(19.99, '', 'abc')).toMatchObject({ semanalFinal: 139.93, mensalFinal: 599.7 });
    expect(calcularPrecosPeriodo(0, '10', '20')).toEqual({
      semanalBase: 0,
      mensalBase: 0,
      semanalFinal: 0,
      mensalFinal: 0,
    });
  });

  test('[AUT-040] validarPeriodoAluguel bloqueia datas no passado, inexistentes, duração excessiva e sobreposição', () => {
    const hoje = '2026-11-25';
    expect(validarPeriodoAluguel({ inicio: '2026-11-24', fim: '2026-11-26', hoje })).toEqual({
      valido: false,
      erro: 'A data de início não pode estar no passado.',
    });
    expect(validarPeriodoAluguel({ inicio: '2026-02-30', fim: '2026-03-02', hoje })).toEqual({
      valido: false,
      erro: 'Data inválida. Verifique o calendário informado.',
    });
    expect(validarPeriodoAluguel({ inicio: '2026-11-25', fim: '2026-11-25', hoje })).toEqual({
      valido: false,
      erro: 'Data de devolução deve ser após a data de início.',
    });
    expect(validarPeriodoAluguel({ inicio: '2026-11-25', fim: '2028-01-01', hoje })).toEqual({
      valido: false,
      erro: 'O período máximo por solicitação é de 365 dias.',
    });
    expect(
      validarPeriodoAluguel({
        inicio: '2026-11-28',
        fim: '2026-12-02',
        hoje,
        reservasAtivas: [{ data_inicio_prevista: '2026-12-01', data_fim_prevista: '2026-12-05' }],
      })
    ).toEqual({
      valido: false,
      erro: 'O período selecionado conflita com uma reserva ativa deste item.',
    });
    expect(validarPeriodoAluguel({ inicio: '2026-11-25', fim: '2026-11-28', hoje })).toEqual({
      valido: true,
      dias: 3,
    });
  });

  test('[AUT-041] calcularTotalComDesconto aplica pacotes mensal (30d) e semanal (7d) com centavos exatos', () => {
    // 9 dias: 1 semana (315) + 2 diárias (100) = 415 (base 450, economia 35)
    expect(calcularTotalComDesconto('2026-12-01', '2026-12-10', 50, 315, 1200)).toEqual({
      dias: 9,
      total: 415,
      totalBase: 450,
      economia: 35,
      meses: 0,
      semanas: 1,
      diasAvulsos: 2,
      resumo: '1 semana + 2 diárias',
    });
    // 38 dias: 1 mês (1200) + 1 semana (315) + 1 diária (50) = 1565
    expect(calcularTotalComDesconto('2026-12-01', '2027-01-08', 50, 315, 1200)).toMatchObject({
      dias: 38,
      total: 1565,
      economia: 335,
      resumo: '1 mês + 1 semana + 1 diária',
    });
  });

  test('[AUT-042] helpers de data local, limpeza de datas passadas e legenda recorrente', () => {
    expect(ehDataISOValida('2026-02-29')).toBe(false);
    expect(ehDataISOValida('2028-02-29')).toBe(true);
    expect(formatarDataLocal(new Date(2026, 10, 5, 23, 50))).toBe('2026-11-05');
    expect(limparDatasPassadas(['REC:1', '2026-11-20', '2026-11-25', '2026-12-01'], '2026-11-25')).toEqual([
      'REC:1',
      '2026-11-25',
      '2026-12-01',
    ]);
    expect(descreverDiasRecorrentes(['REC:0', 'REC:6'])).toBe('Finais de semana sempre indisponíveis.');
    expect(descreverDiasRecorrentes(['REC:1', 'REC:3'])).toBe('Segundas-feiras e Quartas-feiras sempre indisponíveis.');
  });
});
