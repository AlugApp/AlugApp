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
      numero: '1', complemento: '', bairro: 'Centro', cidade: 'Brasília', estado: 'DF', bio: '',
    },
    refreshProfile: () => Promise.resolve(),
  };
  return { useAuth: () => sessao };
});

import EditarPerfil from '../EditarPerfil';

// RF001 — editar o perfil: o botão de salvar fica onde o usuário termina de preencher.
describe('Editar perfil', () => {
  test('[AUT-144] Salvar e Cancelar ficam no fim do formulário, depois da Biografia, e não há outro Salvar no topo', () => {
    render(<EditarPerfil onGoBack={jest.fn()} onGoHome={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);

    const salvar = screen.getByRole('button', { name: 'Salvar Alterações' });
    const cancelar = screen.getByRole('button', { name: 'Cancelar' });
    const biografia = screen.getByPlaceholderText('Conte um pouco sobre você...');

    expect(biografia.compareDocumentPosition(salvar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(biografia.compareDocumentPosition(cancelar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(salvar).toHaveAttribute('type', 'submit');
    expect(screen.getAllByRole('button', { name: /salvar/i })).toHaveLength(1);
  });
});
