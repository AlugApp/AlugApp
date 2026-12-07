// ─── Máscaras e validações de formulário ─────────────────────────────────────
// Centraliza as regras usadas em Cadastro, CompletarPerfil e EditarPerfil.

export const maskDate = (v: string): string => {
  const d = v.replace(/\D/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
};

export const maskCPF = (v: string): string => {
  const d = v.replace(/\D/g, '').slice(0, 11);
  return d
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
};

export const maskPhone = (v: string): string => {
  const d = v.replace(/\D/g, '').slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};

export const maskCEP = (v: string): string => {
  const d = v.replace(/\D/g, '').slice(0, 8);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
};

/** Valida CPF pelo algoritmo dos dígitos verificadores (aceita com ou sem máscara). */
export const validateCPF = (cpf: string): boolean => {
  const digits = cpf.replace(/\D/g, '');
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;

  const calcVerifier = (slice: number) => {
    const numbers = digits.slice(0, slice).split('').map(Number);
    const factor = slice + 1;
    const total = numbers.reduce((acc, num, index) => acc + num * (factor - index), 0);
    const remainder = total % 11;
    return remainder < 2 ? 0 : 11 - remainder;
  };

  return calcVerifier(9) === Number(digits[9]) && calcVerifier(10) === Number(digits[10]);
};

// ─── Fotos enviadas pelo app (#205) ─────────────────────────────────────────
// Mesma lista dos buckets items e avatars no Supabase. SVG fica de fora porque
// pode levar script.
export const TIPOS_IMAGEM_ACEITOS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

export const TAMANHO_MAXIMO_IMAGEM = 20 * 1024 * 1024; // 20 MB

/** Devolve a mensagem de erro, ou null se a foto pode ser enviada. */
export const validarImagem = (file: Pick<File, 'type' | 'size'>): string | null => {
  if (!TIPOS_IMAGEM_ACEITOS[file.type]) {
    return 'Escolha uma foto em JPG, PNG, WebP, GIF, AVIF ou HEIC.';
  }
  if (file.size > TAMANHO_MAXIMO_IMAGEM) {
    return 'A foto passa de 20 MB. Escolha uma imagem menor.';
  }
  return null;
};

/** Extensão tirada do tipo real do arquivo, nunca do nome que o usuário deu. */
export const extensaoDaImagem = (file: Pick<File, 'type'>): string =>
  TIPOS_IMAGEM_ACEITOS[file.type] ?? 'jpg';

// ─── Senha (#205) ───────────────────────────────────────────────────────────
// Uma regra só para Cadastro, Alterar senha (Perfil) e Redefinir senha.
export const validarSenha = (senha: string): string | null => {
  if (senha.length < 6) return 'A senha deve ter pelo menos 6 caracteres.';
  if (!/[A-Z]/.test(senha) || !/[0-9]/.test(senha)) {
    return 'A senha deve ter pelo menos 1 letra maiúscula e 1 número.';
  }
  return null;
};

// ─── Busca (#205) ───────────────────────────────────────────────────────────
// Vírgula, parênteses, aspas e barra mudam a sintaxe do filtro .or() do
// PostgREST; viram espaço para o texto digitado não virar outra condição.
export const limparTermoBusca = (texto: string): string =>
  texto.replace(/[,()"\\]/g, ' ').replace(/\s+/g, ' ').trim();
