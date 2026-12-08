# Entrega ou Retirada — Plano

**Spec:** ../specs/2026-12-08-entrega-retirada-design.md

1. Migration `20261215_entrega_retirada.sql` + rollback: coluna `modalidade_entrega`, tabela `solicitacao_local` (só via RPC), RPCs `local_do_aluguel` e `alterar_local_aluguel`. Teste em Postgres local descartável.
2. `src/lib/localAluguel.ts`: acesso às RPCs e links Waze/Google/Apple (com testes).
3. `src/components/LocalAluguel.tsx`: card no chat com navegação e "Alterar local" (com testes).
4. `DetalhesItem.tsx`: escolha da modalidade. `Chat.tsx`: modalidade no pedido e o card.

## Pontos de atenção
- Aplicar a migration **antes** de publicar o site.
- Endereço nunca legível antes do pagamento, nem por terceiros.
- Local não muda depois do recebimento.
