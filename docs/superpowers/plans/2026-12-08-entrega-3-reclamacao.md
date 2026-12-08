# Entrega 3 — Reclamação dos dois lados, acordo e dossiê Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Em aluguéis com contrato `v3`, qualquer parte abre reclamação dentro das janelas do contrato; as partes trocam até 3 propostas; o dinheiro só se move com o "Aceito" de quem paga (indenização pelo MP sem taxa do AlugApp, estorno parcial do locador, ou "por fora" com confirmação); sem acordo, um dossiê em PDF. Recebimento e devolução se confirmam sozinhos em 48 h; estornos automáticos que falham seguem o mesmo mecanismo do acordo; quem descumpre fica restrito até quitar; o Admin não move dinheiro.

**Architecture:** Estado e regras no Postgres (status `em_reclamacao`; tabelas `reclamacao`, `reclamacao_proposta`, `reclamacao_pagamento`, `estorno_automatico`, `dossie_gerado`; RPCs security definer; gatilhos pequenos e separados; jobs SQL com pg_cron). Edge Functions só para Mercado Pago e PDF, com regras puras em módulos sem imports testados no Jest. Front: cartões no Chat.

**Tech Stack:** Supabase (Postgres, pg_cron, Edge Functions Deno), Mercado Pago (Checkout Pro com OAuth do locador, `/v1/payments/{id}/refunds`, `/v1/payments/{id}`, `/v1/payments/search`), `pdf-lib` (esm.sh), React + TypeScript, Jest.

**Spec:** `docs/superpowers/specs/2026-12-07-protecao-alugueis-design.md` (seções 2, 5.0, 5.3, 5.5, 6, 7, 9, 10)

**Depende de:** Entregas 1 e 2 aplicadas (`contrato_aluguel` com valores congelados, `versao_contrato_aluguel`, `evidencia` com momentos `reclamacao` e `devolucao_reclamacao`, `evidencias_para_apagar`, `encerrado_em`, `_shared/auth.ts`, `RegistroProvas`, `TEXTO_O_QUE_AS_PROVAS_PROVAM`).

## Global Constraints

- Migrations `20261221_` a `20261227_`, idempotentes, cada uma com rollback em `supabase/rollback/`. Testes SQL em `supabase/testes/teste_reclamacao.sql` (formato de `teste_rls.sql`; viagens no tempo com `update` de timestamps dentro de sub-blocos desfeitos com `errcode = 'P0001'`).
- Modelo de contrato `v3` (`numero = 3`, mesmos placeholders da `v2`) vigente; Termos `'2026-12-v3'`. Marca de rascunho jurídico como na Entrega 1 (HTML nos Termos e na Política; SQL acima do insert do modelo v3, nunca dentro do texto). Todas as regras desta entrega valem só para `versao_contrato_aluguel(id) >= 3`, exceto o fim do estorno pelo Admin (vale para todos).
- Prazos exatos: confirmação automática do recebimento **48 h** depois do mais tardio entre `data_inicio_prevista` 00:00 (America/Sao_Paulo) e `entrega_registrada_em`; locador reclamar/confirmar após `devolucao_informada_em`: **48 h**; `nao_devolvido` sem devolução informada: a partir de **7 dias** após `data_fim_prevista`; contestar devolução registrada na reclamação: **48 h**; responder proposta: **72 h**; pagar, refazer estorno ou pagar por fora: **72 h**; lembrete: **24 h** antes de cada prazo.
- Máximo de **3 rodadas**; na 3ª só `aceita` ou `recusada`. Uma reclamação por lado (`unique (idsolicitacao, aberta_por)`).
- Motivos: locatário `nao_funciona`, `nao_entregue`; locador `dano`, `atraso`, `nao_devolvido`. Prova obrigatória só em `nao_funciona` e `dano` (foto; + vídeo se `exige_video`).
- Teto do locador = `valor_reposicao_centavos` (se `dano` ou `nao_devolvido` nos motivos) + `diaria_atraso_centavos × dias_atraso`. Teto do locatário = `valor_aluguel_centavos`; o acréscimo da taxa do AlugApp fica atrás de `config_protecao.devolver_taxa_alugapp`, `false` até o teste em sandbox (seção 7 do spec).
- Valores sempre em centavos inteiros, `> 0` e `<= teto`. Nenhuma RPC aceita do cliente valor de estorno: o estorno usa o valor acordado gravado no banco.
- Indenização: `marketplace_fee = 0`; tarifa do MP repassada ao pagador com `calcularSplitServerCentavos(valor, 0, aliquota_gateway_bps, tarifa_fixa_centavos)`; `external_reference = 'ind-' || idreclamacao`.
- Silêncio nunca vira acordo. Nenhum job SQL marca descumprimento: só a Edge Function `acordos-executar`, depois de consultar o MP.
- Estorno automático (desistência em `aprovado`, `pagamento_apos_cancelamento`, `pagamento_duplicado`) que falha: locador avisado, 72 h para "Tentar de novo" ou pagar por fora; depois, restrição (mesma regra do acordo).
- Admin não estorna: remover o caminho de Admin de `mp-estornar-pagamento` e o texto "mediar". Admin não aplica restrição à mão (ela nasce só do fato "acordo descumprido"; para fraude já existe o bloqueio de conta); só remove, com motivo auditado.
- Avisos de prazo (`prazo_reclamacao_24h`, `prazo_reclamacao_vencido`, `confirmacao_automatica_24h`) **não** entram em `categoriaDoTipo`; os demais tipos novos entram em `'pedidos'` (rito) ou `'pagamentos'` (dinheiro).
- Jest `[AUT-190]` a `[AUT-219]`; RF051 (reclamação), RF052 (restrição), RF053 (dossiê). Commits na branch `feat/protecao-alugueis`, sem push, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Execução

- Só existe o banco de produção (sem ambiente de teste), e o MCP do Supabase é somente leitura. Quem implementa **não** aplica migrations nem roda SQL: escreve a migration, o rollback e o script de teste, e deixa o passo "rodar o script" para a pausa.
- **Pausa ao fim da entrega:** Lucas aplica `20261221` → `20261227` no SQL Editor, roda `supabase/testes/teste_reclamacao.sql` e devolve o resultado; faz a lista de sandbox do Mercado Pago (Task 10) **antes** de publicar em produção as funções que movem dinheiro (`mp-criar-pagamento-indenizacao`, `acordos-executar`, `mp-estornar-pagamento`, `mp-webhook-worker`, `mp-reconcile`). Há pagamentos reais no projeto. Falhas são corrigidas antes da Entrega 4.
- Os scripts de teste rodam em produção: só criam e alteram linhas próprias, dentro de sub-blocos desfeitos com `errcode = 'P0001'`; nunca alteram linhas que já existem.
- Edge Functions: `deno check --no-lock supabase/functions/<nome>/index.ts` antes de cada commit que mexe nelas (se `deno` não estiver no PATH, usar `"$LOCALAPPDATA/Microsoft/WinGet/Packages/DenoLand.Deno_Microsoft.Winget.Source_8wekyb3d8bbwe/deno.exe"`); quando `_shared/mp.ts` mudar, checar todas as funções que o importam.
- Agendamentos: os jobs SQL agendam a própria função; os que chamam Edge Function seguem `20261214_agendamentos_mp.sql` (URL do projeto e `x-internal-secret` lido do Vault, `mp_worker_internal_secret`). Ficam comentados no fim da migration e são rodados depois do deploy; conferir em `cron.job` e `net._http_response`.

## Review Focus

- **Duas reclamações abertas ao mesmo tempo** (uma de cada lado): o aluguel só sai de `em_reclamacao` quando as duas encerram; cada job age em cada uma (script SQL, Task 3).
- **Webhook da indenização perdido**: a reclamação só vira `acordo_descumprido` depois de `acordos-executar` buscar no MP e não achar (Jest da Task 6 em `decidirAcordoVencido`; script SQL da Task 5 garante que nenhum job SQL marca descumprimento).
- **Disputa no Mercado Pago aberta no meio do rito**: reclamação `pausada_mp`, prazos congelados, jobs pulam; mediação encerrada sem reembolso devolve a transação para `pago` e a reclamação retoma com prazos de 72 h renovados (script SQL, Task 4).
- **Valor zero, negativo, quebrado ou acima do teto**: RPC recusa com `'Informe um valor entre R$ 0,01 e o teto de <teto>.'`; a tela também bloqueia (Jest, Tasks 1 e 8; script SQL, Task 3).
- **Pessoa restrita tentando pagar a dívida**: consegue pagar, quitar e usar o Chat; não consegue pedir, aceitar nem anunciar (script SQL, Task 7).

---

### Task 1: Regras puras da reclamação para a interface

**Files:**
- Create: `src/lib/reclamacaoRegras.ts`, `src/lib/__tests__/reclamacaoRegras.test.ts`

**Interfaces:**
- Produces:
  - `type Papel = 'locador' | 'locatario'`; `type MotivoReclamacao = 'nao_funciona' | 'nao_entregue' | 'dano' | 'atraso' | 'nao_devolvido'`
  - `ROTULO_MOTIVO: Record<MotivoReclamacao, string>` (`'Chegou sem funcionar'`, `'Não foi entregue'`, `'Voltou com dano'`, `'Devolvido com atraso'`, `'Não foi devolvido'`)
  - `interface DadosJanela { status: string; papel: Papel; agora: Date; dataInicio: string; dataFim: string; entregaRegistradaEm: string | null; devolucaoInformadaEm: string | null }`
  - `motivosDisponiveis(d: DadosJanela): MotivoReclamacao[]`
  - `provaObrigatoria(motivos: MotivoReclamacao[]): boolean`
  - `diasAtraso(dataFim: string, dataDevolucao: string): number`
  - `tetoCentavos(p: { papel: Papel; motivos: MotivoReclamacao[]; valorAluguel: number; valorReposicao: number; diariaAtraso: number; diasAtraso: number }): number`
  - `validarValorProposta(valorCentavos: number, teto: number): string | null`
  - `rodadaPermiteContraproposta(rodada: number): boolean`
- O banco é a autoridade; estas funções só decidem o que a tela oferece.

- [ ] **Step 1: Write the failing tests**

- `[AUT-190] locatário vê "não funciona" no recebimento e "não entregue" a partir do início` — status `aguardando_entrega`, `papel='locatario'`, agora antes do início → `['nao_funciona']`; agora no dia do início → `['nao_funciona','nao_entregue']`; status `aprovado` → `[]` (em `aprovado` vale a desistência).
- `[AUT-191] locador vê dano, atraso e não devolvido nas 48 h da devolução informada` — `aguardando_devolucao`, devolução informada `2027-01-12T10:00:00-03:00`, `dataFim='2027-01-10'`: às `2027-01-14T09:59:59-03:00` → `['dano','atraso','nao_devolvido']`; com `dataFim='2027-01-12'` → `['dano','nao_devolvido']`; às `2027-01-14T10:00:01-03:00` → `[]`.
- `[AUT-192] não devolvido sem devolução informada só a partir de 7 dias após o fim` — `em_andamento`, `dataFim='2027-01-10'`: `2027-01-16T23:59:00-03:00` → `[]`; `2027-01-17T00:00:00-03:00` → `['nao_devolvido']`.
- `[AUT-193] teto do locador soma reposição (dano/não devolvido) e atraso; do locatário é o aluguel` — `{papel:'locador', motivos:['atraso'], valorReposicao:60000, diariaAtraso:2000, diasAtraso:3}` → `6000`; com `['dano','atraso']` → `66000`; `{papel:'locatario', motivos:['nao_entregue'], valorAluguel:10000}` → `10000`.
- `[AUT-194] valida valor da proposta` — teto `60000`: `0` e `60001` → `'Informe um valor entre R$ 0,01 e o teto de R$ 600,00.'`; `1.5` → `'Use um valor em centavos inteiros.'`; `100` → `null`.
- `[AUT-195] prova obrigatória e rodadas` — `provaObrigatoria(['atraso'])` → `false`; `(['dano','atraso'])` → `true`; `rodadaPermiteContraproposta(2)` → `true`; `(3)` → `false`.

- [ ] **Step 2: Run to verify they fail**

Run: `CI=true npx react-scripts test --watchAll=false reclamacaoRegras`
Expected: FAIL (módulo não existe)

- [ ] **Step 3: Implement `src/lib/reclamacaoRegras.ts`**

Datas em America/Sao_Paulo como em `src/lib/aluguel.ts`; `diasAtraso` = diferença em dias de calendário, mínimo 0; teto formatado com `formatarValorCentavosBRL` (`src/lib/notificacoes.ts`).

- [ ] **Step 4: Run tests and commit**

Run: `CI=true npx react-scripts test --watchAll=false reclamacaoRegras && npx tsc --noEmit` → PASS

```bash
git add src/lib/reclamacaoRegras.ts src/lib/__tests__/reclamacaoRegras.test.ts
git commit -m "feat: regras de janela, teto e proposta da reclamação para a interface

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Banco da reclamação (status, marcos, tabelas, contrato v3)

**Files:**
- Create: `supabase/migrations/20261221_reclamacao_base.sql`, `supabase/rollback/20261221_reclamacao_base_rollback.sql`
- Create: `supabase/testes/teste_reclamacao.sql` (seção 1)

**Interfaces:**
- Produces (SQL):
  - CHECK de status de `solicitacao_aluguel` com `'em_reclamacao'` (base: `20261201_status_aguardando_devolucao.sql:40-46`).
  - `solicitacao_aluguel.entrega_registrada_em`, `.recebido_em`, `.devolucao_informada_em` (`timestamptz`), gravadas por `privado.fn_solicitacao_marcos` (BEFORE UPDATE OF status, todas as roles) nas transições `aprovado→aguardando_entrega`, `aguardando_entrega→em_andamento`, `em_andamento→aguardando_devolucao`. Cliente escrevendo nelas → `'Não é permitido alterar os marcos do aluguel.'`.
  - `public.config_protecao (chave text primary key, valor jsonb not null)` com `('devolver_taxa_alugapp', 'false')`; select para `authenticated`.
  - `public.reclamacao` e `public.reclamacao_proposta` com as colunas da seção 5.3 do spec (`idreclamacao bigserial`; `motivos text[]` com `check (motivos <@ array['nao_funciona','nao_entregue','dano','atraso','nao_devolvido']::text[])`; `status` com os 8 valores; `resposta` com `aceita, recusada, contraproposta, expirada, substituida`), mais em `reclamacao`: `por_fora_disponivel boolean not null default false`, `prazo_pagamento_em timestamptz`, `status_antes_pausa text`, `quitacao_pedida_em timestamptz`. RLS: select para participantes do aluguel; sem escrita direta.
  - `users.restrito_por_acordo_desde timestamptz` (protegida no gatilho de colunas de `users`; só definer escreve).
  - `public.dias_atraso_aluguel(p_idsolicitacao integer, p_data_ref date) returns integer`.
  - `public.teto_reclamacao_centavos(p_idsolicitacao integer, p_aberta_por text, p_motivos text[], p_data_ref date) returns bigint` (lê os valores congelados do contrato). Para o locatário: com `devolver_taxa_alugapp = false`, `valor_aluguel_centavos`; com `true`, `valor_aluguel_centavos + transacao_aluguel.taxa_alugapp_centavos`. A chave só é ligada depois de o teste em sandbox mostrar que estornar esse total devolve a taxa sem tirar nada do saldo do locador; se o teste mostrar outro comportamento, esta regra muda antes de ligar a chave.
  - Modelo `v3` vigente (cláusulas novas: rito e prazos da seção 6 do spec, confirmações automáticas, desistência com estorno total, pagamento sem aluguel válido volta, estorno automático que falha, restrição e quitação, "por fora", disputa no MP pausa o rito, dossiê) e `termos_versao_vigente()` → `'2026-12-v3'`.
  - Listas de status ativos com `em_reclamacao`: `fn_atualiza_disponivel_item` (bloqueia nos status ativos de hoje e em `em_reclamacao` só se houver reclamação aberta com `nao_funciona` ou `nao_devolvido` e `item_devolvido_em` nulo), `datas_reservadas_item`, `fn_item_bloqueia_delete_ativo`, `fn_solicitacao_bloqueia_delete_ativo` e as listas equivalentes de `20261204_item_exclusao_logica.sql` e `20261210_conversa_apagar_silenciar.sql`. Redefinir cada função a partir da versão vigente mudando só a lista (conferir com `grep -n "aguardando_devolucao" supabase/migrations/*.sql`).

- [ ] **Step 1: Write seção 1 do script (falha antes)**

Esperado: transições gravam os três marcos; cliente escrevendo `recebido_em` → erro com a mensagem; `teto_reclamacao_centavos` com `['dano','atraso']` e 3 dias de atraso = reposição + 3 × diária; locatário `['nao_entregue']` = `valor_aluguel_centavos`; item com reclamação `nao_devolvido` aberta fica `disponivel = false`, com só `dano` fica `true`; cliente não insere em `reclamacao`; cliente não escreve `restrito_por_acordo_desde`.

- [ ] **Step 2: Write migration + rollback; rodar o script no SQL Editor (Lucas) e conferir OK; commit**

```bash
git add supabase/migrations/20261221_reclamacao_base.sql supabase/rollback/20261221_reclamacao_base_rollback.sql supabase/testes/teste_reclamacao.sql
git commit -m "feat: base da reclamação (status, marcos do aluguel, tabelas e contrato v3)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Rito da reclamação no banco

**Files:**
- Create: `supabase/migrations/20261222_reclamacao_rito.sql` + rollback
- Modify: `supabase/testes/teste_reclamacao.sql` (seção 2)

**Interfaces:**
- Consumes: Task 2; `evidencia` e `evidencia_iniciar_server` (Entrega 2).
- Produces (security definer, `authenticated`, validando participante, papel, status, versão ≥ 3, janela e `pausada_mp`):
  - `abrir_reclamacao(p_idsolicitacao integer, p_motivos text[], p_descricao text, p_valor_centavos bigint, p_mensagem text, p_evidencias uuid[] default '{}') returns bigint` — vincula as provas (momento `reclamacao`, do próprio autor, registradas, sem `idreclamacao`); cria a proposta da rodada 1 com `prazo_em = now() + interval '72 hours'`; muda o aluguel para `em_reclamacao` se ainda não estiver; notifica a outra parte (`reclamacao_aberta`).
  - `responder_proposta(p_idproposta bigint, p_resposta text, p_valor_centavos bigint default null, p_mensagem text default null) returns void` — `aceita` forma acordo (`valor_acordado_centavos`; `status = 'aguardando_pagamento'` se o locador abriu, `'aguardando_estorno'` se o locatário abriu; `prazo_pagamento_em = now() + 72h`); `recusada` → `sem_acordo`; `contraproposta` só nas rodadas 1–2, cria a próxima rodada com papéis invertidos.
  - Teto recalculado a cada proposta com `teto_reclamacao_centavos`, data de referência pela regra do spec (`devolucao_informada_em`, `item_devolvido_em` válido ou a data da proposta), gravado em `reclamacao.teto_centavos`.
  - `acrescentar_dano(p_idreclamacao bigint, p_valor_centavos bigint, p_mensagem text, p_evidencias uuid[]) returns void` — só locador, reclamação `nao_devolvido`, até 48 h depois de `item_devolvido_em`; acrescenta `dano` aos motivos; propostas abertas → `substituida`; nova rodada 1 com o teto novo.
  - `registrar_devolucao_reclamacao(p_idreclamacao bigint, p_evidencias uuid[]) returns void` — só o locatário em `nao_funciona`/`nao_devolvido`; exige prova `devolucao_reclamacao` (foto; + vídeo se `exige_video`); grava `item_devolvido_em`.
  - `contestar_devolucao(p_idreclamacao bigint) returns void` — o locador, até 48 h após `item_devolvido_em`; limpa `item_devolvido_em`, grava `devolucao_contestada_em`.
  - `privado.reclamacao_encerrar(p_idreclamacao bigint, p_status text) returns void` — grava status e `encerrada_em`; se todas as reclamações do aluguel estão em status terminal (`acordo_cumprido`, `sem_acordo`, `acordo_descumprido`, `resolvida_no_mp`), o aluguel vai para `concluido` (com `encerrado_em`).
  - `evidencia_iniciar_server` redefinida liberando `reclamacao` (locatário em `aguardando_entrega`; locador em `aguardando_devolucao` e `em_andamento`; ambos em `em_reclamacao`) e `devolucao_reclamacao` (locatário em `em_reclamacao`).
  - `public.dossie_gerado (id bigserial primary key, idreclamacao bigint not null references reclamacao on delete restrict, idusuario bigint not null references users(id), hash_sha256 text not null, gerado_em timestamptz not null default now())`; select para participantes.
  - Mensagens (iguais no script): `'Este motivo não pode ser aberto nesta etapa do aluguel.'`, `'O prazo para abrir esta reclamação acabou.'`, `'Você já abriu uma reclamação neste aluguel.'`, `'Anexe a prova do problema antes de abrir a reclamação.'`, `'Informe um valor entre R$ 0,01 e o teto de <teto>.'`, `'Nesta rodada só é possível aceitar ou recusar.'`, `'Esta proposta não está mais aberta.'`, `'A reclamação está pausada por uma disputa no Mercado Pago.'`.

- [ ] **Step 1: Write seção 2 do script (falha antes)**

Casos: cada linha da tabela "Quem abre e quando" (dentro e fora da janela, papel errado); prova obrigatória; teto excedido e valor 0; rodada 1 → contraproposta → rodada 2 → contraproposta → rodada 3 → contraproposta recusada com a mensagem; aceite forma acordo com o status certo por lado; recusa → `sem_acordo` e aluguel `concluido`; **duas reclamações** (locatário `nao_entregue`, depois locador `nao_devolvido` quando a janela dele abre): aluguel só conclui quando as duas encerram; locador abre `nao_devolvido` a partir de `aguardando_devolucao` ("disse que devolveu"); `registrar_devolucao_reclamacao` + `contestar_devolucao`; `acrescentar_dano` volta para a rodada 1 e marca `substituida`.

- [ ] **Step 2: Write migration + rollback; conferir mensagens; commit**

```bash
git add supabase/migrations/20261222_reclamacao_rito.sql supabase/rollback/20261222_reclamacao_rito_rollback.sql supabase/testes/teste_reclamacao.sql
git commit -m "feat: rito da reclamação (abrir, propor, aceitar, devolução contestável)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Dinheiro do acordo no banco (indenização, estornos, por fora, pausa no MP)

**Files:**
- Create: `supabase/migrations/20261223_reclamacao_dinheiro.sql` + rollback
- Modify: `supabase/testes/teste_reclamacao.sql` (seção 3)

**Interfaces:**
- Produces (SQL; `_server` = só `service_role`; as demais `authenticated`):
  - `public.reclamacao_pagamento (id bigserial primary key, idreclamacao bigint not null references reclamacao on delete restrict, tipo text not null check (tipo in ('indenizacao','estorno_acordo')), mp_preference_id text, mp_payment_id text unique, valor_centavos bigint not null, reembolsado_antes_centavos bigint, status text not null, criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now())`; select para participantes.
  - `public.estorno_automatico (id bigserial primary key, idsolicitacao integer not null references solicitacao_aluguel on delete restrict, mp_payment_id text not null unique, origem text not null check (origem in ('desistencia','pagamento_apos_cancelamento','pagamento_duplicado')), idalerta bigint references mp_alertas(id), status text not null default 'pendente' check (status in ('pendente','feito','falhou','cumprido_por_fora','recebimento_negado','descumprido')), tentativas integer not null default 0, ultimo_erro text, prazo_em timestamptz, por_fora_disponivel boolean not null default false, por_fora_oferecido_em timestamptz, recebido_confirmado_em timestamptz, recebimento_negado_em timestamptz, quitado_em timestamptz, criado_em timestamptz not null default now())`; select para participantes.
  - `p_tipo text` nas funções abaixo ∈ `('reclamacao','estorno_automatico')`.
  - `mp_processar_indenizacao_server(p_external_reference text, p_mp_payment_id text, p_mp_status text, p_amount_centavos bigint, p_currency_id text, p_live_mode boolean) returns jsonb` — idempotente por `mp_payment_id + status` (como `mp_processar_pagamento_server`); aprovado com o valor esperado → `acordo_cumprido` ou, se já `acordo_descumprido`, `quitado_em = now()` e `privado.atualizar_restricao(pagador)`; valor diferente → `mp_alertas` `divergencia_valor`, status inalterado.
  - `mp_processar_pagamento_server` redefinida a partir de `20261206_split_pagamentos_mp_v1.sql:697-990`, mudando só: (a) `approved` com transação `em_disputa` → `pago` (ou `reembolsado_parcial` se houver reembolso); (b) sem alerta `reembolso_parcial` quando o reembolsado bate com um `reclamacao_pagamento` `estorno_acordo`; (c) `em_reclamacao` nunca vira `cancelado` (fixado no teste).
  - `acordos_para_executar_server(p_limite integer) returns table (tipo text, id bigint, idsolicitacao integer, idlocador bigint, mp_payment_id text, valor_centavos bigint, tentativas integer)` — reclamações `aguardando_estorno`; reclamações `acordo_descumprido` com `quitacao_pedida_em` e sem `quitado_em`; antes de devolver, cria `estorno_automatico` `pendente` para alertas `pagamento_apos_cancelamento`/`pagamento_duplicado` não resolvidos e inclui os `pendente` (valor = total do pagamento).
  - `registrar_resultado_estorno_server(p_tipo text, p_id bigint, p_ok boolean, p_causa_tecnica boolean, p_erro text) returns void` — ok → reclamação `acordo_cumprido` (ou `quitado_em` se descumprida) / estorno `feito` + `mp_alertas.resolvido = true`; `p_causa_tecnica` ou `tentativas >= 3` → `por_fora_disponivel = true`, prazo = `now() + 72h`, estorno `falhou`, notificação `estorno_automatico_falhou` ao locador; senão `tentativas + 1`.
  - `registrar_falha_estorno_server(p_idsolicitacao integer, p_mp_payment_id text, p_origem text, p_erro text) returns bigint` — usada por `mp-estornar-pagamento` quando a desistência falha; cria ou atualiza `estorno_automatico` como `falhou` com prazo de 72 h e por fora disponível.
  - `liberar_por_fora_server(p_idreclamacao bigint) returns void` — conta MP do locador ausente/revogada na indenização.
  - `tentar_estorno_de_novo(p_tipo text, p_id bigint) returns void` — só o locador; reclamação `acordo_descumprido` → grava `quitacao_pedida_em`; estorno `falhou`/`descumprido` → `pendente`.
  - `oferecer_pagamento_por_fora(p_tipo text, p_id bigint)`, `confirmar_recebimento_por_fora(p_tipo text, p_id bigint)`, `negar_recebimento_por_fora(p_tipo text, p_id bigint)` (`returns void`) — oferecer: só quem paga e com `por_fora_disponivel`, prazo de 72 h a partir da oferta; confirmar (quem recebe) → reclamação `acordo_cumprido` ou `quitado_em` / estorno `cumprido_por_fora` ou `quitado_em`; negar → reclamação `sem_acordo` / estorno `recebimento_negado`, **sem** restrição.
  - `acordos_vencidos_server(p_limite integer) returns table (tipo text, id bigint, idsolicitacao integer, idlocador bigint, mp_payment_id text, valor_centavos bigint, reembolsado_antes_centavos bigint)` — reclamações `aguardando_pagamento`/`aguardando_estorno` e estornos `falhou` com prazo vencido, sem por fora oferecido aguardando confirmação, fora de `pausada_mp`.
  - `marcar_descumprido_server(p_tipo text, p_id bigint) returns void` — reclamação → `acordo_descumprido` (encerra); estorno → `descumprido`; chama `privado.atualizar_restricao(pagador)`.
  - `privado.atualizar_restricao(p_idusuario bigint) returns void` — preenche `restrito_por_acordo_desde` (se nulo) quando a pessoa é pagadora de reclamação `acordo_descumprido` sem `quitado_em` ou locador de `estorno_automatico` `descumprido` sem `quitado_em`; senão `null`; notifica `restricao_aplicada`/`restricao_removida` na mudança.
  - Gatilho `privado.fn_transacao_pausa_reclamacao` (AFTER UPDATE OF `status_pagamento` em `transacao_aluguel`): para `em_disputa`/`chargeback` → reclamações abertas do aluguel ficam `pausada_mp` (`status_antes_pausa`, `pausada_em`); para `reembolsado` com reclamação pausada → `resolvida_no_mp` (encerra); de `em_disputa` para `pago`/`reembolsado_parcial` → volta a `status_antes_pausa` e renova `prazo_em` das propostas abertas e `prazo_pagamento_em` para `now() + 72h`.

- [ ] **Step 1: Write seção 3 do script (falha antes)**

Casos: indenização aprovada com valor certo → `acordo_cumprido`; repetida (mesmo payment + status) → no-op; valor diferente → alerta e status inalterado; estorno de acordo com causa técnica → `por_fora_disponivel`; terceira falha comum → `por_fora_disponivel`; por fora confirmado → cumprido; negado → `sem_acordo` e pagador **não** restrito; `marcar_descumprido_server` → pagador restrito; quitação tardia → restrição sai; desistência que falhou → `estorno_automatico` `falhou` com prazo; `in_mediation` pausa e `approved` depois da mediação retoma com prazos renovados; reembolso total do acordo com o aluguel em `em_reclamacao` não cancela o aluguel.

- [ ] **Step 2: Write migration + rollback; commit**

```bash
git add supabase/migrations/20261223_reclamacao_dinheiro.sql supabase/rollback/20261223_reclamacao_dinheiro_rollback.sql supabase/testes/teste_reclamacao.sql
git commit -m "feat: dinheiro do acordo no banco (indenização, estornos, por fora, pausa no MP)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Prazos automáticos, lembretes e guarda

**Files:**
- Create: `supabase/migrations/20261224_jobs_protecao.sql` + rollback
- Modify: `supabase/testes/teste_reclamacao.sql` (seção 4)

**Interfaces:**
- Produces (SQL, `service_role`; cada uma retorna o número de linhas afetadas, pula reclamações `pausada_mp` e aluguéis com versão < 3):
  - `job_confirmar_recebimentos_vencidos() returns integer` (notifica `recebimento_confirmado_automatico`)
  - `job_concluir_devolucoes_vencidas() returns integer` (notifica `aluguel_concluido_automatico`)
  - `job_validar_devolucoes_reclamacao() returns integer` (só registra "devolução não contestada" na linha do tempo; nada muda de mãos)
  - `job_expirar_propostas() returns integer` (proposta vencida → `expirada`; reclamação → `sem_acordo` via `privado.reclamacao_encerrar`)
  - `job_lembrar_prazos() returns integer` (um aviso por prazo, controlado por `public.reclamacao_aviso (ref_tipo text, ref_id bigint, tipo text, enviado_em timestamptz default now(), unique (ref_tipo, ref_id, tipo))`)
  - `evidencias_para_apagar(p_limite integer)` redefinida: sem reclamação, 90 dias após `encerrado_em`; com reclamações só `acordo_cumprido`/`resolvida_no_mp`, 90 dias após a última `encerrada_em`; com alguma `sem_acordo`/`acordo_descumprido`, 365 dias.
  - `job_apagar_registros_vencidos() returns integer` — apaga, nesta ordem, `dossie_gerado`, `reclamacao_aviso`, `reclamacao_proposta`, `reclamacao_pagamento`, `reclamacao`, `estorno_automatico`, `evidencia`, `contrato_aluguel` de aluguéis com `encerrado_em < now() - interval '5 years'`; limpa `cpf_hash` de contas anonimizadas sem dívida em aberto (`privado.atualizar_restricao` deixaria `null`).
  - Bloco final comentado com os `cron.schedule`: os quatro primeiros a cada 15 min, `job_lembrar_prazos` de hora em hora, `job_apagar_registros_vencidos` 1x/mês.

- [ ] **Step 1: Write seção 4 do script (falha antes)**

Viagens no tempo: recebimento sem ação há 48 h + 1 min → `em_andamento` com `recebido_em`; 47 h → nada; início do aluguel depois da entrega conta do início; devolução informada há 48 h + 1 min sem reclamação → `concluido`; proposta vencida → `expirada` + `sem_acordo`; reclamação `pausada_mp` com proposta vencida → nada muda; lembrete enviado uma vez só; **nenhum job SQL coloca `acordo_descumprido` nem `descumprido`**; registro de 5 anos e 1 dia apagado, de 4 anos mantido.

- [ ] **Step 2: Write migration + rollback; commit**

```bash
git add supabase/migrations/20261224_jobs_protecao.sql supabase/rollback/20261224_jobs_protecao_rollback.sql supabase/testes/teste_reclamacao.sql
git commit -m "feat: prazos automáticos, lembretes e guarda dos registros

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Edge Functions do dinheiro e fim do estorno pelo Admin

**Files:**
- Create: `supabase/functions/_shared/acordo_regras.ts` (sem imports), `src/lib/__tests__/acordoRegras.test.ts`
- Create: `supabase/functions/mp-criar-pagamento-indenizacao/index.ts`, `supabase/functions/acordos-executar/index.ts`
- Modify: `supabase/functions/_shared/mp.ts:498-540` (`processPaymentViaRpc`), `supabase/functions/mp-reconcile/index.ts:43-49`, `supabase/functions/mp-estornar-pagamento/index.ts:12-60,115-138`, `supabase/functions/README.md`

**Interfaces:**
- Consumes: RPCs da Task 4; `calcularSplitServerCentavos`, `obterAccessTokenLocador`, `fetchWithTimeout`, `isAuthorizedInternal` (`_shared/mp.ts`); `usuarioDaRequisicao` (`_shared/auth.ts`).
- Produces:
  - `acordo_regras.ts`: `ehReferenciaIndenizacao(ref: string): boolean` (`/^ind-\d+$/`); `idReclamacaoDaReferencia(ref: string): number | null`; `erroEstornoEhTecnico(httpStatus: number, mensagem: string): boolean` (401/403, ou mensagem com `refund` e um de `expired`/`deadline`/`not allowed`, sem diferenciar maiúsculas); `decidirAcordoVencido(p: { pagamentoAprovadoEncontrado: boolean; pagamentoPendenteEncontrado: boolean }): 'cumprido' | 'aguardar' | 'descumprido'`; `estornoConfirmadoNoMp(reembolsadoAgoraCentavos: number, reembolsadoAntesCentavos: number, valorCentavos: number): boolean`.
  - `mp-criar-pagamento-indenizacao` (POST `{ idreclamacao }`, Bearer): pagador = locatário de reclamação aberta pelo locador em `aguardando_pagamento` ou `acordo_descumprido` sem `quitado_em` (não recusa restritos; recusa banidos como hoje); preferência com o token do locador (mesmos campos de `mp-criar-pagamento:216-249`, `marketplace_fee: 0`, título `'Indenização AlugApp — <item>'`, `expiration_date_to = prazo_pagamento_em` se não descumprido); grava `reclamacao_pagamento`; `200 { checkout_url }`. Conta MP do locador ausente/revogada → `liberar_por_fora_server` e `409 { codigo: 'por_fora', error: 'Não foi possível pagar pelo app. Combine o pagamento por fora.' }`.
  - `acordos-executar` (POST interno, `isAuthorizedInternal`, `{ acao: 'estornos' | 'vencidos' }`):
    - `estornos` → para cada linha de `acordos_para_executar_server`: estorno de acordo grava antes `reclamacao_pagamento` `estorno_acordo` com `reembolsado_antes_centavos` (de `GET /v1/payments/{id}`), depois `/v1/payments/{id}/refunds` com `{ amount: valor/100 }`; estorno automático sem `amount` (total). Token do locador; `X-Idempotency-Key = '<tipo>-<id>-<tentativas>'`; resultado em `registrar_resultado_estorno_server` com `erroEstornoEhTecnico`.
    - `vencidos` → para cada linha de `acordos_vencidos_server`: indenização busca `/v1/payments/search?external_reference=ind-<id>` com o token do locador e processa os achados por `processPaymentViaRpc`; estornos usam `GET /v1/payments/{id}` e `estornoConfirmadoNoMp`; aplica `decidirAcordoVencido`; `'descumprido'` → `marcar_descumprido_server`.
  - `processPaymentViaRpc`: `ehReferenciaIndenizacao(external_reference)` → `mp_processar_indenizacao_server`; senão o caminho atual.
  - `mp-reconcile`: também varre `reclamacao_pagamento` `indenizacao` pendentes (busca por `ind-<id>` com o token do locador).
  - `mp-estornar-pagamento`: `ehAdmin` deixa de autorizar; em `aguardando_entrega` só o locador (`'Nesta etapa o estorno é feito pelo locador.'`); `travarERegistrarFalhaEstorno` chama `registrar_falha_estorno_server(..., 'desistencia', ...)` e deixa de notificar admins; mensagem ao usuário `'O estorno falhou na conta do locador. O locador foi avisado e tem 72 h para resolver.'`.

- [ ] **Step 1: Write the failing tests (`acordoRegras.test.ts`)**

- `[AUT-196] reconhece referência de indenização` — `'ind-42'` → `true`/`42`; `'ind-'`, `'IND-4'`, um UUID → `false`/`null`.
- `[AUT-197] erro técnico de estorno e confirmação no MP` — `(401,'')` → `true`; `(400,'Refund period expired')` → `true`; `(400,'insufficient_amount')` → `false`; `estornoConfirmadoNoMp(5000, 1000, 4000)` → `true`; `(4999, 1000, 4000)` → `false`.
- `[AUT-198] acordo vencido só é descumprido sem pagamento no MP` — aprovado → `'cumprido'`; só pendente → `'aguardar'`; nada → `'descumprido'`.

- [ ] **Step 2: Run (FAIL), implement `acordo_regras.ts`, run (PASS)**

Run: `CI=true npx react-scripts test --watchAll=false acordoRegras`

- [ ] **Step 3: Implement as duas funções e as mudanças em `mp.ts`, `mp-reconcile` e `mp-estornar-pagamento`**

README: funções novas, redeploy de `mp-webhook-worker` e `mp-reconcile` (mudou `_shared/mp.ts`), crons comentados (`acordos-executar` `estornos` a cada 10 min; `vencidos` a cada 30 min).

- [ ] **Step 4: Type check e commit**

Run: `npx tsc --noEmit && CI=true npx react-scripts test --watchAll=false acordoRegras` → PASS

```bash
git add supabase/functions/_shared/acordo_regras.ts src/lib/__tests__/acordoRegras.test.ts supabase/functions/mp-criar-pagamento-indenizacao supabase/functions/acordos-executar supabase/functions/_shared/mp.ts supabase/functions/mp-reconcile/index.ts supabase/functions/mp-estornar-pagamento/index.ts supabase/functions/README.md
git commit -m "feat: indenização, estorno do acordo e estorno automático; Admin sem estorno

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Restrição de conta por acordo descumprido

**Files:**
- Create: `supabase/migrations/20261225_restricao_conta.sql` + rollback, `src/lib/restricao.ts`, `src/lib/__tests__/restricao.test.ts`
- Modify: `supabase/testes/teste_reclamacao.sql` (seção 5), `src/pages/DetalhesItem.tsx`, `src/pages/CadastrarItem.tsx`, `src/pages/Chat.tsx`, `src/lib/admin.ts`, `src/lib/__tests__/admin.test.ts`, `src/pages/Admin.tsx`

**Interfaces:**
- Consumes: `users.restrito_por_acordo_desde`, `privado.atualizar_restricao` (Task 4).
- Produces (SQL): gatilho BEFORE INSERT `privado.fn_solicitacao_restricao` (locatário restrito → `'Sua conta está restrita até você quitar um acordo. Veja no Chat.'`; locador do item restrito → `'Este anúncio não está recebendo pedidos no momento.'`); gatilho BEFORE UPDATE `privado.fn_solicitacao_aceite_restricao` (locador restrito em `pendente → aguardando_pagamento` → mensagem do locatário); gatilho BEFORE INSERT em `item` (restrito → mesma mensagem); `previa_contrato` redefinida com as duas checagens; `public.anuncio_aceita_pedidos(p_iditem integer) returns boolean` (anon + authenticated; não diz o motivo); `public.minha_restricao() returns jsonb` (`{ restrito, desde, reclamacoes: [id], estornos: [id] }`); `admin_remover_restricao(p_idusuario bigint, p_motivo text) returns void` (auditado com `registrar_audit_log_admin('remove_restricao', 'Usuário #<id>', <motivo>)`, de `20261126_admin_blindagem.sql`).
- Produces (TS): `buscarMinhaRestricao(): Promise<{ restrito: boolean; desde: string | null; reclamacoes: number[]; estornos: number[] }>`; `anuncioAceitaPedidos(iditem: number): Promise<boolean>` em `restricao.ts`; `removerRestricao(idusuario: number, motivo: string): Promise<{ success: boolean; message: string }>` em `admin.ts`.

- [ ] **Step 1: Write failing tests**

`restricao.test.ts` — `[AUT-199] lê a restrição e se o anúncio aceita pedidos pelas RPCs` (`rpc('minha_restricao')` e `rpc('anuncio_aceita_pedidos', { p_iditem: 7 })`; erro da RPC → `restrito: false` e `true`, sem quebrar a tela). `admin.test.ts` — `[AUT-200] removerRestricao exige motivo` (vazio → `{ success: false, message: 'Informe o motivo.' }` sem chamar a RPC; com motivo → `rpc('admin_remover_restricao', { p_idusuario: 3, p_motivo: 'quitado por fora' })`).

- [ ] **Step 2: Write seção 5 do script SQL**

Restrito: não pede, não aceita, não anuncia, `previa_contrato` recusa; consegue usar o Chat e as RPCs de quitação/por fora; `anuncio_aceita_pedidos` falso para anúncio do restrito; quitação limpa `restrito_por_acordo_desde`; cliente comum não chama `admin_remover_restricao`.

- [ ] **Step 3: Implement migration, `restricao.ts` e telas**

`DetalhesItem`: com `anuncioAceitaPedidos` falso, troca o botão "Pedir" por "Este anúncio não está recebendo pedidos no momento."; `CadastrarItem` e o botão Aceitar do Chat: faixa vermelha "Sua conta está restrita até você quitar um acordo." com link para o aluguel da reclamação; `Admin.tsx` aba `users`: coluna "Restrito desde" e botão "Remover restrição" com motivo.

- [ ] **Step 4: Run tests, type check, commit**

Run: `CI=true npx react-scripts test --watchAll=false restricao admin && npx tsc --noEmit` → PASS

```bash
git add supabase/migrations/20261225_restricao_conta.sql supabase/rollback/20261225_restricao_conta_rollback.sql supabase/testes/teste_reclamacao.sql src/lib/restricao.ts src/lib/__tests__/restricao.test.ts src/lib/admin.ts src/lib/__tests__/admin.test.ts src/pages/DetalhesItem.tsx src/pages/CadastrarItem.tsx src/pages/Chat.tsx src/pages/Admin.tsx
git commit -m "feat: restrição de conta por acordo descumprido, com quitação e remoção auditada

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Reclamação no Chat (abrir, propor, pagar, devolver)

**Files:**
- Create: `src/lib/reclamacoes.ts`, `src/components/reclamacao/CartaoReclamacao.tsx`, `src/components/reclamacao/ModalAbrirReclamacao.tsx`, `src/components/reclamacao/AcoesDinheiro.tsx`, `src/components/reclamacao/CartaoEstornoAutomatico.tsx`
- Test: `src/lib/__tests__/reclamacoes.test.ts`, `src/components/__tests__/ModalAbrirReclamacao.test.tsx`, `src/components/__tests__/CartaoReclamacao.test.tsx`
- Modify: `src/pages/Chat.tsx` (recebimento: "Recebi com problema" ao lado de "Confirmar"; `aguardando_entrega` a partir do início: "Não recebi"; `aguardando_devolucao`: "Reclamar" ao lado de "Confirmar devolução"; `em_andamento` 7 dias após o fim: "Não foi devolvido"; cartões em `em_reclamacao` e de estorno automático)

**Interfaces:**
- Consumes: Task 1; RPCs das Tasks 3 e 4; Edge `mp-criar-pagamento-indenizacao`; `RegistroProvas` (momentos `reclamacao` e `devolucao_reclamacao`); `formatarValorCentavosBRL`.
- Produces (`reclamacoes.ts`): `interface Reclamacao`, `interface PropostaReclamacao`, `interface EstornoAutomatico` espelhando as tabelas; `type TipoDivida = 'reclamacao' | 'estorno_automatico'`; `listarReclamacoes(idsolicitacao: number): Promise<{ reclamacoes: Reclamacao[]; propostas: PropostaReclamacao[]; estornos: EstornoAutomatico[] }>`; `abrirReclamacao(p: { idsolicitacao: number; motivos: MotivoReclamacao[]; descricao: string; valorCentavos: number; mensagem: string; evidencias: string[] }): Promise<{ ok: boolean; erro?: string; id?: number }>`; `responderProposta(idproposta: number, resposta: 'aceita' | 'recusada' | 'contraproposta', valorCentavos?: number, mensagem?: string)`; `acrescentarDano(idreclamacao: number, valorCentavos: number, mensagem: string, evidencias: string[])`; `registrarDevolucaoReclamacao(idreclamacao: number, evidencias: string[])`; `contestarDevolucao(idreclamacao: number)`; `pagarIndenizacao(idreclamacao: number): Promise<{ ok: true; checkoutUrl: string } | { ok: false; porFora: boolean; erro: string }>`; `tentarEstornoDeNovo(tipo: TipoDivida, id: number)`; `oferecerPorFora(tipo: TipoDivida, id: number)`; `confirmarRecebimentoPorFora(tipo: TipoDivida, id: number)`; `negarRecebimentoPorFora(tipo: TipoDivida, id: number)`. Todas as de ação devolvem `{ ok: boolean; erro?: string }` com a mensagem do banco.

- [ ] **Step 1: Write the failing tests**

- `reclamacoes.test.ts` — `[AUT-201] abrirReclamacao envia motivos, valor em centavos e provas para abrir_reclamacao` (`p_evidencias` com os ids); `[AUT-202] pagarIndenizacao devolve o link do checkout ou indica pagamento por fora` (409 com `codigo: 'por_fora'` → `{ ok: false, porFora: true }`).
- `ModalAbrirReclamacao.test.tsx` — `[AUT-203] só oferece os motivos da janela e mostra o teto`; `[AUT-204] exige prova em dano/não funciona antes de habilitar "Abrir reclamação"`; `[AUT-205] bloqueia valor acima do teto com a mensagem exata` (`'Informe um valor entre R$ 0,01 e o teto de R$ 600,00.'`).
- `CartaoReclamacao.test.tsx` — `[AUT-206] quem recebe a proposta vê Aceitar, Contrapropor e Recusar; na 3ª rodada não vê Contrapropor`; `[AUT-207] acordo em que o locatário paga mostra "Pagar R$ X" só para o locatário, com o prazo`; `[AUT-208] com por fora disponível, quem paga vê "Paguei por fora" e quem recebe vê "Recebi" e "Não recebi"`; `[AUT-209] sem acordo mostra "Baixar dossiê" para as duas partes`; `[AUT-210] reclamação pausada mostra "Pausada: há uma disputa no Mercado Pago" e nenhuma ação`; `[AUT-211] acordo descumprido mostra "Quitar agora" a quem deve` (locatário → `pagarIndenizacao`; locador → `tentarEstornoDeNovo('reclamacao', id)`), e `CartaoEstornoAutomatico` com status `falhou` mostra ao locador "Tentar de novo" e "Paguei por fora" com o prazo.

- [ ] **Step 2: Run to verify they fail**

Run: `CI=true npx react-scripts test --watchAll=false reclamacoes ModalAbrirReclamacao CartaoReclamacao` → FAIL

- [ ] **Step 3: Implement lib e componentes; integrar no Chat**

Rótulos de status: `aberta` "Em negociação", `aguardando_pagamento` "Acordo: aguardando pagamento", `aguardando_estorno` "Acordo: aguardando estorno", `acordo_cumprido` "Acordo cumprido", `sem_acordo` "Sem acordo", `acordo_descumprido` "Acordo não cumprido", `resolvida_no_mp` "Resolvida no Mercado Pago", `pausada_mp` "Pausada". Linha do tempo com propostas (autor, valor, prazo restante). Frase fixa no topo do cartão: "O AlugApp não decide quem tem razão. Vocês podem chegar a um acordo aqui; sem acordo, cada um pode baixar o dossiê."

- [ ] **Step 4: Run tests, type check, commit**

Run: `CI=true npx react-scripts test --watchAll=false && npx tsc --noEmit` → PASS

```bash
git add src/lib/reclamacoes.ts src/components/reclamacao src/components/__tests__/ModalAbrirReclamacao.test.tsx src/components/__tests__/CartaoReclamacao.test.tsx src/lib/__tests__/reclamacoes.test.ts src/pages/Chat.tsx
git commit -m "feat: reclamação no Chat com propostas, pagamento do acordo e estorno automático

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Dossiê em PDF

**Files:**
- Create: `supabase/functions/_shared/dossie_secoes.ts` (sem imports), `src/lib/__tests__/dossieSecoes.test.ts`, `supabase/functions/dossie-gerar/index.ts`, `supabase/migrations/20261226_dossie.sql` + rollback
- Modify: `src/lib/reclamacoes.ts` (`baixarDossie`), `src/components/reclamacao/CartaoReclamacao.tsx`, `supabase/functions/README.md`

**Interfaces:**
- Produces:
  - `dados_dossie_server(p_idreclamacao bigint, p_idusuario bigint) returns jsonb` (só participante; reclamação `sem_acordo` ou `acordo_descumprido`): `{ partes: {anexo_identificacao}, contrato: {texto, hash, versao, aceites}, linha_do_tempo: [{quando, evento}], provas: [{momento, tipo, autor, sha256, registrado_em, tsa_em, arquivo_apagado_em}], mensagens: [{quando, autor, texto}], propostas: [...], reclamacoes: [...] }` — linha do tempo inclui marcos do aluguel, confirmações automáticas, devoluções registradas/contestadas, por fora oferecido/confirmado/negado; mensagens do Chat do aluguel entre `data_solicitacao` e `encerrada_em`.
  - `registrar_dossie_server(p_idreclamacao bigint, p_idusuario bigint, p_hash text) returns void`.
  - `dossie_secoes.ts`: `TEXTO_O_QUE_AS_PROVAS_PROVAM` (cópia do texto de `src/lib/evidencias.ts`: o Edge não importa de `src/` e o app não importa de `supabase/`; o teste AUT-212 trava as duas iguais); `interface DadosDossie` (espelho do jsonb); `interface SecaoDossie { titulo: string; linhas: string[] }`; `montarSecoesDossie(dados: DadosDossie, geradoEm: string): SecaoDossie[]`, seções nesta ordem: `'Identificação das partes'`, `'Contrato'`, `'Linha do tempo'`, `'Provas registradas'`, `'O que as provas provam'`, `'Propostas e respostas'`, `'Mensagens do Chat'`, `'Sobre este documento'` (gerado em; registro emitido pelo AlugApp, que não é parte do contrato nem decide a disputa; arquivos de foto e vídeo baixados à parte).
  - `dossie-gerar` (POST `{ idreclamacao }`, Bearer): PDF com `pdf-lib` (`https://esm.sh/pdf-lib@1.17.1`, `StandardFonts.Helvetica`, quebra de linha e de página); SHA-256 do PDF; `registrar_dossie_server`; resposta `application/pdf` com `Content-Disposition: attachment; filename="dossie-reclamacao-<id>.pdf"`.
  - `baixarDossie(idreclamacao: number): Promise<Blob | null>`.

- [ ] **Step 1: Write failing tests (`dossieSecoes.test.ts`)**

- `[AUT-212] dossiê tem as 8 seções na ordem e repete o texto do que as provas provam` (a 5ª seção contém `TEXTO_O_QUE_AS_PROVAS_PROVAM` inteiro; e o de `_shared/dossie_secoes` é igual ao de `src/lib/evidencias`).
- `[AUT-213] provas aparecem com momento, impressão digital completa, horário do servidor e carimbo` (`'Carimbo de tempo: pendente'` com `tsa_em` nulo; `'Arquivo apagado em <DD/MM/AAAA>'` quando apagado).
- `[AUT-214] texto passa por normalização para a fonte do PDF` — caracteres fora de WinAnsi (ex.: emoji) viram `'?'`; acentos do português ficam.

- [ ] **Step 2: Run (FAIL), implement `dossie_secoes.ts`, run (PASS)**

Run: `CI=true npx react-scripts test --watchAll=false dossieSecoes`

- [ ] **Step 3: Implement migration, Edge Function, `baixarDossie` e o botão; README**

- [ ] **Step 4: Type check e commit**

Run: `npx tsc --noEmit && CI=true npx react-scripts test --watchAll=false dossieSecoes CartaoReclamacao` → PASS

```bash
git add supabase/functions/_shared/dossie_secoes.ts src/lib/__tests__/dossieSecoes.test.ts supabase/functions/dossie-gerar supabase/migrations/20261226_dossie.sql supabase/rollback/20261226_dossie_rollback.sql src/lib/reclamacoes.ts src/components/reclamacao/CartaoReclamacao.tsx supabase/functions/README.md
git commit -m "feat: dossiê em PDF da reclamação sem acordo

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Notificações, Admin em leitura, receita líquida e textos

**Files:**
- Create: `supabase/migrations/20261227_receita_liquida.sql` + rollback
- Modify: `src/lib/notificacoes.ts` (`NOTIFICACAO_VISUAL_CONFIG`), `src/lib/preferenciasNotificacao.ts:50-70`, `src/lib/dashboard.ts`, `src/pages/Dashboard.tsx`, `src/lib/historico.ts:49`, `src/lib/aluguel.ts`, `src/components/BottomNav.tsx`, `src/App.tsx`, `src/pages/Admin.tsx` (aba `rentals`), `src/lib/termos.ts`, `public/termos-de-uso.html`, `public/politica-privacidade.html`, `DOCUMENTACAO.md`, `qase/casos.json`
- Test: `src/lib/__tests__/preferenciasNotificacao.test.ts`, `src/lib/__tests__/notificacoes.test.ts`, `src/lib/__tests__/dashboard.test.ts`, `src/lib/__tests__/historico.test.ts`, `src/lib/__tests__/termos.test.ts`

**Interfaces:**
- Consumes: tipos de notificação inseridos pelas RPCs e jobs: `reclamacao_aberta`, `reclamacao_proposta`, `reclamacao_acordo`, `reclamacao_sem_acordo`, `reclamacao_devolucao_registrada`, `reclamacao_devolucao_contestada`, `reclamacao_pausada`, `acordo_pagamento_pendente`, `acordo_cumprido`, `acordo_descumprido`, `por_fora_oferecido`, `por_fora_negado`, `restricao_aplicada`, `restricao_removida`, `estorno_automatico_falhou`, `recebimento_confirmado_automatico`, `aluguel_concluido_automatico`, `prazo_reclamacao_24h`, `prazo_reclamacao_vencido`, `confirmacao_automatica_24h`.
- Produces: `AluguelDashboard` ganha `reembolsadoCentavos: number` e `indenizacaoCentavos: number`; receita do locador = pago − reembolsado + indenização recebida.

- [ ] **Step 1: Write failing tests**

- `[AUT-215] avisos de prazo não têm categoria e sempre aparecem` — `categoriaDoTipo('prazo_reclamacao_24h')` → `null`; `notificacaoPermitida` com todas as categorias desligadas → `true`; `categoriaDoTipo('reclamacao_aberta')` → `'pedidos'`; `('acordo_cumprido')` → `'pagamentos'`.
- `[AUT-216] todos os tipos novos têm visual` — cada tipo da lista acima tem entrada em `NOTIFICACAO_VISUAL_CONFIG`.
- `[AUT-217] receita líquida desconta estorno e soma indenização` — R$ 100 pago e R$ 40 estornados → R$ 60; outro com indenização de R$ 50 → R$ 150.
- `[AUT-218] histórico mostra "Em reclamação"` — `em_reclamacao` entra no filtro de ativos com o rótulo `'Em reclamação'`.
- `[AUT-219] VERSAO_TERMOS é '2026-12-v3'`.

- [ ] **Step 2: Run (FAIL), implement, run (PASS)**

Run: `CI=true npx react-scripts test --watchAll=false preferenciasNotificacao notificacoes dashboard historico termos`

- [ ] **Step 3: Admin em leitura, insights e textos**

- Aba `rentals`: lista de reclamações (aluguel, quem abriu, motivos, status, prazos) e de estornos automáticos (origem, status, tentativas, último erro), sem botões de dinheiro.
- `20261227_receita_liquida.sql`: views `insights.v_fato_*` (versão vigente em `20261201_status_aguardando_devolucao.sql`) com receita líquida e `em_reclamacao` nas listas de status; rollback recria as anteriores.
- Termos `2026-12-v3` (seções 5 e 6: rito, prazos, as duas exceções de dinheiro automático, estorno automático que falha, restrição e quitação, dossiê, disputa no MP, Admin sem estorno); Política (dados da reclamação, dossiê, guarda de 1 e 5 anos).
- `DOCUMENTACAO.md`, seção "Entrega 3 — Reclamação": migrations `20261221` → `20261227` em ordem; deploy de `mp-criar-pagamento-indenizacao`, `acordos-executar`, `dossie-gerar`, `mp-estornar-pagamento`, `mp-webhook-worker`, `mp-reconcile`; crons SQL e Edge (`pg_cron`, `pg_net` e Vault já instalados; Edge pelo padrão `net.http_post` de `20261125_mercadopago_pagamentos.sql:670-680`); nova versão do app Android. **Checklist de sandbox do Mercado Pago antes de publicar** (seção 7 do spec): (1) estorno parcial em pagamento com `marketplace_fee`: quanto sai da conta do locador e quanto da taxa volta — só então decidir sobre `devolver_taxa_alugapp` (`update config_protecao set valor = 'true' where chave = 'devolver_taxa_alugapp'`); (2) preferência com `marketplace_fee = 0` aceita no Checkout Pro com o token do locador; (3) estorno total automático de pagamento duplicado e de pagamento após cancelamento com o token do locador; (4) estorno parcial em pagamento sob mediação falha e a reclamação fica `pausada_mp`; (5) erro devolvido pelo MP quando o prazo de estorno venceu, para conferir `erroEstornoEhTecnico`. Revisão do advogado nos Termos v3, no modelo v3 e na Política antes de tirar a marca de rascunho.
- `qase/casos.json`: AUT-190 a AUT-219 + manuais "Locador reclama de dano e locatário aceita e paga", "Locatário recebe com problema e locador recusa (dossiê)", "Acordo não pago gera restrição e quitação tira", "Desistência com estorno que falha: locador paga por fora".

- [ ] **Step 4: Full check e commit**

Run: `CI=true npx react-scripts test --watchAll=false && npx tsc --noEmit` → PASS

```bash
git add src/lib/notificacoes.ts src/lib/preferenciasNotificacao.ts src/lib/dashboard.ts src/pages/Dashboard.tsx src/lib/historico.ts src/lib/aluguel.ts src/components/BottomNav.tsx src/App.tsx src/pages/Admin.tsx src/lib/termos.ts src/lib/__tests__ supabase/migrations/20261227_receita_liquida.sql supabase/rollback/20261227_receita_liquida_rollback.sql public/termos-de-uso.html public/politica-privacidade.html DOCUMENTACAO.md qase/casos.json
git commit -m "feat: notificações da reclamação, Admin em leitura, receita líquida e Termos v3

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
