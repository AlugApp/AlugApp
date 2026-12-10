-- =============================================================================
-- Desfaz 20270101_termos_v4.sql: termos_versao_vigente() volta a '2026-12-v3'
-- (a versão de 20261223_reclamacao_base.sql), com os mesmos grants.
--
-- Publicar junto o site com VERSAO_TERMOS = '2026-12-v3'. Quem aceitou a v4
-- aceita a v3 de novo ao entrar; os aceites gravados não são apagados.
-- Rodar antes de 20261230_reputacao_factual_rollback.sql, se for desfazer
-- também a reputação.
-- Pode rodar mais de uma vez.
-- =============================================================================
begin;

create or replace function public.termos_versao_vigente()
returns text
language sql immutable
set search_path = ''
as $$
  select '2026-12-v3'::text;
$$;
revoke all on function public.termos_versao_vigente() from public, anon, authenticated;
grant execute on function public.termos_versao_vigente() to anon, authenticated;

notify pgrst, 'reload schema';

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; não grava nada):
--   select public.termos_versao_vigente() as termos;
--   -- esperado: 2026-12-v3
-- -----------------------------------------------------------------------------
