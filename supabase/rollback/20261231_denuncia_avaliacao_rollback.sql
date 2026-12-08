-- =============================================================================
-- Desfaz 20261231_denuncia_avaliacao.sql.
--   * remove o gatilho trg_avaliacao_fecha_denuncias (em avaliacao) e a
--     função privado.fn_avaliacao_fecha_denuncias;
--   * remove as funções denunciar_avaliacao e admin_decidir_denuncia_avaliacao;
--   * remove a tabela avaliacao_denuncia.
--
-- As denúncias guardam a cópia das avaliações denunciadas e as decisões do
-- Admin. Se já houver denúncia gravada, este rollback para com erro: guarde
-- uma cópia de public.avaliacao_denuncia e apague as linhas à mão antes, no
-- SQL Editor, sabendo que elas se perdem. Os registros 'delete_review' e
-- 'keep_review' de admin_audit_logs ficam (o log não se apaga).
-- O app novo chama denunciar_avaliacao e lê avaliacao_denuncia: publicar a
-- versão anterior do app antes de rodar este rollback (o app novo mostra
-- erro ao denunciar e o Admin fica sem a lista de denúncias).
-- Pode rodar mais de uma vez.
-- =============================================================================
begin;

do $$
declare
  v_total bigint;
begin
  if to_regclass('public.avaliacao_denuncia') is not null then
    execute 'select count(*) from public.avaliacao_denuncia' into v_total;
    if v_total > 0 then
      raise exception 'Existem % denúncias de avaliação gravadas. Guarde uma cópia de public.avaliacao_denuncia e apague as linhas antes de rodar este rollback.', v_total;
    end if;
  end if;
end $$;

drop trigger if exists trg_avaliacao_fecha_denuncias on public.avaliacao;
drop function if exists privado.fn_avaliacao_fecha_denuncias();

drop function if exists public.admin_decidir_denuncia_avaliacao(bigint, text, text);
drop function if exists public.denunciar_avaliacao(integer, text, text);

drop table if exists public.avaliacao_denuncia;

notify pgrst, 'reload schema';

commit;
