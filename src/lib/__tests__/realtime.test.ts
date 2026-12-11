import { nomeCanalUnico, ouvirSolicitacoes } from '../realtime';

function canalFalso() {
  const assinaturas: any[] = [];
  const canal: any = {
    on: (tipo: string, config: any, cb: any) => {
      assinaturas.push({ tipo, config, cb });
      return canal;
    },
  };
  return { canal, assinaturas };
}

describe('Assinaturas Realtime de solicitação (RNF006)', () => {
  test('[AUT-059] toda assinatura é filtrada no servidor pelo usuário logado', () => {
    const { canal, assinaturas } = canalFalso();
    const aoMudar = jest.fn();

    expect(ouvirSolicitacoes(canal, 7, aoMudar)).toBe(canal);

    expect(assinaturas.map((a) => `${a.config.event} ${a.config.filter}`)).toEqual([
      'INSERT idlocador=eq.7',
      'INSERT idlocatario=eq.7',
      'UPDATE idlocador=eq.7',
      'UPDATE idlocatario=eq.7',
    ]);
    assinaturas.forEach((a) => {
      expect(a.tipo).toBe('postgres_changes');
      expect(a.config.table).toBe('solicitacao_aluguel');
      expect(a.cb).toBe(aoMudar);
    });
  });

  test('[AUT-060] permite limitar a assinatura a um papel e a um evento', () => {
    const { canal, assinaturas } = canalFalso();
    ouvirSolicitacoes(canal, 3, jest.fn(), { eventos: ['INSERT'], papeis: ['idlocador'] });
    expect(assinaturas).toHaveLength(1);
    expect(assinaturas[0].config).toMatchObject({ event: 'INSERT', filter: 'idlocador=eq.3' });
  });
});

describe('Canais Realtime que fecham e reabrem (varredura do front-end)', () => {
  test('[AUT-259] cada assinatura usa um nome novo, para não cair no canal que ainda está saindo', () => {
    const a = nomeCanalUnico('app-sol-notifs-7');
    const b = nomeCanalUnico('app-sol-notifs-7');
    expect(a).not.toBe(b);
    expect(a.startsWith('app-sol-notifs-7-')).toBe(true);
    expect(b.startsWith('app-sol-notifs-7-')).toBe(true);
  });
});
