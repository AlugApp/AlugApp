import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const ATUALIZADO = 'O contrato foi atualizado. Revise e aceite de novo.';
const CONFLITO = 'O período conflita com um aluguel ativo deste item';
const mockTabelas: Record<string, any[]> = {};
const mockInserts: any[] = [];
// Respostas do INSERT, em ordem; uma função roda na hora (simula o dono mudando o anúncio).
const mockRespostasInsert: Array<any | (() => any)> = [];
const mockPrevias: any[] = [];
const mockChamadasPrevia: any[] = [];

function mockItem(valorReposicao: number | null) {
  mockTabelas.item = [{
    iditem: 9, nome: 'Furadeira', idlocador: 'uuid-bruno', valor_aluguel_diario: 10,
    valor_reposicao: valorReposicao, disponivel: true, expira_em: null, datas_indisponiveis: [],
    adicionais: ['Entrega incluída'],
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
        if (inserindo && tabela === 'solicitacao_aluguel') {
          const resposta = mockRespostasInsert.shift();
          return Promise.resolve(typeof resposta === 'function' ? resposta() : resposta).then(ok, ko);
        }
        const linhas = mockTabelas[tabela] ?? [];
        return Promise.resolve({ data: unico ? linhas[0] ?? null : linhas, error: null }).then(ok, ko);
      };
      return c;
    },
    rpc: (nome: string, args: any) => {
      if (nome !== 'previa_contrato') return Promise.resolve({ data: [], error: null });
      mockChamadasPrevia.push(args);
      return Promise.resolve(mockPrevias.shift());
    },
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

const MODAL = { name: 'Contrato do aluguel' };

/** Marca a caixa e aceita o contrato aberto. */
function aceitarContratoAberto() {
  const modal = screen.getByRole('dialog', MODAL);
  fireEvent.click(within(modal).getByRole('checkbox', { name: 'Li e aceito este contrato' }));
  fireEvent.click(within(modal).getByRole('button', { name: 'Aceitar e pedir' }));
}

beforeEach(() => {
  mockInserts.length = 0;
  mockRespostasInsert.length = 0;
  mockPrevias.length = 0;
  mockChamadasPrevia.length = 0;
  Object.assign(mockTabelas, {
    fotoitem: [],
    perfil_publico: [{ id: 5, fullName: 'Bruno Lima', avatar_url: null }],
    avaliacao: [],
    config_tarifas_pagamento: [],
  });
});

// RF048 e RF049 — Anúncio protegido e contrato aceito no pedido
describe('Pedido de aluguel com contrato (RF048, RF049)', () => {
  test('[AUT-166] anúncio sem valor de reposição: pedir fica desabilitado, com o motivo', async () => {
    mockItem(null);
    render(<DetalhesItem id={9} onGoBack={jest.fn()} />);

    expect((await screen.findAllByText('Este anúncio ainda não tem valor de reposição.')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Alugar/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Solicitar/ })).toBeDisabled();
  });

  test('[AUT-167] pedir aluguel aceitando o contrato: prévia das datas, hash e entrega no pedido, erro comum como antes e contrato atualizado reaberto com o valor de reposição atual', async () => {
    mockItem(1500);
    const inicio = daquiA(10);
    const fim = daquiA(12);
    mockPrevias.push(
      { data: { texto: 'CONTRATO PRIMEIRA VERSÃO', hash: 'h1', versao: 'v1' }, error: null },
      { data: { texto: 'CONTRATO PRIMEIRA VERSÃO', hash: 'h1', versao: 'v1' }, error: null },
      { data: { texto: 'CONTRATO SEGUNDA VERSÃO', hash: 'h2', versao: 'v1' }, error: null },
    );
    mockRespostasInsert.push(
      { data: null, error: { message: CONFLITO } },
      () => {
        // O dono subiu o valor de reposição entre a prévia e o pedido.
        mockTabelas.item[0].valor_reposicao = 2000;
        return { data: null, error: { message: ATUALIZADO } };
      },
      { data: { idsolicitacao: 40 }, error: null },
    );
    render(<DetalhesItem id={9} onGoBack={jest.fn()} />);

    // Valor de reposição claro antes de pedir.
    expect(await screen.findByText(/Valor de reposição: R\$\s1\.500,00/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Alugar/ }));
    fireEvent.change(screen.getByLabelText('Data de início'), { target: { value: inicio } });
    fireEvent.change(screen.getByLabelText('Data de devolução'), { target: { value: fim } });
    fireEvent.click(screen.getByRole('radio', { name: 'Entrega' }));

    // 1) Erro do pedido que não é do contrato: fecha o contrato e mostra como antes.
    fireEvent.click(screen.getByRole('button', { name: 'Ver contrato e pedir' }));
    expect(await screen.findByText('CONTRATO PRIMEIRA VERSÃO')).toBeInTheDocument();
    expect(mockChamadasPrevia[0]).toEqual({ p_iditem: 9, p_inicio: inicio, p_fim: fim });
    expect(within(screen.getByRole('dialog', MODAL)).getByText(/Valor de reposição: R\$\s1\.500,00/)).toBeInTheDocument();
    aceitarContratoAberto();

    expect(await screen.findByText(`Erro ao enviar solicitação: ${CONFLITO}`)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', MODAL)).toBeNull();
    expect(mockInserts[0].linhas[0]).toEqual(
      expect.objectContaining({ iditem: 9, hash_contrato_visto: 'h1', modalidade_entrega: 'entrega' })
    );

    // 2) Contrato atualizado: reabre com o texto novo e o valor de reposição relido.
    fireEvent.click(screen.getByRole('button', { name: 'Ver contrato e pedir' }));
    expect(await screen.findByText('CONTRATO PRIMEIRA VERSÃO')).toBeInTheDocument();
    aceitarContratoAberto();

    expect(await screen.findByText('CONTRATO SEGUNDA VERSÃO')).toBeInTheDocument();
    const modal = screen.getByRole('dialog', MODAL);
    expect(within(modal).getByRole('alert')).toHaveTextContent(ATUALIZADO);
    expect(within(modal).getByText(/Valor de reposição: R\$\s2\.000,00/)).toBeInTheDocument();
    expect(mockChamadasPrevia).toHaveLength(3);
    expect(mockChamadasPrevia[2]).toEqual({ p_iditem: 9, p_inicio: inicio, p_fim: fim });
    // Caixa desmarcada: precisa aceitar o texto novo.
    expect(within(modal).getByRole('button', { name: 'Aceitar e pedir' })).toBeDisabled();

    // 3) Aceite do texto novo: pedido enviado com o hash novo.
    aceitarContratoAberto();
    expect(await screen.findByText('Solicitação enviada com sucesso!')).toBeInTheDocument();
    expect(mockInserts[2].linhas[0]).toEqual(
      expect.objectContaining({ hash_contrato_visto: 'h2', modalidade_entrega: 'entrega' })
    );
    await waitFor(() => expect(screen.queryByRole('dialog', MODAL)).toBeNull());
  });

  test('[AUT-243] Solicitar Aluguel cabe na tela: fica acima da barra inferior, o conteúdo rola, os botões ficam fora da rolagem e um erro volta ao topo', async () => {
    mockItem(1500);
    render(<DetalhesItem id={9} onGoBack={jest.fn()} />);
    expect(await screen.findByText(/Valor de reposição: R\$\s1\.500,00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Alugar/ }));

    const dialogo = screen.getByRole('dialog', { name: 'Solicitar aluguel' });
    // A barra inferior é z-50; o contrato, z-[90].
    expect(screen.getByTestId('solicitar-fundo').className).toContain('z-[80]');
    expect(dialogo.className).toContain('max-h-[calc(100vh-2rem)]');

    const conteudo = within(dialogo).getByTestId('solicitar-conteudo');
    expect(conteudo.className).toContain('overflow-y-auto');
    expect(within(conteudo).getByLabelText('Data de início')).toBeInTheDocument();
    const pedir = within(dialogo).getByRole('button', { name: 'Ver contrato e pedir' });
    expect(conteudo.contains(pedir)).toBe(false);
    expect(conteudo.contains(within(dialogo).getByRole('button', { name: 'Cancelar' }))).toBe(false);

    // Rolado até o fim, pede sem datas: o erro aparece no topo e a rolagem volta para ele.
    let topo = 300;
    Object.defineProperty(conteudo, 'scrollTop', { configurable: true, get: () => topo, set: (v) => { topo = v; } });
    fireEvent.click(pedir);
    await waitFor(() => expect(topo).toBe(0));
    expect(mockChamadasPrevia).toHaveLength(0);
  });
});
