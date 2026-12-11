import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import LocalAluguel from '../LocalAluguel';
import { supabase } from '../../lib/supabaseClient';

jest.mock('../../lib/supabaseClient', () => ({ supabase: { rpc: jest.fn() } }));
const rpc = supabase.rpc as jest.Mock;
const local = { modalidade: 'retirada', endereco: 'Rua A, 10', latitude: null, longitude: null, pode_alterar: false };
const responde = (linha: object | null) =>
  rpc.mockImplementation((nome: string) =>
    Promise.resolve({ data: nome === 'local_do_aluguel' ? (linha ? [linha] : []) : null, error: null })
  );

beforeEach(() => rpc.mockReset());

test('mostra o endereço e os três apps, sem alterar para quem não é dono do ponto', async () => {
  responde(local);
  render(<LocalAluguel idSolicitacao={7} status="aprovado" />);
  expect(await screen.findByText('Rua A, 10')).toBeInTheDocument();
  for (const app of ['Waze', 'Google Maps', 'Apple Maps']) {
    expect(screen.getByRole('link', { name: app })).toHaveAttribute('target', '_blank');
  }
  expect(screen.queryByRole('button', { name: 'Alterar local' })).not.toBeInTheDocument();
});

test('dono do ponto digita outro endereço', async () => {
  responde({ ...local, pode_alterar: true });
  render(<LocalAluguel idSolicitacao={7} status="aprovado" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Alterar local' }));
  fireEvent.change(screen.getByLabelText('Outro endereço'), { target: { value: '  CEUB Asa Norte ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar endereço' }));
  await waitFor(() =>
    expect(rpc).toHaveBeenCalledWith('alterar_local_aluguel', {
      p_idsolicitacao: 7, p_endereco: 'CEUB Asa Norte', p_latitude: null, p_longitude: null,
    })
  );
});

test('sem endereço no cadastro, avisa e não oferece navegação', async () => {
  responde({ ...local, endereco: null });
  render(<LocalAluguel idSolicitacao={7} status="aprovado" />);
  expect(await screen.findByText(/sem endereço cadastrado/i)).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Waze' })).not.toBeInTheDocument();
});

test('[AUT-274] em reclamação o local continua aparecendo (o item ainda pode voltar ao locador)', async () => {
  responde(local);
  render(<LocalAluguel idSolicitacao={7} status="em_reclamacao" />);
  expect(await screen.findByText('Rua A, 10')).toBeInTheDocument();
  expect(rpc).toHaveBeenCalledWith('local_do_aluguel', { p_idsolicitacao: 7 });
});

test('antes do pagamento não consulta nem mostra nada', () => {
  responde(local);
  const { container } = render(<LocalAluguel idSolicitacao={7} status="pendente" />);
  expect(container).toBeEmptyDOMElement();
  expect(rpc).not.toHaveBeenCalled();
});
