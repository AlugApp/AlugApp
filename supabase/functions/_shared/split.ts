// Regra de valores do split (taxa do AlugApp paga pelo locador), sem nenhum import:
// o Deno usa este arquivo pelas Edge Functions e o Jest do app o importa para
// comparar com calcularSplitPagamento (src/lib/pagamentos.ts), que precisa dar
// exatamente o mesmo resultado.

export interface SplitCalculadoServer {
  /** Valor do anúncio (valor_total_previsto do pedido). */
  valorAnuncioCentavos: number;
  /** O que cai na conta do locador: valor do anúncio menos a taxa do AlugApp. */
  valorLocadorCentavos: number;
  /** Taxa do AlugApp, descontada do locador: é o `marketplace_fee`. */
  taxaAlugappCentavos: number;
  /** Tarifa do Mercado Pago somada ao total pago pelo locatário. */
  taxaGatewayEstimadaCentavos: number;
  /** Total cobrado do locatário: valor do anúncio + tarifa do Pix ou do cartão. */
  valorTotalCentavos: number;
}

/**
 * Regra de valores em centavos inteiros (a mesma de `calcularSplitPagamento` em
 * `src/lib/pagamentos.ts`):
 * 1) Taxa do AlugApp = round(B * aliquotaPlataformaBps / 10000). Vai no `marketplace_fee`
 *    e o Mercado Pago a desconta do vendedor (locador).
 * 2) Total = ceil((B + tarifaFixa) * 10000 / (10000 - aliquotaGatewayBps)). O Mercado Pago
 *    desconta a tarifa dele do vendedor; o arredondamento para cima garante que sobra
 *    pelo menos B antes da taxa do AlugApp.
 * 3) O locador recebe B - taxa do AlugApp.
 */
export function calcularSplitServerCentavos(
  valorAnuncioCentavos: number,
  aliquotaPlataformaBps: number,
  aliquotaGatewayBps: number,
  tarifaFixaCentavos = 0,
): SplitCalculadoServer {
  if (!Number.isInteger(valorAnuncioCentavos) || valorAnuncioCentavos <= 0) {
    throw new Error("Valor base do aluguel inválido.");
  }
  const pBps = Number(aliquotaPlataformaBps);
  const gBps = Number(aliquotaGatewayBps);
  const fixa = Math.max(0, Math.round(Number(tarifaFixaCentavos ?? 0)));
  if (!Number.isFinite(pBps) || pBps < 0 || pBps > 5000) {
    throw new Error("Alíquota da plataforma inválida.");
  }
  if (!Number.isFinite(gBps) || gBps < 0 || gBps >= 10000) {
    throw new Error("Alíquota do gateway inválida.");
  }

  const taxaAlugappCentavos = Math.round((valorAnuncioCentavos * pBps) / 10000);
  const valorLocadorCentavos = valorAnuncioCentavos - taxaAlugappCentavos;
  const valorTotalCentavos = Math.ceil(
    ((valorAnuncioCentavos + fixa) * 10000) / (10000 - gBps),
  );
  const taxaGatewayEstimadaCentavos = valorTotalCentavos - valorAnuncioCentavos;

  return {
    valorAnuncioCentavos,
    valorLocadorCentavos,
    taxaAlugappCentavos,
    taxaGatewayEstimadaCentavos,
    valorTotalCentavos,
  };
}
