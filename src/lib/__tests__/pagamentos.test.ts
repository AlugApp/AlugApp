import {
  calcularOpcoesPagamento,
  calcularRecebimentoLocador,
  calcularSplitPagamento,
  extrairAssinaturaMP,
  extrairErroEdgeFunction,
  formatarCentavosBRL,
  formatarFormaPagamentoMP,
  formatarPercentualBps,
  formatarStatusPagamentoMP,
  mapearStatusOrderMP,
  montarEventKeyMP,
  montarManifestMercadoPago,
  normalizarTimestampMP,
  reaisParaCentavos,
  sanitizarSearchRetornoMP,
  TARIFAS_FALLBACK_PADRAO,
  TAXA_ALUGAPP_PADRAO,
  taxaAlugappDasTarifas,
  textoTaxaAlugappLocador,
} from '../pagamentos';

describe('Helpers de segurança e precisão do Mercado Pago (M12)', () => {
  test('[AUT-043] reaisParaCentavos converte sem erro de ponto flutuante', () => {
    expect(reaisParaCentavos(19.99)).toBe(1999);
    expect(reaisParaCentavos('149.90')).toBe(14990);
    expect(reaisParaCentavos('35,5')).toBe(3550);
  });

  test('[AUT-044] extrairAssinaturaMP e montarManifestMercadoPago seguem especificação oficial', () => {
    const parsed = extrairAssinaturaMP(
      'ts=1732500000,v1=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    );
    expect(parsed).toEqual({
      ts: 1732500000,
      v1: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    });
    expect(extrairAssinaturaMP('ts=abc,v1=123')).toBeNull();

    expect(
      montarManifestMercadoPago({
        dataId: 'ABC123',
        requestId: 'req-99',
        ts: 1732500000,
      })
    ).toBe('id:abc123;request-id:req-99;ts:1732500000;');
  });

  test('[AUT-045] normalizarTimestampMP converte milissegundos e montarEventKeyMP distingue reembolsos', () => {
    expect(normalizarTimestampMP(1732500000123)).toBe(1732500000);
    expect(normalizarTimestampMP(1732500000)).toBe(1732500000);

    expect(montarEventKeyMP('ORD01ABC', 'approved', 0)).toBe('ORD01ABC:approved:0');
    expect(montarEventKeyMP('ORD01ABC', 'approved', 5000)).toBe('ORD01ABC:approved:5000');
    expect(montarEventKeyMP('ORD01ABC', 'refunded', 10000)).toBe('ORD01ABC:refunded:10000');
  });

  test('[AUT-046] montarManifestMercadoPago converte IDs alfanuméricos de Order (ORD...) para lowercase', () => {
    expect(
      montarManifestMercadoPago({
        dataId: 'ORD01M28P44G5FG8RJPM579EH56FV',
        requestId: 'req-order-1',
        ts: 1742505638683,
      })
    ).toBe('id:ord01m28p44g5fg8rjpm579eh56fv;request-id:req-order-1;ts:1742505638683;');
  });

  test('[AUT-047] mapearStatusOrderMP traduz todos os status da API de Orders corretamente', () => {
    expect(mapearStatusOrderMP('processed', 10000, 0)).toBe('approved');
    expect(mapearStatusOrderMP('processed', 10000, 3000)).toBe('approved');
    expect(mapearStatusOrderMP('processed', 10000, 10000)).toBe('refunded');
    expect(mapearStatusOrderMP('refunded', 10000, 10000)).toBe('refunded');
    expect(mapearStatusOrderMP('failed', 10000, 0)).toBe('rejected');
    expect(mapearStatusOrderMP('canceled', 10000, 0)).toBe('cancelled');
    expect(mapearStatusOrderMP('expired', 10000, 0)).toBe('cancelled');
    expect(mapearStatusOrderMP('charged_back', 10000, 0)).toBe('charged_back');
    expect(mapearStatusOrderMP('in_mediation', 10000, 0)).toBe('in_mediation');
    expect(mapearStatusOrderMP('processing', 10000, 0)).toBe('in_process');
    expect(mapearStatusOrderMP('created', 10000, 0)).toBe('pending');
    expect(mapearStatusOrderMP('action_required', 10000, 0)).toBe('pending');
  });

  test('[AUT-048] extrairErroEdgeFunction extrai erro real JSON, traduz 401 e falha de rede', async () => {
    const httpErr409 = {
      message: 'Edge Function returned a non-2xx status code',
      context: {
        status: 409,
        json: async () => ({ error: 'Prazo de pagamento expirado' }),
      },
    };
    await expect(extrairErroEdgeFunction(httpErr409, 'Fallback')).resolves.toBe(
      'Prazo de pagamento expirado'
    );

    const httpErr401 = {
      message: 'Edge Function returned a non-2xx status code',
      context: {
        status: 401,
        json: async () => ({ error: 'Sessão inválida' }),
      },
    };
    await expect(extrairErroEdgeFunction(httpErr401, 'Fallback')).resolves.toContain(
      'sessão expirou ou foi encerrada em outra aba'
    );

    const networkErr = { message: 'Failed to send a request to the Edge Function' };
    await expect(extrairErroEdgeFunction(networkErr, 'Fallback')).resolves.toContain(
      'Serviço de pagamento indisponível no momento'
    );
  });

  test('[AUT-049] formatarFormaPagamentoMP formata cartão com 4 últimos dígitos (PCI-DSS) e outros meios', () => {
    expect(formatarFormaPagamentoMP('visa', 'credit_card', '5682')).toBe(
      'Cartão de crédito Visa •••• 5682'
    );
    expect(formatarFormaPagamentoMP('master', 'debit_card', '4235641234565682')).toBe(
      'Cartão de débito Mastercard'
    );
    expect(formatarFormaPagamentoMP('account_money', 'account_money', null)).toBe(
      'Saldo Mercado Pago'
    );
    expect(formatarFormaPagamentoMP('pix', 'bank_transfer', null)).toBe('Pix');
    expect(formatarFormaPagamentoMP('bolbradesco', 'ticket', null)).toBe('Boleto');
  });

  test('[AUT-050] formatarStatusPagamentoMP traduz status do Mercado Pago para português', () => {
    expect(formatarStatusPagamentoMP('approved').label).toBe('Aprovado');
    expect(formatarStatusPagamentoMP('refunded').label).toBe('Estornado');
    expect(formatarStatusPagamentoMP('pending').label).toBe('Pendente');
    expect(formatarStatusPagamentoMP('rejected').label).toBe('Recusado');
    expect(formatarStatusPagamentoMP('charged_back').label).toBe('Contestado');
  });

  test('[AUT-051] sanitizarSearchRetornoMP remove todos os parâmetros do Mercado Pago e preserva OAuth ?code=', () => {
    const dirty =
      '?mp_status=success&ref=347b662f-df83-45e7-ae9a-692b7a9f37b9&collection_id=192524163894&collection_status=approved&payment_id=192524163894&status=approved&external_reference=347b662f-df83-45e7-ae9a-692b7a9f37b9&payment_type=credit_card&merchant_order_id=46561315827&preference_id=3873514701-c7ac8aa8-222e-46c8-bace-4912c0b58ef7&site_id=MLB&processing_mode=manual&merchant_account_id=null&order_id=ORDTST01M8PWEYSXVVQC63G5Q5GQHCXE';
    expect(sanitizarSearchRetornoMP(dirty)).toEqual({
      searchLimpo: '',
      removeu: true,
    });

    expect(sanitizarSearchRetornoMP('?code=oauth-123&payment_id=999')).toEqual({
      searchLimpo: '?code=oauth-123',
      removeu: true,
    });

    expect(sanitizarSearchRetornoMP('?code=oauth-123')).toEqual({
      searchLimpo: '?code=oauth-123',
      removeu: false,
    });
  });

  test('calcularSplitPagamento recusa valor e alíquotas inválidas', () => {
    expect(() =>
      calcularSplitPagamento(10000, {
        aliquotaPlataformaBps: 1000,
        aliquotaGatewayBps: 10000,
        tarifaFixaCentavos: 0,
      })
    ).toThrow();
    expect(() => calcularSplitPagamento(0, { aliquotaPlataformaBps: 1000, aliquotaGatewayBps: 99 })).toThrow();
    expect(() => calcularSplitPagamento(10.5, { aliquotaPlataformaBps: 1000, aliquotaGatewayBps: 99 })).toThrow();
    expect(() => calcularSplitPagamento(1000, { aliquotaPlataformaBps: 6000, aliquotaGatewayBps: 99 })).toThrow();
  });

  test('calcularOpcoesPagamento ordena, filtra inativas e informa limite de parcelamento', () => {
    const opcoes = calcularOpcoesPagamento(
      10000,
      [
        { ...TARIFAS_FALLBACK_PADRAO[1], ordem: 2, ativo: true },
        { ...TARIFAS_FALLBACK_PADRAO[0], ordem: 1, ativo: true },
        {
          id: 99,
          gateway: 'mercadopago',
          metodo: 'boleto',
          rotulo: 'Boleto',
          aliquota_plataforma_bps: 1000,
          aliquota_gateway_bps: 349,
          tarifa_fixa_centavos: 0,
          ativo: false,
          ordem: 3,
        },
      ],
      { permiteParcelamento: true, maxParcelas: 6 }
    );

    expect(opcoes.map((o) => o.metodo)).toEqual(['pix', 'cartao_credito']);
    expect(opcoes[0].valorTotalCentavos).toBe(10100);
    expect(opcoes[0].valorLocadorCentavos).toBe(9000);
    expect(opcoes[0].detalheParcelamento).toBeNull();
    expect(opcoes[1].valorTotalCentavos).toBe(10525);
    expect(opcoes[1].valorLocadorCentavos).toBe(9000);
    expect(opcoes[1].detalheParcelamento).toContain('6x');

    const aVista = calcularOpcoesPagamento(10000, TARIFAS_FALLBACK_PADRAO, {
      permiteParcelamento: false,
      maxParcelas: 1,
    });
    expect(aVista[1].detalheParcelamento).toContain('1x');
  });

  test('formatarPercentualBps e formatarCentavosBRL formatam em pt-BR', () => {
    expect(formatarPercentualBps(99)).toBe('0,99%');
    expect(formatarPercentualBps(498)).toBe('4,98%');
    expect(formatarPercentualBps(1000)).toBe('10%');
    expect(formatarCentavosBRL(11577)).toBe('R$ 115,77');
  });
});

// Taxa do AlugApp paga pelo locador: o locatário paga só o anúncio + a tarifa do meio de pagamento.
describe('Taxa do AlugApp descontada do locador', () => {
  const PIX = { aliquotaPlataformaBps: 1000, aliquotaGatewayBps: 99, tarifaFixaCentavos: 0 };
  const CARTAO = { aliquotaPlataformaBps: 1000, aliquotaGatewayBps: 498, tarifaFixaCentavos: 0 };

  /** O que sobra para o locador se o Mercado Pago arredondar a tarifa dele para cima (pior caso). */
  const liquidoLocador = (total: number, gatewayBps: number, marketplaceFee: number) =>
    total - Math.ceil((total * gatewayBps) / 10000) - marketplaceFee;

  test('[AUT-170] aluguel de R$ 10,00: Pix cobra R$ 10,10 e cartão R$ 10,53, com marketplace_fee de R$ 1,00', () => {
    expect(calcularSplitPagamento(1000, PIX)).toEqual({
      valorAnuncioCentavos: 1000,
      valorLocadorCentavos: 900,
      taxaAlugappCentavos: 100,
      taxaGatewayEstimadaCentavos: 10,
      valorTotalCentavos: 1010,
    });
    expect(calcularSplitPagamento(1000, CARTAO)).toEqual({
      valorAnuncioCentavos: 1000,
      valorLocadorCentavos: 900,
      taxaAlugappCentavos: 100,
      taxaGatewayEstimadaCentavos: 53,
      valorTotalCentavos: 1053,
    });
    // Na conta do locador cai R$ 9,00 (Pix) e R$ 9,00 ou R$ 9,01 (cartão), nunca menos.
    expect(liquidoLocador(1010, 99, 100)).toBe(900);
    expect(liquidoLocador(1053, 498, 100)).toBeGreaterThanOrEqual(900);
  });

  test('[AUT-171] arredonda o total para cima: o locador nunca recebe menos que o anúncio menos 10%, de 1 centavo a valores altos', () => {
    // Valores pequenos
    expect(calcularSplitPagamento(1, PIX)).toMatchObject({ valorTotalCentavos: 2, taxaAlugappCentavos: 0, valorLocadorCentavos: 1 });
    expect(calcularSplitPagamento(100, PIX)).toMatchObject({ valorTotalCentavos: 101, taxaAlugappCentavos: 10, valorLocadorCentavos: 90 });
    expect(calcularSplitPagamento(100, CARTAO)).toMatchObject({ valorTotalCentavos: 106, taxaAlugappCentavos: 10, valorLocadorCentavos: 90 });
    // Taxa do AlugApp arredondada ao centavo mais próximo (R$ 0,05 -> 1 centavo; R$ 0,04 -> 0)
    expect(calcularSplitPagamento(5, PIX).taxaAlugappCentavos).toBe(1);
    expect(calcularSplitPagamento(4, PIX).taxaAlugappCentavos).toBe(0);
    // Valor alto: 30 diárias do máximo permitido (R$ 999.999,99)
    const alto = calcularSplitPagamento(99_999_999 * 30, CARTAO);
    expect(alto.taxaAlugappCentavos).toBe(299_999_997);
    expect(alto.valorLocadorCentavos).toBe(99_999_999 * 30 - 299_999_997);

    const amostras = [1, 2, 3, 7, 50, 99, 100, 101, 999, 1000, 1001, 1234, 4999, 9999, 10000, 123456, 2_999_999_970];
    for (const tarifa of [PIX, CARTAO, { ...CARTAO, tarifaFixaCentavos: 40 }]) {
      for (const b of amostras) {
        const s = calcularSplitPagamento(b, tarifa);
        const fixa = tarifa.tarifaFixaCentavos;
        // Soma fecha: total = locador + taxa AlugApp + tarifa estimada
        expect(s.valorLocadorCentavos + s.taxaAlugappCentavos + s.taxaGatewayEstimadaCentavos).toBe(s.valorTotalCentavos);
        // Depois da tarifa do Mercado Pago (e da fixa) e do marketplace_fee, sobra pelo menos B - taxa
        expect(liquidoLocador(s.valorTotalCentavos, tarifa.aliquotaGatewayBps, s.taxaAlugappCentavos) - fixa)
          .toBeGreaterThanOrEqual(b - s.taxaAlugappCentavos);
        // E o total é o menor possível: 1 centavo a menos já não cobre a tarifa
        expect(((s.valorTotalCentavos - 1) * (10000 - tarifa.aliquotaGatewayBps)) / 10000).toBeLessThan(b + fixa);
        // marketplace_fee cabe no que sobra para o locador depois da tarifa do Mercado Pago
        expect(s.taxaAlugappCentavos).toBeLessThanOrEqual(b);
      }
    }
  });

  test('[AUT-172] texto da taxa do AlugApp para o locador mostra quanto ele recebe', () => {
    expect(calcularRecebimentoLocador(1000)).toEqual({ taxaAlugappCentavos: 100, valorLocadorCentavos: 900 });
    expect(calcularRecebimentoLocador(2550, 1000)).toEqual({ taxaAlugappCentavos: 255, valorLocadorCentavos: 2295 });
    expect(textoTaxaAlugappLocador()).toBe(
      'Taxa do AlugApp: 10% de cada aluguel, descontada do valor que você recebe. Num aluguel de R$ 10,00 você recebe R$ 9,00.'
    );
    expect(textoTaxaAlugappLocador(2500, { bps: 1000, variaPorMeio: false }, 'Numa diária de')).toBe(
      'Taxa do AlugApp: 10% de cada aluguel, descontada do valor que você recebe. Numa diária de R$ 25,00 você recebe R$ 22,50.'
    );
    // Valor vazio ou inválido volta para o exemplo de R$ 10,00
    expect(textoTaxaAlugappLocador(0)).toContain('Num aluguel de R$ 10,00 você recebe R$ 9,00.');
    // Taxa diferente por meio de pagamento: mostra a maior e o mínimo que o locador recebe
    expect(textoTaxaAlugappLocador(1000, { bps: 1200, variaPorMeio: true })).toBe(
      'Taxa do AlugApp: até 12% de cada aluguel, conforme o meio de pagamento, descontada do valor que você recebe. Num aluguel de R$ 10,00 você recebe pelo menos R$ 8,80.'
    );
  });

  test('[AUT-180] a taxa mostrada ao locador vem das tarifas ativas: a maior delas, ou 10% se não houver', () => {
    const pix = TARIFAS_FALLBACK_PADRAO[0];
    const cartao = TARIFAS_FALLBACK_PADRAO[1];
    expect(taxaAlugappDasTarifas(TARIFAS_FALLBACK_PADRAO)).toEqual({ bps: 1000, variaPorMeio: false });
    expect(taxaAlugappDasTarifas([{ ...pix, aliquota_plataforma_bps: 800 }, { ...cartao, aliquota_plataforma_bps: 800 }]))
      .toEqual({ bps: 800, variaPorMeio: false });
    expect(taxaAlugappDasTarifas([{ ...pix, aliquota_plataforma_bps: 800 }, { ...cartao, aliquota_plataforma_bps: 1200 }]))
      .toEqual({ bps: 1200, variaPorMeio: true });
    // Meio inativo não conta
    expect(taxaAlugappDasTarifas([{ ...pix, aliquota_plataforma_bps: 800 }, { ...cartao, aliquota_plataforma_bps: 1200, ativo: false }]))
      .toEqual({ bps: 800, variaPorMeio: false });
    // Sem tarifa válida (leitura falhou ou tabela vazia): 10%
    expect(taxaAlugappDasTarifas([])).toEqual(TAXA_ALUGAPP_PADRAO);
    expect(taxaAlugappDasTarifas(null)).toEqual({ bps: 1000, variaPorMeio: false });
    expect(taxaAlugappDasTarifas([{ ...pix, aliquota_plataforma_bps: Number.NaN }])).toEqual(TAXA_ALUGAPP_PADRAO);
  });
});
