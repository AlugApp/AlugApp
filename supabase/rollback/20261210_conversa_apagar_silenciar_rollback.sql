-- Desfaz 20261210_conversa_apagar_silenciar.sql (#199).
-- Antes de rodar, volte o app para a versão anterior: o menu da conversa
-- grava em public.conversa_preferencia. (Sem a tabela, o app novo esconde o
-- menu e mostra todas as conversas.)
-- ATENÇÃO: as conversas apagadas e silenciadas voltam a aparecer para todos.
-- Mensagens, pedidos e conversas não são afetados (nunca foram apagados).
begin;

drop trigger if exists trg_conversa_reaparece_mensagem on public.mensagem;
drop trigger if exists trg_conversa_reaparece_mensagem_conversa on public.mensagem_conversa;
drop trigger if exists trg_conversa_reaparece_solicitacao on public.solicitacao_aluguel;
drop trigger if exists trg_conversa_reaparece_conversa_item on public.conversa_item;
drop function if exists public.fn_conversa_reaparece_mensagem();
drop function if exists public.fn_conversa_reaparece_mensagem_conversa();
drop function if exists public.fn_conversa_reaparece_solicitacao();
drop function if exists public.fn_conversa_reaparece_conversa_item();
drop function if exists public.conversa_reaparece(bigint, bigint);

drop table if exists public.conversa_preferencia;
drop function if exists public.fn_conversa_preferencia_blindagem();

commit;
