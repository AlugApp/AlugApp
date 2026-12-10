-- =============================================================================
-- Termos de Uso 2026-12-v4 (Entrega 4)
--
--   * termos_versao_vigente() passa a devolver '2026-12-v4'. A v4 traz as
--     seções "Reputação" (o selo de fatos de reputacao_factual, 20261230) e
--     "Avaliações e denúncias" (denunciar_avaliacao e a decisão do Admin,
--     20261231).
--   * Todos aceitam de novo ao entrar: publicar junto o site com
--     VERSAO_TERMOS = '2026-12-v4' (src/lib/termos.ts). Até o site novo entrar
--     no ar, o site antigo pede a v3 e o banco recusa o aceite ("Versão dos
--     Termos desatualizada. Recarregue a página."): aplicar logo antes do merge.
--
-- Mesma assinatura, mesmo formato e mesmos grants da versão de
-- 20261223_reclamacao_base.sql (que devolve '2026-12-v3').
--
-- Roda DEPOIS de 20261230_reputacao_factual.sql e da Entrega 3 (20261223, que
-- deixa os Termos na v3); para com erro se elas ainda não foram aplicadas.
-- Só troca se a vigente é a v3 ou a v4: rodar de novo depois de uma versão
-- posterior não volta para a v4.
-- Pode rodar mais de uma vez.
-- Desfazer: supabase/rollback/20270101_termos_v4_rollback.sql
-- =============================================================================
begin;

do $$
begin
  if to_regprocedure('public.termos_versao_vigente()') is null then
    raise exception 'Aplique antes 20261215_termos_uso.sql';
  end if;
  if to_regprocedure('public.reputacao_factual(bigint)') is null then
    raise exception 'Aplique antes 20261230_reputacao_factual.sql';
  end if;
  if public.termos_versao_vigente() in ('2026-12-v1', '2026-12-v2') then
    raise exception 'Os Termos vigentes são % e precisam ser 2026-12-v3. Aplique antes a Entrega 3 (20261223_reclamacao_base.sql).',
      public.termos_versao_vigente();
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Termos de Uso 2026-12-v4 (seções "Reputação" e "Avaliações e denúncias")
-- -----------------------------------------------------------------------------
do $do$
begin
  if public.termos_versao_vigente() in ('2026-12-v3', '2026-12-v4') then
    execute $f$
      create or replace function public.termos_versao_vigente()
      returns text
      language sql immutable
      set search_path = ''
      as $body$
        select '2026-12-v4'::text;
      $body$
    $f$;
  end if;
end
$do$;
revoke all on function public.termos_versao_vigente() from public, anon, authenticated;
grant execute on function public.termos_versao_vigente() to anon, authenticated;

notify pgrst, 'reload schema';

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; não grava nada):
--   select public.termos_versao_vigente() as termos;
--   -- esperado: 2026-12-v4
--   select has_function_privilege('anon', 'public.termos_versao_vigente()', 'execute') as anon,
--          has_function_privilege('authenticated', 'public.termos_versao_vigente()', 'execute') as logado;
--   -- esperado: anon true, logado true
--   select count(*) filter (where aceite_termos_versao = '2026-12-v4') as aceitaram_v4,
--          count(*) filter (where aceite_termos_versao is distinct from '2026-12-v4') as falta_aceitar
--   from public.users
--   where anonimizado_em is null;
--   -- esperado logo depois de aplicar: aceitaram_v4 = 0 (cada um aceita ao entrar)
-- -----------------------------------------------------------------------------
