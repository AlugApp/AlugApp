-- Desfaz 20261212_notificacao_preferencia.sql (#202).
-- O app continua funcionando sem a tabela: a tela Notificações guarda a
-- escolha só no aparelho (e avisa isso na tela).
-- ATENÇÃO: as escolhas salvas na conta se perdem e todos voltam a receber
-- todos os avisos. O sino (notificacoes_app) não é afetado.
begin;

drop table if exists public.notificacao_preferencia;
drop function if exists public.fn_notificacao_preferencia_blindagem();

commit;
