import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

(Element.prototype as any).scrollIntoView = () => undefined;

const HASH = 'a'.repeat(64);
const UPDATE_ACEITE = 'update solicitacao_aluguel {"status":"aguardando_pagamento"}';
// Ordem do que o Chat faz no banco: conta MP, leitura do contrato, aceite, status.
const mockOrdem: string[] = [];
const mockSelects: Array<{ tabela: string; colunas: string }> = [];
const mockTabelas: Record<string, any[]> = {};
const mockFalhas = { leituraContrato: false, aceite: null as string | null };

/** Pedido 30 entre Ana (id 2, quem usa o app) e Bruno (id 5). */
function mockCenario({
  anaEhLocadora = true,
  status = 'pendente',
  hash = HASH as string | null,
  aceiteLocador = null as string | null,
  anexo = null as string | null,
} = {}) {
  mockOrdem.length = 0;
  mockSelects.length = 0;
  mockFalhas.leituraContrato = false;
  mockFalhas.aceite = null;
  Object.assign(mockTabelas, {
    solicitacao_aluguel: [
      {
        idsolicitacao: 30, iditem: 9, idlocador: anaEhLocadora ? 2 : 5, idlocatario: anaEhLocadora ? 5 : 2, status,
        data_inicio_prevista: '2027-01-10', data_fim_prevista: '2027-01-12', valor_total_previsto: 100,
        eh_moderacao: false, hash_contrato_visto: hash,
      },
    ],
    contrato_aluguel: hash
      ? [{
          idsolicitacao: 30, texto: 'CONTRATO DE ALUGUEL DE ITEM\nValor de reposição: R$ 1.500,00', hash_sha256: HASH,
          versao_modelo: 'v1', versao_numero: 1, valor_reposicao_centavos: 150000,
          aceite_locatario_em: '2027-01-01T10:00:00Z', aceite_locador_em: aceiteLocador, anexo_identificacao: anexo,
        }]
      : [],
    conversa_item: [],
    item: [{ iditem: 9, nome: 'Furadeira' }],
    perfil_publico: [{ id: 5, fullName: 'Bruno Lima', avatar_url: null }],
    fotoitem: [],
    avaliacao: [],
    mensagem: [],
    mensagem_conversa: [],
    mensagem_moderacao: [],
    conversa_preferencia: [],
  });
}

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const c: any = {};
      let unico = false;
      ['or', 'order', 'in', 'eq', 'neq', 'is', 'gt', 'limit', 'single'].forEach((m) => { c[m] = () => c; });
      c.select = (colunas: string) => { mockSelects.push({ tabela, colunas }); return c; };
      c.maybeSingle = () => { unico = true; return c; };
      c.update = (valores: any) => { mockOrdem.push(`update ${tabela} ${JSON.stringify(valores)}`); return c; };
      c.then = (ok: any, ko: any) => {
        if (tabela === 'contrato_aluguel' && unico) {
          mockOrdem.push('ler contrato_aluguel');
          if (mockFalhas.leituraContrato) {
            return Promise.resolve({ data: null, error: { message: 'Failed to fetch' } }).then(ok, ko);
          }
        }
        const linhas = mockTabelas[tabela] ?? [];
        const data = unico ? linhas[0] ?? null : linhas;
        return Promise.resolve({ data, error: null }).then(ok, ko);
      };
      return c;
    },
    rpc: (nome: string, args: any) => {
      mockOrdem.push(`rpc ${nome} ${JSON.stringify(args)}`);
      if (nome === 'aceitar_contrato' && mockFalhas.aceite) {
        return Promise.resolve({ data: null, error: { message: mockFalhas.aceite } });
      }
      return Promise.resolve({ data: null, error: null });
    },
    channel: () => { const ch: any = { on: () => ch, subscribe: () => ch }; return ch; },
    removeChannel: () => undefined,
  },
}));
jest.mock('../../lib/pagamentos', () => ({
  ...jest.requireActual('../../lib/pagamentos'),
  buscarMinhaContaRecebedor: () => {
    mockOrdem.push('buscarMinhaContaRecebedor');
    return Promise.resolve({ conectada: true, gateway: 'mercadopago', status: 'ativa', resumo: {}, expira_em: null });
  },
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

/** Abre a conversa com Bruno e clica em "Aceitar", com a ordem zerada antes do clique. */
async function aceitarPedido(antesDoClique?: () => void) {
  render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);
  fireEvent.click(await screen.findByText('Bruno Lima'));
  const aceitar = await screen.findByRole('button', { name: 'Aceitar' });
  mockOrdem.length = 0;
  antesDoClique?.();
  fireEvent.click(aceitar);
}

const MODAL = { name: 'Contrato do aluguel' };

// RF049 — Contrato de aluguel aceito pelas duas partes
describe('Chat: aceitar pedido com contrato (RF049)', () => {
  test('[AUT-163] aceitar pedido com contrato pendente abre o contrato antes de mudar o status', async () => {
    mockCenario();
    render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);
    fireEvent.click(await screen.findByText('Bruno Lima'));

    // O cartão mostra o valor de reposição do contrato e o "Ver contrato".
    expect(await screen.findByText(/Valor de reposição: R\$\s1\.500,00/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Ver contrato/ })).toBeInTheDocument();

    mockOrdem.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Aceitar' }));

    const modal = await screen.findByRole('dialog', MODAL);
    expect(mockOrdem.some((o) => o.startsWith('update'))).toBe(false);
    // A conta Mercado Pago é conferida antes de ler o contrato.
    expect(mockOrdem.indexOf('buscarMinhaContaRecebedor')).toBeLessThan(mockOrdem.indexOf('ler contrato_aluguel'));

    fireEvent.click(within(modal).getByRole('checkbox', { name: 'Li e aceito este contrato' }));
    fireEvent.click(within(modal).getByRole('button', { name: 'Aceitar contrato e pedido' }));

    await waitFor(() => expect(mockOrdem).toContain(UPDATE_ACEITE));
    const aceite = mockOrdem.indexOf(`rpc aceitar_contrato {"p_idsolicitacao":30,"p_hash":"${HASH}"}`);
    expect(aceite).toBeGreaterThan(mockOrdem.indexOf('ler contrato_aluguel'));
    expect(aceite).toBeLessThan(mockOrdem.indexOf(UPDATE_ACEITE));
    await waitFor(() => expect(screen.queryByRole('dialog', MODAL)).toBeNull());
  });

  test('[AUT-163] aceite do contrato recusado: o erro fica no modal e o status não muda', async () => {
    mockCenario();
    mockFalhas.aceite = 'O contrato só pode ser aceito enquanto o pedido está pendente.';
    await aceitarPedido();

    const modal = await screen.findByRole('dialog', MODAL);
    fireEvent.click(within(modal).getByRole('checkbox', { name: 'Li e aceito este contrato' }));
    fireEvent.click(within(modal).getByRole('button', { name: 'Aceitar contrato e pedido' }));

    expect(await within(modal).findByRole('alert')).toHaveTextContent(
      'O contrato só pode ser aceito enquanto o pedido está pendente.'
    );
    expect(mockOrdem.some((o) => o.startsWith('rpc aceitar_contrato'))).toBe(true);
    expect(mockOrdem.some((o) => o.startsWith('update'))).toBe(false);
  });

  test('[AUT-163] pedido antigo, sem contrato: aceita direto, sem ler contrato nem abrir o modal', async () => {
    mockCenario({ hash: null });
    await aceitarPedido();

    await waitFor(() => expect(mockOrdem).toContain(UPDATE_ACEITE));
    expect(mockOrdem).not.toContain('ler contrato_aluguel');
    expect(screen.queryByRole('dialog', MODAL)).toBeNull();
    expect(screen.queryByRole('button', { name: /Ver contrato/ })).toBeNull();
  });

  test('[AUT-163] contrato já aceito pelo locador: segue direto para o status', async () => {
    mockCenario({ aceiteLocador: '2027-01-02T10:00:00Z' });
    await aceitarPedido();

    await waitFor(() => expect(mockOrdem).toContain(UPDATE_ACEITE));
    expect(mockOrdem.indexOf('ler contrato_aluguel')).toBeLessThan(mockOrdem.indexOf(UPDATE_ACEITE));
    expect(mockOrdem.some((o) => o.startsWith('rpc aceitar_contrato'))).toBe(false);
    expect(screen.queryByRole('dialog', MODAL)).toBeNull();
  });

  test('[AUT-163] falha ao ler o contrato de um pedido com contrato: avisa e não aceita o pedido', async () => {
    mockCenario();
    // A falha vale a partir do clique (o resumo do cartão já foi lido).
    await aceitarPedido(() => { mockFalhas.leituraContrato = true; });

    expect(await screen.findByText('Não foi possível abrir o contrato. Tente novamente.')).toBeInTheDocument();
    expect(mockOrdem).toContain('ler contrato_aluguel');
    expect(mockOrdem.some((o) => o.startsWith('update'))).toBe(false);
    expect(screen.queryByRole('dialog', MODAL)).toBeNull();
  });
});

describe('Chat: ver o contrato do pedido (RF049)', () => {
  test('[AUT-168] quem alugou abre "Ver contrato" e vê o texto e o anexo, lidos pelas colunas liberadas', async () => {
    mockCenario({
      anaEhLocadora: false,
      status: 'aprovado',
      aceiteLocador: '2027-01-02T10:00:00Z',
      anexo: 'Anexo de identificação do contrato\nLOCATÁRIO: Ana, id AlugApp 2, CPF ***.456.789-**',
    });
    render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Minhas Requisições/ }));
    fireEvent.click(await screen.findByText('Bruno Lima'));

    expect(await screen.findByText(/Valor de reposição: R\$\s1\.500,00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Ver contrato/ }));

    const modal = await screen.findByRole('dialog', MODAL);
    expect(within(modal).getByText(/CONTRATO DE ALUGUEL DE ITEM/)).toBeInTheDocument();
    expect(within(modal).getByRole('heading', { name: 'Anexo de identificação' })).toBeInTheDocument();
    expect(within(modal).getByText(/CPF \*\*\*\.456\.789-\*\*/)).toBeInTheDocument();
    expect(within(modal).queryByRole('checkbox')).toBeNull();

    // Sem select('*'): os IPs e o anexo completo não têm grant para o app.
    const leituras = mockSelects.filter((s) => s.tabela === 'contrato_aluguel');
    expect(leituras.length).toBeGreaterThan(0);
    leituras.forEach(({ colunas }) => {
      expect(colunas).not.toContain('*');
      expect(colunas).not.toMatch(/_ip|anexo_completo/);
    });

    fireEvent.click(within(modal).getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByRole('dialog', MODAL)).toBeNull();
  });
});
