-- =============================================================================
-- Rollback da migration 20261206_split_pagamentos_mp_v1.sql
-- =============================================================================
-- Remove RPCs e tabelas de configuração adicionadas na V1 e restaura a máquina
-- de estados e RPC mp_processar_pagamento_server para o formato pré-split.
-- Não apaga colunas de histórico financeiro já gravadas para preservar auditoria.
-- =============================================================================

begin;

drop function if exists public.admin_atualizar_tarifa_pagamento(integer, integer, integer, boolean, integer);
drop function if exists public.locador_solicitacao_tem_conta_mp(integer);
drop function if exists public.locador_tem_conta_recebedor_ativa(bigint, text);
drop function if exists public.minha_conta_recebedor(text);
drop function if exists public.mp_obter_usuario_por_mp_account_server(text, text);
drop function if exists public.mp_marcar_status_recebedor_server(bigint, text, text);
drop function if exists public.mp_obter_credencial_recebedor_server(bigint, text);
drop function if exists public.mp_salvar_conta_recebedor_server(bigint, text, text, text, text, timestamptz, jsonb, text);

drop table if exists public.config_tarifas_pagamento;

notify pgrst, 'reload schema';

commit;
