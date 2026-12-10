import {
  AluguelDashboard,
  FiltrosDashboard,
  calcularIndicadores,
  deslocarPeriodo,
  filtrarAlugueis,
  formatarMoedaCompacta,
  indenizacaoRecebidaCentavos,
  intervaloDoPeriodo,
  opcoesDeFiltro,
  periodoAnterior,
  ranking,
  resumoPorAno,
  rotuloPeriodo,
  semPagamento,
  serieTemporal,
  valorDoPapel,
  variacao,
} from '../dashboard';

const al = (id: number, inicio: string, status: string, valor: number, extra: Partial<AluguelDashboard> = {}): AluguelDashboard => ({
  idsolicitacao: id,
  iditem: 1,
  idlocador: 1,
  idlocatario: 2,
  data_inicio_prevista: inicio,
  data_fim_prevista: inicio,
  valor_total_previsto: valor,
  status,
  item_nome: 'Furadeira',
  categoria: 'Ferramentas',
  pago: true,
  ...extra,
});

const semFiltro = (periodo: FiltrosDashboard['periodo']): FiltrosDashboard => ({ periodo, categoria: null, iditem: null, situacao: 'todas' });

describe('Dashboard: períodos, filtros e indicadores (RF031)', () => {
  test('[AUT-074] calcula intervalo, período anterior, deslocamento e rótulo de mês, ano e intervalo', () => {
    expect(intervaloDoPeriodo({ tipo: 'mes', ano: 2028, mes: 1 })).toEqual({ inicio: '2028-02-01', fim: '2028-02-29' });
    expect(intervaloDoPeriodo({ tipo: 'ano', ano: 2026 })).toEqual({ inicio: '2026-01-01', fim: '2026-12-31' });
    expect(intervaloDoPeriodo({ tipo: 'intervalo', de: '2026-03', ate: '2025-11' })).toEqual({ inicio: '2025-11-01', fim: '2026-03-31' });
    expect(intervaloDoPeriodo({ tipo: 'tudo' })).toBeNull();

    expect(periodoAnterior({ tipo: 'mes', ano: 2026, mes: 0 })).toEqual({ tipo: 'mes', ano: 2025, mes: 11 });
    expect(periodoAnterior({ tipo: 'intervalo', de: '2026-01', ate: '2026-03' })).toEqual({ tipo: 'intervalo', de: '2025-10', ate: '2025-12' });
    expect(periodoAnterior({ tipo: 'tudo' })).toBeNull();

    expect(deslocarPeriodo({ tipo: 'mes', ano: 2026, mes: 11 }, 1)).toEqual({ tipo: 'mes', ano: 2027, mes: 0 });
    expect(deslocarPeriodo({ tipo: 'ano', ano: 2026 }, -1)).toEqual({ tipo: 'ano', ano: 2025 });
    expect(deslocarPeriodo({ tipo: 'intervalo', de: '2026-01', ate: '2026-03' }, 1)).toEqual({ tipo: 'intervalo', de: '2026-04', ate: '2026-06' });

    expect(rotuloPeriodo({ tipo: 'mes', ano: 2026, mes: 11 })).toBe('Dezembro de 2026');
    expect(rotuloPeriodo({ tipo: 'mes', ano: 2026, mes: 11 }, true)).toBe('dez/2026');
    expect(rotuloPeriodo({ tipo: 'intervalo', de: '2026-01', ate: '2026-03' })).toBe('jan/2026 a mar/2026');
  });

  test('[AUT-075] filtros dinâmicos só oferecem categorias e itens com aluguéis nos demais filtros', () => {
    const lista = [
      al(1, '2026-12-02', 'concluido', 100),
      al(2, '2026-12-10', 'pendente', 50, { iditem: 2, item_nome: 'Barraca', categoria: 'Camping' }),
      al(3, '2025-06-01', 'concluido', 80, { iditem: 3, item_nome: 'Bicicleta', categoria: 'Esporte' }),
    ];
    const f = semFiltro({ tipo: 'mes', ano: 2026, mes: 11 });
    const op = opcoesDeFiltro(lista, f);
    expect(op.categorias.map((c) => c.valor)).toEqual(['Camping', 'Ferramentas']);
    expect(op.itens.map((i) => i.rotulo)).toEqual(['Barraca', 'Furadeira']);
    expect(op.situacoes.find((s) => s.valor === 'pendentes')?.quantidade).toBe(1);
    expect(op.situacoes.some((s) => s.valor === 'sem_pagamento')).toBe(false);

    const comCategoria = { ...f, categoria: 'Camping' };
    expect(opcoesDeFiltro(lista, comCategoria).itens.map((i) => i.rotulo)).toEqual(['Barraca']);
    expect(filtrarAlugueis(lista, comCategoria).map((s) => s.idsolicitacao)).toEqual([2]);
    expect(filtrarAlugueis(lista, { ...f, situacao: 'concluidos' }).map((s) => s.idsolicitacao)).toEqual([1]);
    expect(filtrarAlugueis(lista, semFiltro({ tipo: 'tudo' }))).toHaveLength(3);
  });

  test('[AUT-076] indicadores somam só aluguéis confirmados e a taxa ignora os ainda pendentes', () => {
    const ind = calcularIndicadores([
      al(1, '2026-12-01', 'concluido', 100, { data_fim_prevista: '2026-12-04' }),
      al(2, '2026-12-05', 'em_andamento', 300, { data_fim_prevista: '2026-12-06' }),
      al(3, '2026-12-07', 'pendente', 999),
      al(4, '2026-12-08', 'rejeitado', 999),
      al(5, '2026-12-09', 'cancelado', 999),
    ]);
    expect(ind.solicitacoes).toBe(5);
    expect(ind.confirmados).toBe(2);
    expect(ind.valorConfirmado).toBe(400);
    expect(ind.valorConcluido).toBe(100);
    expect(ind.valorEmCurso).toBe(300);
    expect(ind.ticketMedio).toBe(200);
    expect(ind.mediaDias).toBe(2);
    expect(ind.taxaConfirmacao).toBe(50);
    expect(calcularIndicadores([al(1, '2026-12-01', 'pendente', 10)]).taxaConfirmacao).toBeNull();

    expect(variacao(150, 100)).toBe(50);
    expect(variacao(10, 0)).toBeNull();
  });

  test('[AUT-077] série temporal agrupa por dia no mês, por mês no ano e por ano no período todo', () => {
    const lista = [
      al(1, '2026-12-03', 'concluido', 100),
      al(2, '2026-12-03', 'aprovado', 50),
      al(3, '2026-12-20', 'pendente', 999),
      al(4, '2024-02-10', 'concluido', 70),
    ];
    const dias = serieTemporal(lista, { tipo: 'mes', ano: 2026, mes: 11 });
    expect(dias).toHaveLength(31);
    expect(dias[2]).toMatchObject({ rotulo: '3', valor: 150, quantidade: 2, periodo: null });
    expect(dias[19].valor).toBe(0);

    const meses = serieTemporal(lista, { tipo: 'ano', ano: 2026 });
    expect(meses).toHaveLength(12);
    expect(meses[11]).toMatchObject({ rotulo: 'dez', valor: 150, periodo: { tipo: 'mes', ano: 2026, mes: 11 } });

    const intervalo = serieTemporal(lista, { tipo: 'intervalo', de: '2026-11', ate: '2027-01' });
    expect(intervalo.map((p) => p.rotulo)).toEqual(['nov/26', 'dez/26', 'jan/27']);

    const anos = serieTemporal(lista, { tipo: 'tudo' });
    expect(anos.map((p) => [p.rotulo, p.valor])).toEqual([['2024', 70], ['2025', 0], ['2026', 150]]);
    expect(serieTemporal(lista, { tipo: 'intervalo', de: '2022-01', ate: '2026-12' })[0].chave).toBe('2022');
  });

  test('[AUT-078] rankings com participação, resumo anual e moeda compacta para os eixos', () => {
    const lista = [
      al(1, '2026-01-01', 'concluido', 300),
      al(2, '2026-02-01', 'concluido', 100, { iditem: 2, item_nome: 'Barraca', categoria: 'Camping' }),
      al(3, '2025-02-01', 'rejeitado', 500),
    ];
    expect(ranking(lista, 'categoria')).toEqual([
      { chave: 'Ferramentas', rotulo: 'Ferramentas', valor: 300, quantidade: 1, participacao: 75 },
      { chave: 'Camping', rotulo: 'Camping', valor: 100, quantidade: 1, participacao: 25 },
    ]);
    expect(ranking(lista, 'item')[1]).toMatchObject({ chave: '2', rotulo: 'Barraca' });
    expect(resumoPorAno(lista)).toEqual([
      { ano: 2026, solicitacoes: 2, confirmados: 2, valor: 400, ticket: 200 },
      { ano: 2025, solicitacoes: 1, confirmados: 0, valor: 0, ticket: 0 },
    ]);
    expect(formatarMoedaCompacta(950)).toBe('R$ 950');
    expect(formatarMoedaCompacta(1250)).toBe('R$ 1,3 mil');
    expect(formatarMoedaCompacta(3400000)).toBe('R$ 3,4 mi');
  });

  test('[AUT-104] pedido que avançou sem pagamento aprovado fica fora da receita, das séries, dos rankings e da taxa', () => {
    const lista = [
      al(1, '2026-12-01', 'concluido', 100),
      al(2, '2026-12-02', 'concluido', 80, { pago: false }),
      al(3, '2026-12-03', 'aguardando_entrega', 50, { pago: false }),
      al(4, '2026-12-04', 'rejeitado', 999, { pago: false }),
    ];
    const ind = calcularIndicadores(lista);
    expect(ind.solicitacoes).toBe(4);
    expect(ind.confirmados).toBe(1);
    expect(ind.valorConfirmado).toBe(100);
    expect(ind.valorConcluido).toBe(100);
    expect(ind.valorEmCurso).toBe(0);
    expect(ind.concluidos).toBe(1);
    expect(ind.emCurso).toBe(0);
    expect(ind.semPagamento).toBe(2);
    // 1 confirmado entre 2 decididos: o recusado conta; os sem pagamento ficam de fora.
    expect(ind.taxaConfirmacao).toBe(50);
    expect(lista.map(semPagamento)).toEqual([false, true, true, false]);

    expect(serieTemporal(lista, { tipo: 'mes', ano: 2026, mes: 11 }).reduce((acc, p) => acc + p.valor, 0)).toBe(100);
    expect(ranking(lista, 'item')).toEqual([expect.objectContaining({ valor: 100, quantidade: 1, participacao: 100 })]);
    expect(resumoPorAno(lista)).toEqual([expect.objectContaining({ ano: 2026, solicitacoes: 4, confirmados: 1, valor: 100 })]);

    const ids = (situacao: FiltrosDashboard['situacao']) =>
      filtrarAlugueis(lista, { ...semFiltro({ tipo: 'tudo' }), situacao }).map((s) => s.idsolicitacao);
    expect(ids('todas')).toEqual([1, 2, 3, 4]);
    expect(ids('confirmados')).toEqual([1]);
    expect(ids('concluidos')).toEqual([1]);
    expect(ids('em_curso')).toEqual([]);
    expect(ids('encerrados')).toEqual([4]);
    expect(ids('sem_pagamento')).toEqual([2, 3]);
    expect(opcoesDeFiltro(lista, semFiltro({ tipo: 'tudo' })).situacoes.find((s) => s.valor === 'sem_pagamento')?.quantidade).toBe(2);
  });

  // RF051 — receita líquida: estorno ao locatário sai, indenização do acordo entra.
  test('[AUT-230] receita líquida desconta estorno e soma indenização', () => {
    const estornado = al(1, '2026-12-01', 'concluido', 100, { valor_locador: 100, reembolsadoCentavos: 4000 });
    const indenizado = al(2, '2026-12-02', 'concluido', 100, { valor_locador: 100, indenizacaoCentavos: 5000 });
    expect(valorDoPapel(estornado)).toBe(60);
    expect(valorDoPapel(indenizado)).toBe(150);

    // Em reclamação conta como aluguel confirmado e em curso.
    const emReclamacao = al(3, '2026-12-03', 'em_reclamacao', 80);
    const ind = calcularIndicadores([estornado, indenizado, emReclamacao]);
    expect(ind.confirmados).toBe(3);
    expect(ind.valorConfirmado).toBe(290);
    expect(ind.valorConcluido).toBe(210);
    expect(ind.valorEmCurso).toBe(80);
    expect(ranking([estornado, indenizado], 'categoria')[0].valor).toBe(210);
  });

  // RF051 — indenização paga com o saldo do Mercado Pago: entra o que o locador recebeu.
  test('[AUT-250] indenização recebida é o valor pago menos a tarifa real; sem a tarifa, o acordado', () => {
    expect(indenizacaoRecebidaCentavos(5000, { valor_centavos: 5100, taxa_gateway_real_centavos: 150 })).toBe(4950);
    expect(indenizacaoRecebidaCentavos(5000, { valor_centavos: 5100, taxa_gateway_real_centavos: null })).toBe(5000);
    expect(indenizacaoRecebidaCentavos(5000, { valor_centavos: 5100 })).toBe(5000);
    expect(indenizacaoRecebidaCentavos(5000, { valor_centavos: 5100, taxa_gateway_real_centavos: 0 })).toBe(5100);
  });
});
