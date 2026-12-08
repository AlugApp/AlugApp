-- =============================================================================
-- Desfaz 20261215_termos_uso.sql.
--   * criar_perfil_cadastro volta a ser a de 15 parâmetros de 20261130;
--   * remove o gatilho, aceitar_termos, termos_versao_vigente e as colunas
--     aceite_termos_em / aceite_termos_versao (os aceites gravados se perdem).
-- O app novo continua cadastrando: sem p_versao_termos ele repete a chamada
-- sem esse parâmetro. Pode rodar mais de uma vez.
-- =============================================================================
begin;

drop function if exists public.criar_perfil_cadastro(uuid, text, text, text, date, text, text, text, text, text, text, text, text, text, boolean, text);

create or replace function public.criar_perfil_cadastro(
  p_auth_id     uuid,
  p_full_name   text,
  p_email       text,
  p_cpf         text,
  p_birth_date  date,
  p_phone       text,
  p_gender      text,
  p_cep         text,
  p_rua         text,
  p_numero      text,
  p_complemento text,
  p_bairro      text,
  p_cidade      text,
  p_estado      text,
  p_aceite      boolean default false
)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from auth.users a
    where a.id = p_auth_id
      and lower(a.email) = lower(trim(p_email))
      and (a.id = auth.uid() or a.created_at > now() - interval '1 hour')
  ) then
    raise exception 'Conta de autenticação inválida para criar o perfil'
      using errcode = '42501';
  end if;

  if exists (select 1 from public.users where auth_id = p_auth_id) then
    raise exception 'Já existe um perfil para esta conta' using errcode = '42501';
  end if;

  insert into public.users (
    auth_id, "fullName", email, cpf, "birthDate", phone, gender,
    cep, rua, numero, complemento, bairro, cidade, estado, aceite_privacidade_em
  ) values (
    p_auth_id, p_full_name, lower(trim(p_email)), p_cpf, p_birth_date, p_phone, p_gender,
    p_cep, p_rua, p_numero, p_complemento, p_bairro, p_cidade, p_estado,
    case when p_aceite then now() end
  );
end;
$$;
revoke all on function public.criar_perfil_cadastro(uuid, text, text, text, date, text, text, text, text, text, text, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.criar_perfil_cadastro(uuid, text, text, text, date, text, text, text, text, text, text, text, text, text, boolean)
  to anon, authenticated;

drop trigger if exists trg_users_termos_protege on public.users;
drop function if exists privado.fn_users_termos_protege();
drop function if exists public.aceitar_termos(text);
drop function if exists public.termos_versao_vigente();

alter table public.users
  drop column if exists aceite_termos_em,
  drop column if exists aceite_termos_versao;

notify pgrst, 'reload schema';

commit;
