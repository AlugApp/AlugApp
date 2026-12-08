import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

(Element.prototype as any).scrollIntoView = () => undefined;

const HASH = 'a'.repeat(64);
// Ordem das escritas no banco: o aceite do contrato vem antes do status.
const mockOrdem: string[] = [];
const mockTabelas: Record<string, any[]> = {
  solicitacao_aluguel: [
    {
      idsolicitacao: 30, iditem: 9, idlocador: 2, idlocatario: 5, status: 'pendente',
      data_inicio_prevista: '2027-01-10', data_fim_prevista: '2027-01-12', valor_total_previsto: 100,
      eh_moderacao: false, hash_contrato_visto: HASH,
    },
  ],
  contrato_aluguel: [
    {
      idsolicitacao: 30, texto: 'CONTRATO DE ALUGUEL DE ITEM\nValor de reposição: R$ 1.500,00', hash_sha256: HASH,
      versao_modelo: 'v1', versao_numero: 1, valor_reposicao_centavos: 150000,
      aceite_locatario_em: '2027-01-01T10:00:00Z', aceite_locador_em: null, anexo_identificacao: null,
    },
  ],
  conversa_item: [],
  item: [{ iditem: 9, nome: 'Furadeira' }],
  perfil_publico: [{ id: 5, fullName: 'Bruno Lima', avatar_url: null }],
  fotoitem: [],
  avaliacao: [],
  mensagem: [],
  mensagem_conversa: [],
  mensagem_moderacao: [],
  conversa_preferencia: [],
};

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const c: any = {};
      let unico = false;
      ['select', 'or', 'order', 'in', 'eq', 'neq', 'is', 'gt', 'limit', 'single'].forEach((m) => { c[m] = () => c; });
      c.maybeSingle = () => { unico = true; return c; };
      c.update = (valores: any) => { mockOrdem.push(`update ${tabela} ${JSON.stringify(valores)}`); return c; };
      c.then = (ok: any, ko: any) => {
        const linhas = mockTabelas[tabela] ?? [];
        const data = unico ? linhas[0] ?? null : linhas;
        return Promise.resolve({ data, error: null }).then(ok, ko);
      };
      return c;
    },
    rpc: (nome: string, args: any) => {
      mockOrdem.push(`rpc ${nome} ${JSON.stringify(args)}`);
      if (nome === 'minha_conta_recebedor') {
        return Promise.resolve({ data: { conectada: true, status: 'ativa' }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
    channel: () => { const ch: any = { on: () => ch, subscribe: () => ch }; return ch; },
    removeChannel: () => undefined,
  },
}));
jest.mock('../../lib/pagamentos', () => ({
  ...jest.requireActual('../../lib/pagamentos'),
  buscarMinhaContaRecebedor: () =>
    Promise.resolve({ conectada: true, gateway: 'mercadopago', status: 'ativa', resumo: {}, expira_em: null }),
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 2, fullName: 'Ana' }, isAdmin: false }),
}));
jest.mock('../../lib/dialogo', () => ({
  avisar: () => Promise.resolve(),
  confirmar: () => Promise.resolve(true),
}));
jest.mock('../../components/Cabecalho', () => () => null);

import Chat from '../Chat';

// RF049 — Contrato de aluguel aceito pelas duas partes
describe('Chat: contrato do pedido (RF049)', () => {
  test('[AUT-163] aceitar pedido com contrato pendente abre o contrato antes de mudar o status', async () => {
    render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);

    fireEvent.click(await screen.findByText('Bruno Lima'));

    // O cartão mostra o valor de reposição do contrato e o "Ver contrato".
    expect(await screen.findByText(/Valor de reposição: R\$\s1\.500,00/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Ver contrato/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Aceitar' }));

    const modal = await screen.findByRole('dialog', { name: 'Contrato do aluguel' });
    expect(mockOrdem.some((o) => o.startsWith('update'))).toBe(false);

    fireEvent.click(within(modal).getByRole('checkbox', { name: 'Li e aceito este contrato' }));
    fireEvent.click(within(modal).getByRole('button', { name: 'Aceitar contrato e pedido' }));

    await waitFor(() =>
      expect(mockOrdem).toContain('update solicitacao_aluguel {"status":"aguardando_pagamento"}')
    );
    const aceite = mockOrdem.indexOf(`rpc aceitar_contrato {"p_idsolicitacao":30,"p_hash":"${HASH}"}`);
    const status = mockOrdem.indexOf('update solicitacao_aluguel {"status":"aguardando_pagamento"}');
    expect(aceite).toBeGreaterThanOrEqual(0);
    expect(aceite).toBeLessThan(status);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Contrato do aluguel' })).toBeNull());
  });
});
