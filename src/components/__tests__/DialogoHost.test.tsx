import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import DialogoHost from '../DialogoHost';
import { avisar, confirmar } from '../../lib/dialogo';

describe('Janelas do próprio app no lugar das do navegador', () => {
  let confirmNativo: jest.SpyInstance;
  let alertNativo: jest.SpyInstance;

  beforeEach(() => {
    confirmNativo = jest.spyOn(window, 'confirm').mockImplementation(() => true);
    alertNativo = jest.spyOn(window, 'alert').mockImplementation(() => undefined);
  });

  afterEach(() => {
    confirmNativo.mockRestore();
    alertNativo.mockRestore();
  });

  test('[AUT-083] confirmar mostra título, texto e botões do app e devolve a escolha do usuário', async () => {
    render(<DialogoHost />);

    let resposta!: Promise<boolean>;
    act(() => {
      resposta = confirmar({
        titulo: 'Excluir este anúncio?',
        mensagem: 'O histórico continua guardado.',
        textoConfirmar: 'Excluir',
        tom: 'perigo',
      });
    });
    const janela = screen.getByRole('alertdialog', { name: 'Excluir este anúncio?' });
    expect(janela).toHaveTextContent('O histórico continua guardado.');
    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }));
    await expect(resposta).resolves.toBe(true);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    act(() => {
      resposta = confirmar({ titulo: 'Banir usuário?', mensagem: 'Perde o acesso.' });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await expect(resposta).resolves.toBe(false);

    expect(confirmNativo).not.toHaveBeenCalled();
  });

  test('[AUT-084] avisos aparecem um de cada vez e fecham pelo botão, pela tecla Esc ou com clique fora', async () => {
    render(<DialogoHost />);

    let primeiro!: Promise<void>;
    let segundo!: Promise<void>;
    act(() => {
      primeiro = avisar({ titulo: 'Anúncio excluído', mensagem: 'Continua no Histórico.', tom: 'sucesso' });
      segundo = avisar('Sua conta foi suspensa.');
    });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'Anúncio excluído' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Entendi' }));
    await primeiro;
    expect(screen.getByRole('dialog')).toHaveTextContent('Sua conta foi suspensa.');

    fireEvent.keyDown(document, { key: 'Escape' });
    await segundo;
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    let terceiro!: Promise<boolean>;
    act(() => {
      terceiro = confirmar({ mensagem: 'Desativar a verificação em duas etapas?' });
    });
    fireEvent.mouseDown(screen.getByTestId('dialogo-fundo'));
    await expect(terceiro).resolves.toBe(false);

    expect(alertNativo).not.toHaveBeenCalled();
  });
});
