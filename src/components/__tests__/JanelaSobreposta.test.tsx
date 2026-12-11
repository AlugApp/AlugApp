import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import JanelaSobreposta from '../JanelaSobreposta';
import DialogoHost from '../DialogoHost';
import { confirmar } from '../../lib/dialogo';

// Varredura do front-end (lote 2): as janelas montadas à mão nas páginas
// passam a seguir o padrão dos modais novos.
describe('Janela sobre a tela', () => {
  test('[AUT-263] fica acima da barra inferior, limita a altura e fecha com o X e com Esc', () => {
    const aoFechar = jest.fn();
    render(
      <JanelaSobreposta titulo="Alterar senha" aoFechar={aoFechar} rodape={<button type="button">Salvar</button>}>
        <input aria-label="Senha atual" />
      </JanelaSobreposta>,
    );

    const janela = screen.getByRole('dialog', { name: 'Alterar senha' });
    expect(janela).toHaveAttribute('aria-modal', 'true');
    expect(janela.className).toContain('max-h-[88vh]');
    expect(janela.parentElement?.className).toContain('z-[90]');
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeInTheDocument();
    // O foco entra na janela.
    expect(janela.contains(document.activeElement)).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(aoFechar).toHaveBeenCalledTimes(2);
  });

  test('[AUT-263] com uma ação em andamento, nem o X nem o Esc fecham', () => {
    const aoFechar = jest.fn();
    render(
      <JanelaSobreposta titulo="Ativar duas etapas" aoFechar={aoFechar} podeFechar={false} rotuloFechar="Fechar ativação">
        <p>Conteúdo</p>
      </JanelaSobreposta>,
    );

    const fechar = screen.getByRole('button', { name: 'Fechar ativação' });
    expect(fechar).toBeDisabled();
    fireEvent.click(fechar);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(aoFechar).not.toHaveBeenCalled();
  });

  test('[AUT-313] com uma confirmação aberta por cima, Tab roda dentro da confirmação e Esc fecha só ela', async () => {
    const aoFechar = jest.fn();
    render(
      <>
        <JanelaSobreposta titulo="Registrar Devolução" aoFechar={aoFechar} rodape={<button type="button">Enviar</button>}>
          <input aria-label="Foto" />
        </JanelaSobreposta>
        <DialogoHost />
      </>,
    );
    expect(screen.getByRole('dialog', { name: 'Registrar Devolução' })).toBeInTheDocument();

    let resposta!: Promise<boolean>;
    act(() => {
      resposta = confirmar({ titulo: 'Informar sem foto?', mensagem: 'A devolução segue sem foto.', textoConfirmar: 'Informar', textoCancelar: 'Voltar' });
    });
    expect(screen.getByRole('alertdialog', { name: 'Informar sem foto?' })).toBeInTheDocument();
    const informar = screen.getByRole('button', { name: 'Informar' });
    const voltar = screen.getByRole('button', { name: 'Voltar' });
    expect(informar).toHaveFocus();

    // Tab e Shift+Tab não levam o foco para a janela de trás.
    fireEvent.keyDown(informar, { key: 'Tab' });
    expect(voltar).toHaveFocus();
    fireEvent.keyDown(voltar, { key: 'Tab', shiftKey: true });
    expect(informar).toHaveFocus();

    // Esc fecha só a confirmação.
    fireEvent.keyDown(informar, { key: 'Escape' });
    await expect(resposta).resolves.toBe(false);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(aoFechar).not.toHaveBeenCalled();

    // Sem a confirmação, a janela volta a tratar as teclas.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(aoFechar).toHaveBeenCalledTimes(1);
  });
});
