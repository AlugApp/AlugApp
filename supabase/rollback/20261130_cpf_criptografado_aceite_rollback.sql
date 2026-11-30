-- Desfaz 20261130_cpf_criptografado_aceite.sql: volta o CPF para texto aberto.
-- Mantém a coluna aceite_privacidade_em e a chave no Vault.
begin;

drop trigger if exists trg_users_cpf_aceite on public.users;

update public.users set cpf = privado.decifrar_cpf(cpf) where cpf like 'enc:v1:%';

drop index if exists public.users_cpf_hash_key;
alter table public.users add constraint users_cpf_key unique (cpf);

create or replace function public.cadastro_existe(
  p_email text default null,
  p_phone text default null,
  p_cpf   text default null
)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.users u
    where (p_email is not null and lower(u.email) = lower(trim(p_email)))
       or (p_phone is not null and u.phone = p_phone)
       or (p_cpf   is not null and u.cpf   = p_cpf)
  );
$$;

alter table public.users drop column if exists cpf_hash;
drop function if exists public.meu_cpf();

notify pgrst, 'reload schema';

commit;
