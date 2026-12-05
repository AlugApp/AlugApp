-- Desfaz 20261211_perfil_publico_membro_desde.sql (#200).
-- Volta a view perfil_publico às 4 colunas de antes. O app novo continua
-- funcionando: o perfil público só deixa de mostrar "No AlugApp desde".
begin;

drop view if exists public.perfil_publico;

create view public.perfil_publico
with (security_invoker = false)
as
  select id, auth_id, "fullName", avatar_url
  from public.users;

revoke all on public.perfil_publico from anon, authenticated;
grant select on public.perfil_publico to anon, authenticated;

commit;
