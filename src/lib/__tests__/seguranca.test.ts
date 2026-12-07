jest.mock('../supabaseClient', () => ({
  supabase: { from: jest.fn(), rpc: jest.fn(), functions: { invoke: jest.fn() } },
}));

import {
  extensaoDaImagem,
  limparTermoBusca,
  TAMANHO_MAXIMO_IMAGEM,
  validarImagem,
  validarSenha,
} from '../validacoes';
import { getAdminEmails, isAdmin } from '../admin';

// Varredura de segurança (#205): regras que o app confere antes de falar com o servidor.
describe('Varredura de segurança no app (#205)', () => {
  test('[AUT-137] fotos: aceita JPG/PNG até 20 MB, recusa SVG, PDF e arquivo grande, e a extensão vem do tipo real', () => {
    expect(validarImagem({ type: 'image/jpeg', size: 1024 })).toBeNull();
    expect(validarImagem({ type: 'image/png', size: TAMANHO_MAXIMO_IMAGEM })).toBeNull();
    expect(validarImagem({ type: 'image/svg+xml', size: 1024 })).toMatch(/JPG, PNG/);
    expect(validarImagem({ type: 'application/pdf', size: 1024 })).toMatch(/JPG, PNG/);
    expect(validarImagem({ type: '', size: 1024 })).toMatch(/JPG, PNG/);
    expect(validarImagem({ type: 'image/jpeg', size: TAMANHO_MAXIMO_IMAGEM + 1 })).toMatch(/20 MB/);

    expect(extensaoDaImagem({ type: 'image/jpeg' })).toBe('jpg');
    expect(extensaoDaImagem({ type: 'image/webp' })).toBe('webp');
    // Tipo fora da lista nunca vira extensão escolhida pelo usuário (ex.: .html).
    expect(extensaoDaImagem({ type: 'text/html' })).toBe('jpg');
  });

  test('[AUT-138] senha: a mesma regra vale para cadastro, alterar senha e redefinir senha', () => {
    expect(validarSenha('Ab1')).toMatch(/6 caracteres/);
    expect(validarSenha('senhafraca')).toMatch(/maiúscula e 1 número/);
    expect(validarSenha('SENHASEMNUM')).toMatch(/maiúscula e 1 número/);
    expect(validarSenha('Senha1')).toBeNull();
  });

  test('[AUT-139] busca: vírgula, parênteses, aspas e barra não viram outra condição no filtro', () => {
    expect(limparTermoBusca('  furadeira  ')).toBe('furadeira');
    expect(limparTermoBusca('x%,idlocador.eq.1')).toBe('x% idlocador.eq.1');
    expect(limparTermoBusca('a),or(nome.ilike.*')).toBe('a or nome.ilike.*');
    expect(limparTermoBusca('"barraca"\\')).toBe('barraca');
    expect(limparTermoBusca(',()')).toBe('');
  });

  test('[AUT-140] admin: o app não traz e-mail de admin embutido; sem papel no banco, e-mail nenhum vira admin', () => {
    const original = process.env.REACT_APP_ADMIN_EMAILS;
    delete process.env.REACT_APP_ADMIN_EMAILS;
    try {
      expect(getAdminEmails()).toEqual([]);
      expect(isAdmin({ email: 'qualquer.pessoa@gmail.com' } as any, { email: 'qualquer.pessoa@gmail.com' } as any)).toBe(false);
      // O papel vem do banco (is_admin() carregado no perfil) ou de app_metadata.
      expect(isAdmin(null, { email: 'x@y.com', is_admin: true } as any)).toBe(true);
    } finally {
      if (original === undefined) delete process.env.REACT_APP_ADMIN_EMAILS;
      else process.env.REACT_APP_ADMIN_EMAILS = original;
    }
  });
});
