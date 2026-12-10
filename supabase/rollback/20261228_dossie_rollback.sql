-- =============================================================================
-- Desfaz 20261228_dossie.sql
--
-- Tira as duas funções do dossiê e o índice do limite por hora. A Edge
-- Function dossie-gerar deixa de funcionar (responde erro interno): tirar a
-- função do ar ou o botão "Baixar dossiê" do app junto.
-- Ficam: a tabela dossie_gerado e as linhas dela (registros dos PDFs já
-- entregues; a tabela é da Entrega 3) e os anexos de identificação que
-- dados_dossie_server tenha gerado (são os mesmos do pagamento aprovado).
-- Pode rodar mais de uma vez.
-- =============================================================================
begin;

drop function if exists public.registrar_dossie_server(bigint, bigint, text);
drop function if exists public.dados_dossie_server(bigint, bigint);
drop index if exists public.dossie_gerado_reclamacao_usuario_idx;

commit;
