-- =============================================================================
-- Desfaz 20261217_cadastro_sem_oraculo_cpf.sql: volta cadastro_existe à versão
-- de 20261213_varredura_seguranca.sql (conta logada e sem perfil pode
-- perguntar se um CPF existe) e tira o gatilho que fixa o CPF.
-- Atenção: com o anexo de CPF mascarado de 20261217_contrato_aluguel.sql
-- aplicado, isso reabre o oráculo do CPF inteiro. Desfazer também o contrato,
-- ou aplicar de novo esta migration logo depois.
-- Pode rodar mais de uma vez.
-- =============================================================================
begin;

drop trigger if exists trg_users_cpf_fixo on public.users;
drop function if exists privado.fn_users_cpf_fixo();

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
  -- O CPF só é conferido na tela "Completar perfil" (login Google): conta
  -- logada e ainda sem perfil. O cadastro por e-mail confere o CPF dentro de
  -- criar_perfil_cadastro.
  if p_cpf is not null and (
       auth.uid() is null
       or exists (select 1 from public.users where auth_id = auth.uid())
     ) then
    raise exception 'Consulta não permitida.' using errcode = '42501';
  end if;

  return exists (
    select 1 from public.users u
    where (p_email is not null and lower(u.email) = lower(trim(p_email)))
       or (p_phone is not null and u.phone = p_phone)
       or (p_cpf   is not null and u.cpf_hash = privado.hash_cpf(p_cpf))
  );
end;
$$;
revoke all on function public.cadastro_existe(text, text, text) from public, anon, authenticated;
grant execute on function public.cadastro_existe(text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
