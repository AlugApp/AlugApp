import React from 'react';
import { render, screen } from '@testing-library/react';

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: () => ({ update: () => ({ eq: () => Promise.resolve({ error: null }) }) }),
    storage: { from: () => ({}) },
    auth: {},
  },
}));

// O mesmo objeto a cada renderização, como no AuthContext real (senão o
// efeito que carrega o perfil roda sem parar).
jest.mock('../../contexts/AuthContext', () => {
  const sessao = {
    user: { id: 'u1', user_metadata: {} },
    profile: {
      fullName: 'Pessoa de Teste', cpf: '123.456.789-09', email: 'teste@exemplo.test',
      phone: '(61) 90000-0000', gender: 'other', cep: '70000-000', rua: 'Rua Teste',
      numero: '1', complemento: '', bairro: 'Centro', cidade: 'Brasília', estado: 'DF',
    },
    refreshProfile: () => Promise.resolve(),
  };
  return { useAuth: () => sessao };
});

import EditarPerfil from '../EditarPerfil';

// RF001 — editar o perfil: o botão de salvar fica onde o usuário termina de preencher.
describe('Editar perfil', () => {
  test('[AUT-144] Salvar e Cancelar ficam no fim do formulário, depois do último campo (Estado), e não há outro Salvar no topo', () => {
    const { container } = render(<EditarPerfil onGoBack={jest.fn()} onGoHome={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);

    const salvar = screen.getByRole('button', { name: 'Salvar Alterações' });
    const cancelar = screen.getByRole('button', { name: 'Cancelar' });
    const ultimoCampo = container.querySelector('select[name="estado"]') as HTMLElement;

    expect(ultimoCampo).not.toBeNull();
    expect(ultimoCampo.compareDocumentPosition(salvar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(ultimoCampo.compareDocumentPosition(cancelar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(salvar).toHaveAttribute('type', 'submit');
    expect(screen.getAllByRole('button', { name: /salvar/i })).toHaveLength(1);
  });

  // Varredura do front-end: a coluna users.bio não existe em produção, então a
  // Biografia nunca foi gravada (o campo sumia depois de "Perfil atualizado").
  test('[AUT-262] não há campo de Biografia, que não tinha onde ser gravado', () => {
    const { container } = render(<EditarPerfil onGoBack={jest.fn()} onGoHome={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);

    expect(screen.queryByText('Biografia')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Conte um pouco sobre você...')).not.toBeInTheDocument();
    expect(container.querySelector('[name="bio"]')).toBeNull();
  });
});
