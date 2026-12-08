-- =============================================================================
-- Desfaz 20261221_evidencias.sql.
--   * remove o gatilho trg_zz_solicitacao_encerrado_em e a coluna
--     solicitacao_aluguel.encerrado_em (as datas gravadas se perdem);
--   * remove as funções das provas (evidencia_iniciar_server,
--     evidencia_registrar_server, evidencia_tsa_server,
--     evidencia_caminho_para_leitura, evidencias_para_apagar,
--     evidencias_completas) e a tabela evidencia (com o gatilho
--     trg_evidencia_protege);
--   * tenta apagar o bucket evidencias (se o Storage não deixar apagar pelo
--     SQL, só avisa: apague pelo painel, em Storage);
--   * o v1 volta a ser o modelo de contrato vigente (só se o vigente for o
--     v2); o v2 é apagado se nenhum contrato usa ele, senão fica guardado,
--     fora de uso;
--   * termos_versao_vigente() volta a '2026-12-v1' (publicar junto o app com
--     VERSAO_TERMOS = '2026-12-v1').
--
-- Rodar depois de 20261222_evidencias_maquina_estados_rollback.sql (para com
-- erro se a máquina de estados ainda pede as provas).
-- As provas são registros dos aluguéis. Se houver prova gravada ou arquivo no
-- bucket, este rollback para com erro: guarde uma cópia de public.evidencia e
-- dos arquivos, apague os arquivos pelo painel e as linhas à mão no SQL
-- Editor (só o dono do banco conectado direto apaga prova registrada), sabendo que
-- elas se perdem. Pode rodar mais de uma vez.
-- =============================================================================
begin;

do $$
declare
  v_total bigint;
begin
  if to_regprocedure('public.fn_solicitacao_protege_colunas()') is not null
     and pg_get_functiondef('public.fn_solicitacao_protege_colunas()'::regprocedure) like '%evidencias_completas%' then
    raise exception 'Rode antes supabase/rollback/20261222_evidencias_maquina_estados_rollback.sql';
  end if;

  if to_regclass('public.evidencia') is not null then
    execute 'select count(*) from public.evidencia' into v_total;
    if v_total > 0 then
      raise exception 'Existem % provas gravadas. Guarde uma cópia de public.evidencia e dos arquivos e apague as linhas antes de rodar este rollback.', v_total;
    end if;
  end if;

  select count(*) into v_total from storage.objects where bucket_id = 'evidencias';
  if v_total > 0 then
    raise exception 'O bucket evidencias tem % arquivos. Guarde uma cópia e apague-os pelo painel (Storage) antes de rodar este rollback.', v_total;
  end if;
end $$;

drop trigger if exists trg_zz_solicitacao_encerrado_em on public.solicitacao_aluguel;
drop function if exists privado.fn_solicitacao_encerrado_em();

drop function if exists public.evidencias_completas(integer, text);
drop function if exists public.evidencias_para_apagar(integer);
drop function if exists public.evidencia_caminho_para_leitura(uuid, bigint);
drop function if exists public.evidencia_tsa_server(uuid, text, text);
drop function if exists public.evidencia_registrar_server(uuid, text, bigint, text);
drop function if exists public.evidencia_iniciar_server(bigint, integer, text, text, text);

-- drop table leva junto o gatilho e a política da própria tabela.
drop table if exists public.evidencia;
drop function if exists privado.fn_evidencia_protege();

alter table public.solicitacao_aluguel
  drop column if exists encerrado_em;

do $$
begin
  delete from storage.buckets where id = 'evidencias';
exception when others then
  raise notice 'O bucket evidencias não foi apagado pelo SQL (%). Apague pelo painel, em Storage.', sqlerrm;
end $$;

do $$
begin
  if exists (select 1 from public.modelo_contrato m where m.versao = 'v2' and m.vigente) then
    update public.modelo_contrato set vigente = false where versao = 'v2';
    update public.modelo_contrato set vigente = true where versao = 'v1';
  end if;

  if exists (select 1 from public.contrato_aluguel c where c.versao_modelo = 'v2') then
    raise notice 'O modelo v2 fica guardado (fora de uso): há contratos feitos com ele.';
  else
    delete from public.modelo_contrato where versao = 'v2' and not vigente;
  end if;
end $$;

create or replace function public.termos_versao_vigente()
returns text
language sql immutable
set search_path = ''
as $$
  select '2026-12-v1'::text;
$$;
revoke all on function public.termos_versao_vigente() from public, anon, authenticated;
grant execute on function public.termos_versao_vigente() to anon, authenticated;

notify pgrst, 'reload schema';

commit;
