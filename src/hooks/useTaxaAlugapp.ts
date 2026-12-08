import { useEffect, useState } from 'react';
import {
  buscarTarifasPagamento,
  TAXA_ALUGAPP_PADRAO,
  TaxaAlugappExibicao,
  taxaAlugappDasTarifas,
} from '../lib/pagamentos';

/**
 * Taxa do AlugApp que o locador vê nos textos (anúncio e Perfil), lida da tabela
 * de tarifas que o Admin edita. Começa em 10% e fica em 10% se a leitura falhar.
 */
export function useTaxaAlugapp(): TaxaAlugappExibicao {
  const [taxa, setTaxa] = useState<TaxaAlugappExibicao>(TAXA_ALUGAPP_PADRAO);

  useEffect(() => {
    let ativo = true;
    buscarTarifasPagamento()
      .then((tarifas) => {
        if (ativo) setTaxa(taxaAlugappDasTarifas(tarifas));
      })
      .catch(() => undefined);
    return () => {
      ativo = false;
    };
  }, []);

  return taxa;
}
