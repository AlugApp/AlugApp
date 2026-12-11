import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

// Busca de anúncios (tabela item): responde na hora, vazia, ou fica pendente até
// o teste responder, para chegar fora de ordem como numa rede instável.
type Pendente = { termo: string; responder: (resposta: any) => void };
const mockPendentes: Pendente[] = [];
let mockSegurarBusca = false;

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      let termo = '';
      const c: any = {};
      ['select', 'eq', 'is', 'in', 'neq', 'gt', 'gte', 'lte', 'order', 'limit', 'single', 'maybeSingle'].forEach((m) => { c[m] = () => c; });
      c.or = (filtro: string) => { termo = filtro; return c; };
      c.then = (ok: any, ko: any) => {
        if (tabela === 'item' && mockSegurarBusca) {
          return new Promise((responder) => { mockPendentes.push({ termo, responder }); }).then(ok, ko);
        }
        return Promise.resolve({ data: [], error: null }).then(ok, ko);
      };
      return c;
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'uuid-eu' }, profile: { id: 2 } }),
}));
jest.mock('../../contexts/FavoritosContext', () => ({ useFavoritos: () => null }));
jest.mock('../../hooks/useTaxaAlugapp', () => ({ useTaxaAlugapp: () => ({ bps: 1000, variaPorMeio: false }) }));
jest.mock('../../components/Cabecalho', () => ({ children }: any) => <header>{children}</header>);
jest.mock('../../components/NotificacoesBell', () => () => null);
jest.mock('../../components/BotaoFavorito', () => () => null);
jest.mock('../../components/AvaliacoesUsuario', () => () => null);

import Home from '../Home';
import { CampoDiariaAtraso, CampoValorDiaria, CampoValorReposicao } from '../../components/FormAnuncio';
import { lerValor } from '../../lib/limites';

const navegacaoHome = {
  onGoToAnnounce: jest.fn(), onGoToPerfil: jest.fn(), onGoToMyAnnouncements: jest.fn(), onOpenItem: jest.fn(),
  onGoToDashboard: jest.fn(), onGoToChat: jest.fn(),
};
const ERRO_BUSCA = 'Não foi possível carregar os anúncios. Verifique a conexão e tente de novo.';
const FALHA_DE_REDE = { data: null, error: { message: 'TypeError: Failed to fetch', code: '' } };
const anuncio = (iditem: number, nome: string) => ({
  iditem, nome, valor_aluguel_diario: 25, valor_aluguel_semana: 150, valor_aluguel_mensal: 500,
  categoria: { nome_categoria: 'Ferramentas' }, latitude: null, longitude: null,
});

function CamposDeValor() {
  const [diaria, setDiaria] = useState('');
  const [reposicao, setReposicao] = useState('');
  const [atraso, setAtraso] = useState('');
  return (
    <>
      <CampoValorDiaria valor={diaria} onChange={setDiaria} numero={lerValor(diaria)} />
      <CampoValorReposicao valor={reposicao} onChange={setReposicao} numero={lerValor(reposicao)} />
      <CampoDiariaAtraso valor={atraso} onChange={setAtraso} numero={lerValor(atraso)} />
    </>
  );
}

/** Digita tecla a tecla, como no celular, a partir do campo vazio. */
function digitarNoCampo(campo: HTMLInputElement, texto: string) {
  fireEvent.change(campo, { target: { value: '' } });
  for (const tecla of texto) fireEvent.change(campo, { target: { value: campo.value + tecla } });
}

const responder = async (n: number, resposta: any) => {
  await act(async () => { mockPendentes[n].responder(resposta); });
};

beforeAll(() => {
  // O Início volta ao topo ao terminar de carregar; o jsdom não rola.
  window.scrollTo = jest.fn() as any;
});

beforeEach(() => {
  mockPendentes.length = 0;
  mockSegurarBusca = false;
  sessionStorage.clear();
});

// Revisão do lote 2: o dígito acima do limite era descartado e sobrava outro valor válido
describe('Valor acima do máximo na tela', () => {
  test('[AUT-303] reposição, diária, diária de atraso e filtro do Início: acima do máximo, o campo fica como digitado, com o valor entendido e o erro de máximo', async () => {
    render(<CamposDeValor />);
    const reposicao = screen.getByLabelText(/Valor de reposição do item/) as HTMLInputElement;
    const foraDaFaixa = /O valor de reposição deve ser de R\$ 1,00 a R\$ 1\.000\.000,00\./;

    for (const texto of ['10.000.000', '10.000.000,00']) {
      digitarNoCampo(reposicao, texto);
      expect(reposicao.value).toBe(texto);
      expect(reposicao).toHaveAccessibleDescription(/Valor entendido: R\$ 10\.000\.000,00/);
      expect(reposicao).toHaveAccessibleDescription(foraDaFaixa);
      expect(reposicao).toHaveAttribute('aria-invalid', 'true');
    }
    // Bem acima: a tecla que sobra não entra, e o que fica segue acima do máximo.
    digitarNoCampo(reposicao, '100.000.000');
    expect(reposicao.value).toBe('100.000.00');
    expect(reposicao).toHaveAccessibleDescription(/Valor entendido: R\$ 10\.000\.000,00/);
    expect(reposicao).toHaveAttribute('aria-invalid', 'true');
    // No máximo, vale.
    digitarNoCampo(reposicao, '1.000.000');
    expect(reposicao).toHaveAttribute('aria-invalid', 'false');

    const diaria = screen.getByLabelText(/Valor da diária/) as HTMLInputElement;
    digitarNoCampo(diaria, '1.000.000,00');
    expect(diaria.value).toBe('1.000.000,00');
    expect(diaria).toHaveAccessibleDescription(/Valor entendido: R\$ 1\.000\.000,00/);
    expect(diaria).toHaveAccessibleDescription(/O valor por diária deve ser no máximo R\$ 999\.999,99\./);

    const atraso = screen.getByLabelText(/Diária de atraso/) as HTMLInputElement;
    digitarNoCampo(atraso, '1.000.000');
    expect(atraso.value).toBe('1.000.000');
    expect(atraso).toHaveAccessibleDescription(/A diária de atraso deve ser no máximo R\$ 999\.999,99\./);

    // Filtro do Início: vai até R$ 1.000.000; dez milhões dá o erro, em vez de virar um milhão.
    render(<Home {...navegacaoHome} />);
    fireEvent.click(screen.getByRole('button', { name: /Filtros/ }));
    const minimo = screen.getByLabelText('Preço mínimo') as HTMLInputElement;
    digitarNoCampo(minimo, '10.000.000');
    expect(minimo.value).toBe('10.000.000');
    expect(screen.getByText('Valor entendido: a partir de R$ 10.000.000,00')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Use valores de R$ 0 a R$ 1.000.000.');

    digitarNoCampo(minimo, '1.000.000');
    expect(minimo.value).toBe('1.000.000');
    expect(screen.getByText('Valor entendido: a partir de R$ 1.000.000,00')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('De R$ 0 a R$ 1.000.000.')).toBeInTheDocument();
    expect(await screen.findByText('Itens Disponíveis')).toBeInTheDocument();
  });
});

// Revisão do lote 2: no Início, o erro de uma busca antiga ficava por cima do resultado novo
describe('Busca do Início fora de ordem', () => {
  test('[AUT-306] só a busca mais recente grava resultado, erro e carregamento: a resposta antiga, de erro ou de resultado, é descartada', async () => {
    mockSegurarBusca = true;
    render(<Home {...navegacaoHome} />);
    await waitFor(() => expect(mockPendentes).toHaveLength(1));
    await responder(0, { data: [], error: null });
    expect(await screen.findByText('Nenhum item encontrado')).toBeInTheDocument();

    const busca = screen.getByPlaceholderText('Buscar por nome ou descrição...');
    fireEvent.change(busca, { target: { value: 'fu' } });
    fireEvent.change(busca, { target: { value: 'furadeira' } });
    await waitFor(() => expect(mockPendentes).toHaveLength(3));
    expect(mockPendentes[1].termo).toContain('%fu%');
    expect(mockPendentes[2].termo).toContain('%furadeira%');

    // "furadeira" responde antes; a falha de "fu" chega depois e não cobre o resultado.
    await responder(2, { data: [anuncio(1, 'Furadeira Bosch')], error: null });
    expect(await screen.findByText('Furadeira Bosch')).toBeInTheDocument();
    await responder(1, FALHA_DE_REDE);
    expect(screen.getByText('Furadeira Bosch')).toBeInTheDocument();
    expect(screen.queryByText(ERRO_BUSCA)).toBeNull();
    expect(screen.getByText('Itens Disponíveis')).toBeInTheDocument();

    // O resultado antigo chega com a busca nova ainda carregando: não aparece, e o carregamento segue.
    fireEvent.change(busca, { target: { value: 'fura' } });
    fireEvent.change(busca, { target: { value: 'furad' } });
    await waitFor(() => expect(mockPendentes).toHaveLength(5));
    await responder(3, { data: [anuncio(2, 'Furadeira velha')], error: null });
    expect(screen.getByText('Buscando...')).toBeInTheDocument();
    expect(screen.queryByText('Furadeira velha')).toBeNull();
    await responder(4, FALHA_DE_REDE);
    expect(await screen.findByText(ERRO_BUSCA)).toBeInTheDocument();
    expect(screen.queryByText('Furadeira velha')).toBeNull();

    // "Tentar novamente" com a rede de volta: o resultado entra e o erro sai.
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    await waitFor(() => expect(mockPendentes).toHaveLength(6));
    await responder(5, { data: [anuncio(1, 'Furadeira Bosch')], error: null });
    expect(await screen.findByText('Furadeira Bosch')).toBeInTheDocument();
    expect(screen.queryByText(ERRO_BUSCA)).toBeNull();
  });
});
