# Progresso da proteção dos aluguéis

Desenho: `docs/superpowers/specs/2026-12-07-protecao-alugueis-design.md`
Planos: `docs/superpowers/plans/2026-12-08-entrega-{1,2,3,4}-*.md`, executados em ordem.

## Regras do dono do produto

- Todo o trabalho fica na branch `feat/protecao-alugueis`; o merge é do dono.
- Commits **sem** linha `Co-Authored-By`.
- Só existe o banco de produção, com pagamentos reais do Mercado Pago. Quem implementa **não** aplica migrations nem roda SQL: escreve a migration, o rollback e o script de `supabase/testes/`. Ao fim de cada entrega, o dono aplica no SQL Editor, roda o script e devolve o resultado antes da entrega seguinte.
- Edge Functions: `deno check --no-lock supabase/functions/<nome>/index.ts` antes do commit.
- Testes do app: `CI=true npx react-scripts test --watchAll=false` e `npx tsc --noEmit`.

## Estado em 08/12/2026

### Entrega 1 — Base legal

| Task | Estado | Commits |
|---|---|---|
| 1. Termos de Uso | concluída e revisada | `f009138`, `02a86dd` |
| 2. Anúncio protegido | concluída e revisada | `4b819f1` |
| 3. Contrato no banco | **a fazer** (uma tentativa parou no meio e não entrou na branch) | — |
| 4. Contrato no app | a fazer | — |
| 5. Guarda e exclusão | a fazer | — |
| 6. Política e documentação | a fazer | — |

Suíte do app depois da Task 2: 49 suítes, 164 testes passando; `tsc` limpo.

Fora dos planos, já na branch: `supabase/migrations/20261214_agendamentos_mp.sql` liga os agendamentos `mp-expirar-pagamentos` e `mp-reconcile-30m` (independente; pode ser aplicada antes).

### Decisões tomadas durante a execução

- Ordem de publicação: migrations antes do app. O app pode contar com as colunas novas, exceto em telas que bloqueiam a entrada (Task 1 trata a coluna ausente como "sem bloqueio").
- Task 1: o gatilho de `users` também cobre INSERT, para o `upsert` do CompletarPerfil não gravar aceite falso; CompletarPerfil grava o aceite dos Termos (cadastro pelo Google não vê a tela duas vezes).
- Task 2: `item.exige_video` não tem valor padrão (o gatilho preenche pela categoria em todo INSERT).
- Task 2 (ajuste pedido pelo dono em 08/12/2026, antes de aplicar em produção): valor de reposição de **R$ 1,00 a R$ 1.000.000,00**, inclusive (constantes `VALOR_REPOSICAO_MINIMO`/`VALOR_REPOSICAO_MAXIMO`; o campo aceita 7 dígitos antes da vírgula). A diária de atraso continua de R$ 0,01 a R$ 999.999,99. A migration `20261216` recria o `check` da reposição em toda execução.
- **Para a Task 3:** o cliente pode voltar `item.diaria_atraso` a nulo num UPDATE; ler sempre `coalesce(i.diaria_atraso, i.valor_aluguel_diario)` (texto do contrato e `diaria_atraso_centavos`).
- A regra "anúncio sem valor de reposição não recebe pedidos" é garantida na Task 3 (`previa_contrato` recusa) e na Task 4 (botão desabilitado).

### Pendências menores para a revisão final da Entrega 1

- Task 1: a tela de Termos aparece antes das telas de MFA e de troca de senha; URL dos Termos repetida em 5 arquivos (existe `URL_TERMOS`).
- Task 2: `exige_video` sem padrão quebra inserts que pulam gatilhos; no EditarItem, o valor salvo de `exige_video` vence a sugestão da categoria em anúncios antigos; faixa "sem reposição" não some ao digitar; `eslint-disable` no carregamento do EditarItem; AUT-156 só cobre a chamada da RPC.
