import { calcularSplitPagamento } from '../pagamentos';
// Módulo puro das Edge Functions (sem imports do Deno): é a regra que cobra de verdade.
import { calcularSplitServerCentavos } from '../../../supabase/functions/_shared/split';

// A tela mostra o que o servidor vai cobrar: as duas contas precisam ser iguais.
describe('Regra de valores igual no app e nas Edge Functions', () => {
  test('[AUT-179] calcularSplitPagamento e calcularSplitServerCentavos dão o mesmo resultado numa varredura', () => {
    const tarifas = [
      { plataforma: 1000, gateway: 99, fixa: 0 },
      { plataforma: 1000, gateway: 498, fixa: 0 },
      { plataforma: 1000, gateway: 498, fixa: 40 },
      { plataforma: 1200, gateway: 349, fixa: 0 },
      { plataforma: 0, gateway: 99, fixa: 0 },
    ];
    const valores: number[] = [];
    for (let b = 1; b <= 5000; b++) valores.push(b);
    for (let b = 5000; b <= 2_000_000; b += 997) valores.push(b);
    valores.push(99_999_999, 99_999_999 * 30);

    let comparados = 0;
    for (const t of tarifas) {
      for (const b of valores) {
        const app = calcularSplitPagamento(b, {
          aliquotaPlataformaBps: t.plataforma,
          aliquotaGatewayBps: t.gateway,
          tarifaFixaCentavos: t.fixa,
        });
        const servidor = calcularSplitServerCentavos(b, t.plataforma, t.gateway, t.fixa);
        if (JSON.stringify(app) !== JSON.stringify(servidor)) {
          throw new Error(`Diferente para B=${b} ${JSON.stringify(t)}: ${JSON.stringify(app)} x ${JSON.stringify(servidor)}`);
        }
        comparados++;
      }
    }
    expect(comparados).toBeGreaterThan(30000);
    expect(calcularSplitServerCentavos(1000, 1000, 99, 0)).toEqual({
      valorAnuncioCentavos: 1000,
      valorLocadorCentavos: 900,
      taxaAlugappCentavos: 100,
      taxaGatewayEstimadaCentavos: 10,
      valorTotalCentavos: 1010,
    });
    expect(() => calcularSplitServerCentavos(0, 1000, 99, 0)).toThrow();
  });
});
