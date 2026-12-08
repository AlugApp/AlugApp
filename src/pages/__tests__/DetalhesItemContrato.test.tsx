import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const ATUALIZADO = 'O contrato foi atualizado. Revise e aceite de novo.';
const mockTabelas: Record<string, any[]> = {};
const mockInserts: any[] = [];
const mockRespostasInsert: any[] = [];
const mockPrevias: any[] = [];

function mockItem(valorReposicao: number | null) {
  mockTabelas.item = [{
    iditem: 9, nome: 'Furadeira', idlocador: 'uuid-bruno', valor_aluguel_diario: 10,
    valor_reposicao: valorReposicao, disponivel: true, expira_em: null, datas_indisponiveis: [], adicionais: [],
  }];
}

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const c: any = {};
      let unico = false;
      let inserindo = false;
      ['select', 'eq', 'order', 'in', 'or', 'limit'].forEach((m) => { c[m] = () => c; });
      c.single = () => { unico = true; return c; };
      c.maybeSingle = () => { unico = true; return c; };
      c.insert = (linhas: any) => { mockInserts.push({ tabela, linhas }); inserindo = true; return c; };
      c.then = (ok: any, ko: any) => {
        if (inserindo && tabela === 'solicitacao_aluguel') return Promise.resolve(mockRespostasInsert.shift()).then(ok, ko);
        const linhas = mockTabelas[tabela] ?? [];
        return Promise.resolve({ data: unico ? linhas[0] ?? null : linhas, error: null }).then(ok, ko);
      };
      return c;
    },
    rpc: (nome: string) =>
      Promise.resolve(nome === 'previa_contrato' ? mockPrevias.shift() : { data: [], error: null }),
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 2, fullName: 'Ana' }, user: { id: 'uuid-ana' } }),
}));
jest.mock('../../contexts/FavoritosContext', () => ({ useFavoritos: () => null }));
jest.mock('../../components/Cabecalho', () => () => null);
jest.mock('../../components/BotaoFavorito', () => () => null);
jest.mock('../../components/AvaliacoesUsuario', () => () => null);

import DetalhesItem from '../DetalhesItem';
import { formatarDataLocal } from '../../lib/aluguel';

function daquiA(dias: number) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return formatarDataLocal(d);
}

beforeEach(() => {
  mockInserts.length = 0;
  mockRespostasInsert.length = 0;
  mockPrevias.length = 0;
  Object.assign(mockTabelas, {
    fotoitem: [],
    perfil_publico: [{ id: 5, fullName: 'Bruno Lima', avatar_url: null }],
    avaliacao: [],
    config_tarifas_pagamento: [],
  });
});

// RF049 — Contrato de aluguel aceito pelas duas partes
describe('Pedido de aluguel com contrato (RF049)', () => {
  test('[AUT-158] anúncio sem valor de reposição: pedir fica desabilitado, com o motivo', async () => {
    mockItem(null);
    render(<DetalhesItem id={9} onGoBack={jest.fn()} />);

    expect((await screen.findAllByText('Este anúncio ainda não tem valor de reposição.')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Alugar/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Solicitar/ })).toBeDisabled();
  });

  test('[AUT-160] contrato atualizado entre a prévia e o pedido: o app mostra o novo para aceitar de novo', async () => {
    mockItem(1500);
    mockPrevias.push(
      { data: { texto: 'CONTRATO PRIMEIRA VERSÃO', hash: 'h1', versao: 'v1' }, error: null },
      { data: { texto: 'CONTRATO SEGUNDA VERSÃO', hash: 'h2', versao: 'v1' }, error: null },
    );
    mockRespostasInsert.push(
      { data: null, error: { message: ATUALIZADO } },
      { data: { idsolicitacao: 40 }, error: null },
    );
    render(<DetalhesItem id={9} onGoBack={jest.fn()} />);

    // Valor de reposição claro antes de pedir.
    expect(await screen.findByText(/Valor de reposição: R\$\s1\.500,00/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Alugar/ }));
    fireEvent.change(screen.getByLabelText('Data de início'), { target: { value: daquiA(10) } });
    fireEvent.change(screen.getByLabelText('Data de devolução'), { target: { value: daquiA(12) } });
    fireEvent.click(screen.getByRole('button', { name: 'Ver contrato e pedir' }));

    let modal = await screen.findByRole('dialog', { name: 'Contrato do aluguel' });
    expect(within(modal).getByText('CONTRATO PRIMEIRA VERSÃO')).toBeInTheDocument();
    fireEvent.click(within(modal).getByRole('checkbox', { name: 'Li e aceito este contrato' }));
    fireEvent.click(within(modal).getByRole('button', { name: 'Aceitar e pedir' }));

    expect(await screen.findByText('CONTRATO SEGUNDA VERSÃO')).toBeInTheDocument();
    modal = screen.getByRole('dialog', { name: 'Contrato do aluguel' });
    expect(within(modal).queryByText('CONTRATO PRIMEIRA VERSÃO')).toBeNull();
    expect(within(modal).getByRole('alert')).toHaveTextContent(ATUALIZADO);
    expect(mockInserts[0].linhas[0]).toEqual(expect.objectContaining({ iditem: 9, hash_contrato_visto: 'h1' }));
    // Caixa desmarcada: precisa aceitar o texto novo.
    expect(within(modal).getByRole('button', { name: 'Aceitar e pedir' })).toBeDisabled();

    fireEvent.click(within(modal).getByRole('checkbox', { name: 'Li e aceito este contrato' }));
    fireEvent.click(within(modal).getByRole('button', { name: 'Aceitar e pedir' }));

    expect(await screen.findByText('Solicitação enviada com sucesso!')).toBeInTheDocument();
    expect(mockInserts[1].linhas[0]).toEqual(expect.objectContaining({ hash_contrato_visto: 'h2' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Contrato do aluguel' })).toBeNull());
  });
});
