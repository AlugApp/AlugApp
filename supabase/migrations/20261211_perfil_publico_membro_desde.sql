-- =============================================================================
-- Issue #200 — Perfil público pelo Chat
-- =============================================================================
-- Tocar na foto ou no nome de alguém no Chat (ou do anunciante na tela do item)
-- abre o perfil público: foto, nome, há quanto tempo está no AlugApp, nota
-- média, avaliações recentes e anúncios ativos.
--
-- A view perfil_publico ganha só a coluna membro_desde: o MÊS de entrada
-- (primeiro dia do mês), nunca a data e a hora exatas. Continua sem e-mail,
-- telefone, CPF ou endereço. As colunas antigas ficam iguais e na mesma ordem.
-- Avaliações (tabela avaliacao) e anúncios (tabela item) já são públicos.
--
-- Pode rodar mais de uma vez. Desfazer: supabase/rollback/20261211_perfil_publico_membro_desde_rollback.sql
-- =============================================================================

begin;

create or replace view public.perfil_publico
with (security_invoker = false)
as
  select
    u.id,
    u.auth_id,
    u."fullName",
    u.avatar_url,
    date_trunc('month', coalesce(u.created_at, a.created_at))::date as membro_desde
  from public.users u
  left join auth.users a on a.id = u.auth_id;

revoke all on public.perfil_publico from anon, authenticated;
grant select on public.perfil_publico to anon, authenticated;

comment on view public.perfil_publico is
  'Perfil público: id, auth_id, nome, foto e mês de entrada no AlugApp (#200). Sem dados pessoais.';

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; não grava nada, só conta):
--   select count(*) as perfis, count(membro_desde) as com_mes_de_entrada,
--          count(*) filter (where membro_desde <> date_trunc('month', membro_desde)::date) as com_dia  -- esperado 0
--   from public.perfil_publico;
-- -----------------------------------------------------------------------------
