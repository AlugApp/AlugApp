import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import JanelaSobreposta from '../JanelaSobreposta';
import DialogoHost from '../DialogoHost';
import { avisar, confirmar } from '../../lib/dialogo';
import { tratarVoltar } from '../../lib/voltar';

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

// A11 da varredura do front-end (lote 3): botão voltar do Android e do navegador
describe('Janelas e o botão voltar', () => {
  test('[AUT-320] o voltar cancela a confirmação de cima, depois fecha a janela como o X; travada, a janela segura o voltar sem fechar', async () => {
    const aoFechar = jest.fn();
    const { rerender } = render(
      <>
        <JanelaSobreposta titulo="Registrar Devolução" aoFechar={aoFechar}>
          <input aria-label="Foto" />
        </JanelaSobreposta>
        <DialogoHost />
      </>,
    );

    let resposta!: Promise<boolean>;
    act(() => {
      resposta = confirmar({ titulo: 'Informar sem foto?', mensagem: 'A devolução segue sem foto.' });
    });
    // A confirmação abriu depois, mas fica por cima: o voltar é dela (como o Cancelar).
    act(() => {
      expect(tratarVoltar()).toBe(true);
    });
    await expect(resposta).resolves.toBe(false);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(aoFechar).not.toHaveBeenCalled();

    // O aviso também fecha com o voltar.
    let fechouAviso = false;
    act(() => {
      void avisar({ titulo: 'Foto enviada', mensagem: 'Tudo certo.' }).then(() => { fechouAviso = true; });
    });
    act(() => {
      tratarVoltar();
    });
    await act(async () => undefined);
    expect(fechouAviso).toBe(true);
    expect(aoFechar).not.toHaveBeenCalled();

    // Sem confirmação: o voltar fecha a janela.
    act(() => {
      tratarVoltar();
    });
    expect(aoFechar).toHaveBeenCalledTimes(1);

    // Ação em andamento: o voltar é segurado pela janela e nada fecha.
    aoFechar.mockClear();
    rerender(
      <>
        <JanelaSobreposta titulo="Registrar Devolução" aoFechar={aoFechar} podeFechar={false}>
          <input aria-label="Foto" />
        </JanelaSobreposta>
        <DialogoHost />
      </>,
    );
    act(() => {
      expect(tratarVoltar()).toBe(true);
    });
    expect(aoFechar).not.toHaveBeenCalled();
  });
});
