-- =============================================================================
-- Cadastro sem oráculo de CPF
--
-- O anexo do contrato (20261217_contrato_aluguel) mostra à outra parte o CPF
-- mascarado (***.456.789-**). Se alguém conseguir perguntar sem limite "este
-- CPF existe?", testa as cerca de mil combinações dos 3 primeiros dígitos (os
-- 2 verificadores saem da conta) e descobre o CPF inteiro. Dois caminhos davam
-- essa resposta sem limite:
--   * cadastro_existe(p_cpf => ...): conta logada e ainda sem perfil
--     perguntava direto. Agora a parte do CPF não consulta nada e responde
--     sempre "não existe". A assinatura é a mesma, para o app Android antigo
--     continuar funcionando: ele segue para a gravação do perfil, e o índice
--     único users_cpf_hash_key recusa o CPF repetido com erro 23505, que o app
--     (antigo e novo) mostra como "CPF já cadastrado".
--   * UPDATE do próprio users.cpf: trocar o CPF pela API e ver se dá 23505.
--     Agora o app só grava o CPF ao criar o perfil (users.cpf é NOT NULL);
--     depois disso o CPF não muda pelo app (gatilho trg_users_cpf_fixo, que
--     roda depois de trg_users_cpf_aceite, quando cpf_hash já foi calculado,
--     e antes do índice único). Servidor, SQL Editor e funções security
--     definer (como a anonimização da conta) passam direto.
-- O que continua: na criação do perfil o índice único recusa um CPF repetido,
-- mas uma tentativa com CPF livre grava o perfil e a conta não tenta de novo:
-- um palpite errado por conta nova.
-- E-mail e telefone continuam em cadastro_existe como antes.
--
-- Aplicar antes de 20261217_contrato_aluguel.sql (ou junto). Nenhum dado
-- existente é alterado. Pode rodar mais de uma vez.
-- Desfazer: supabase/rollback/20261217_cadastro_sem_oraculo_cpf_rollback.sql
-- =============================================================================
begin;

create or replace function public.cadastro_existe(
  p_email text default null,
  p_phone text default null,
  p_cpf   text default null
)
returns boolean
language plpgsql stable security definer
set search_path = public
as $$
begin
  -- p_cpf fica na assinatura só por compatibilidade com o app antigo e não é
  -- consultado: CPF repetido é recusado pelo índice único ao gravar o perfil.
  return exists (
    select 1 from public.users u
    where (p_email is not null and lower(u.email) = lower(trim(p_email)))
       or (p_phone is not null and u.phone = p_phone)
  );
end;
$$;
revoke all on function public.cadastro_existe(text, text, text) from public, anon, authenticated;
grant execute on function public.cadastro_existe(text, text, text) to anon, authenticated;

-- security invoker: current_user é quem gravou (anon/authenticated = app).
create or replace function privado.fn_users_cpf_fixo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if old.cpf_hash is not null and new.cpf_hash is distinct from old.cpf_hash then
    raise exception 'O CPF não pode ser alterado pelo app. Fale com o suporte do AlugApp.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function privado.fn_users_cpf_fixo() from public, anon, authenticated;

drop trigger if exists trg_users_cpf_fixo on public.users;
create trigger trg_users_cpf_fixo
  before update on public.users
  for each row execute function privado.fn_users_cpf_fixo();

notify pgrst, 'reload schema';

commit;
