# Revisão do Fluxo de Aluguel e Comparativo de APIs de Pagamento (24–26/11/2026)

> **Status Atual:** **M1 a M16 + Integração PR #29 (`52045b3`) concluídas localmente** | **Gateway escolhido:** Mercado Pago (API de Orders `/v1/orders`) | **Nenhum commit realizado.**
> **Princípio adotado:** **Zero Trust no Front-end** — toda regra crítica de negócio (datas, preços, censura e ordenação de chat/moderação, máquina de estados, pagamentos/estornos, notificações e privilégios administrativos) é validada e imposta **no servidor/banco de dados (PostgreSQL + Supabase Edge Functions)**, nunca dependendo apenas do navegador.
> **Restrição respeitada:** Todas as alterações foram aplicadas **exclusivamente localmente** e **nenhum `git commit` / `git push` foi executado**.
> **Integração concluída (Parte 3):** Repositório local sincronizado com [`52045b3`](https://github.com/AlugApp/AlugApp/commit/52045b3e100d831c493fe380ff9b8ec15a7560d4) (PR #29 — Canal Direto de Moderação), mantendo 100% do trabalho do PR #29 e 100% das entregas locais `M1`–`M16`, incluindo a blindagem Zero Trust opcional em `ModeracaoChat.tsx` e `mensagem_moderacao`.

---

## Parte 1 — Registro Completo das Melhorias Implementadas (`M1` a `M16`)

### Tabela-Resumo das Medidas

| Código | Medida | Prioridade | Camadas Protegidas | Status |
| :--- | :--- | :--- | :--- | :--- |
| **M1** | Blindagem total contra erros lógicos de datas no fluxo de aluguel | Crítica | Front-end + Banco (CHECK + Trigger) | ✅ Implementada |
| **M2** | Descontos semanal/mensal + Recálculo obrigatório de preço no banco | Alta | Front-end + Banco (Trigger) | ✅ Implementada |
| **M3** | Censura no chat com asterisco único (`*`) no front e no banco | Alta | Front-end + Banco (Trigger) | ✅ Implementada |
| **M4** | Persistir o campo "Observações" da solicitação | Alta | Front-end + Banco | ✅ Implementada |
| **M5** | Devolução em duas etapas com confirmação e vistoria do locador | Crítica | Front-end + Banco (Trigger/Status) | ✅ Implementada |
| **M6** | Blindagem Server-Side da máquina de estados e tratamento de erros | Crítica | Banco (RLS + Trigger) + Front-end | ✅ Implementada |
| **M7** | Controle de concorrência, cancelamento pós-aprovação e canal Admin isolado | Crítica | Banco (Lock/Trigger) + Front-end | ✅ Implementada |
| **M8** | Realtime no Chat para mudanças de status | Alta | Front-end | ✅ Implementada |
| **M9** | Corrigir KPIs do Dashboard e badges de ação pendente (BottomNav e Home) | Alta | Front-end | ✅ Implementada |
| **M10** | Proteção Server-Side contra exclusão de anúncio com aluguel ativo e UX | Alta | Banco (Trigger) + Front-end | ✅ Implementada |
| **M11** | Avaliação pós-aluguel (blindada por RLS) e Histórico de Aluguéis | Média | Banco (RLS + Constraint) + Front-end | ✅ Implementada |
| **M12** | Arquitetura Server-Side Blindada de Pagamentos e Webhook (Mercado Pago Orders) | Crítica | Edge Functions (2 Zonas) + Banco (`service_role`) + Front-end | ✅ Implementada e testada |
| **M13** | Central de Notificações persistentes na plataforma + Estorno oficial no Chat | Crítica | Banco (Triggers + RLS + Realtime) + Edge Function + Front-end | ✅ Implementada e testada |
| **M14** | Histórico de Pagamentos em `Perfil` (PCI-DSS `•••• 1234`) + Blindagem Zero Trust geral | Crítica | Banco + Edge Functions + Front-end + Build Audit | ✅ Implementada e validada |
| **M15** | Chat cronologicamente hierarquizado e imutável no servidor | Alta | Banco (Trigger + REVOKE UPDATE + Índice) + Front-end | ✅ Implementada e validada |
| **M16** | Check-up do Painel Admin Zero Trust (`Tornar/Revogar Admin` server-side + Documentação) | Crítica | Edge Function (`admin-promover-usuario`) + Banco (RPCs + Auditoria Imutável) + Front-end | ✅ Implementada e publicada |

---

### M1 — Blindagem total contra erros lógicos de datas no fluxo de aluguel
- **Prioridade:** Crítica
- **Contexto / Problema:**
  - **Bug de data no passado:** O `min` em `DetalhesItem.tsx` usava `toISOString().split("T")[0]` (UTC, adiantando o dia após 21h no Brasil) e dependia só de atributo HTML.
  - **Validações frágeis:** `calcularTotal()` não validava datas reais de calendário (ex.: `2026-02-31`), `rangeContemIndisponivel()` retornava `false` para intervalo invertido e não havia defesa no banco contra datas bloqueadas (`REC:<0-6>` ou pontuais) nem sobreposição.
- **O que foi implementado (Front-end + Server-Side):**
  1. **Front-end (`src/lib/aluguel.ts`, `src/pages/DetalhesItem.tsx`, `src/pages/EditarItem.tsx`, `src/lib/__tests__/aluguel.test.ts`):**
     - Implementada `validarPeriodoAluguel(inicio, fim, datasIndisponiveis, reservasAtivas, hojeLocal?)` rejeitando formato inválido, datas inexistentes, `inicio < hojeLocal`, `fim <= inicio`, duração `> 365` dias, datas pontuais, sentinelas `REC:<0-6>` e janelas reservadas via RPC `listar_periodos_reservados_item`.
     - Corrigida `rangeContemIndisponivel()` e adicionada limpeza de datas passadas antigas na edição de anúncios.
  2. **Server-Side / PostgreSQL (`supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`):**
     - Adicionadas constraints `CHECK` em `solicitacao_aluguel` (`data_fim_prevista > data_inicio_prevista` e duração 1–365 dias).
     - Criado trigger `BEFORE INSERT` validando data no fuso `America/Sao_Paulo`, `item.disponivel`, bloqueios pontuais/`REC:<0-6>` (com sobrecarga `periodo_contem_indisponivel(jsonb/text[], date, date)`) e conflito de intervalo ativo.
     - No `BEFORE UPDATE`: imutabilidade de datas e bloqueio de aprovação caso o início tenha ficado no passado.
- **Arquivos afetados:** `src/lib/aluguel.ts`, `src/lib/__tests__/aluguel.test.ts`, `src/pages/DetalhesItem.tsx`, `src/pages/EditarItem.tsx`, `supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`.
- **Status:** ✅ Concluída

---

### M2 — Descontos semanal/mensal no cálculo + Recálculo obrigatório de preço no banco
- **Prioridade:** Alta
- **Contexto / Problema:** `calcularTotal()` multiplicava sempre `dias * valor_aluguel_diario`, ignorando descontos semanais/mensais, e o banco aceitava o `valor_total_previsto` enviado pelo cliente.
- **O que foi implementado (Front-end + Server-Side):**
  1. **Front-end (`src/lib/aluguel.ts`, `src/pages/DetalhesItem.tsx`):** `calcularTotal()` passou a aplicar blocos de 30 dias (`valor_aluguel_mensal`) + blocos de 7 dias (`valor_aluguel_semana`) + diárias avulsas em centavos inteiros, exibindo detalhamento e economia no modal.
  2. **Server-Side / PostgreSQL (`supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`):** função `calcular_valor_aluguel()` invocada no trigger `BEFORE INSERT` recalcula e **sobrescreve `NEW.valor_total_previsto` diretamente no servidor**.
- **Arquivos afetados:** `src/lib/aluguel.ts`, `src/lib/__tests__/aluguel.test.ts`, `src/pages/DetalhesItem.tsx`, `supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`.
- **Status:** ✅ Concluída

---

### M3 — Censura no chat com asterisco único (`*`) no Front-end e no Banco
- **Prioridade:** Alta
- **Contexto / Problema:** A substituição por `"*".repeat(match.length)` revelava o tamanho da palavra censurada e só ocorria no navegador.
- **O que foi implementado (Front-end + Server-Side):**
  1. **Front-end (`src/lib/censura.ts`, `src/lib/__tests__/censura.test.ts`):** `censurarTexto()` substitui palavras proibidas por um **único `*`**, preservando pontuação e evitando falsos positivos.
  2. **Server-Side / PostgreSQL (`supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`):** criada `public.censurar_texto(text)` e triggers para censurar mensagens, observações e comentários de avaliação diretamente no banco.
- **Arquivos afetados:** `src/lib/censura.ts`, `src/lib/__tests__/censura.test.ts`, `supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`.
- **Status:** ✅ Concluída

---

### M4 — Persistir o campo "Observações" da solicitação
- **Prioridade:** Alta
- **Contexto / Problema:** O campo `Observações` do modal "Solicitar Aluguel" era descartado ao inserir em `solicitacao_aluguel`.
- **O que foi implementado:**
  1. Adicionada coluna `observacoes text` em `solicitacao_aluguel` com exibição nos cards do Chat.
  2. `DetalhesItem.tsx` grava `observacoes` (já censurado) no pedido e envia cópia como primeira mensagem da conversa em `mensagem`.
- **Arquivos afetados:** `src/pages/DetalhesItem.tsx`, `src/pages/Chat.tsx`, `supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`.
- **Status:** ✅ Concluída

---

### M5 — Devolução em duas etapas com confirmação e vistoria do locador
- **Prioridade:** Crítica
- **Contexto / Problema:** O locatário pulava diretamente de `em_andamento` para `concluido`, liberando o item sem confirmação nem vistoria do locador.
- **O que foi implementado:**
  1. Introduzido o status intermediário **`aguardando_devolucao`** e a coluna `foto_devolucao_url`: o locatário informa a devolução (`em_andamento → aguardando_devolucao`) e somente o locador conclui após conferência (`aguardando_devolucao → concluido`).
  2. Atualizado `fn_atualiza_disponivel_item()` para manter `item.disponivel = FALSE` em `aguardando_devolucao`, liberando apenas em `concluido`, `cancelado` ou `rejeitado`.
- **Arquivos afetados:** `src/pages/Chat.tsx`, `src/App.tsx`, `src/pages/Dashboard.tsx`, `src/lib/aluguel.ts`, `supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`.
- **Status:** ✅ Concluída

---

### M6 — Blindagem Server-Side da máquina de estados e tratamento de erros (RLS + Triggers)
- **Prioridade:** Crítica
- **Contexto / Problema:** `solicitacao_update_participante` permitia alterações livres de `status` e valores pelo cliente; `Chat.tsx` não travava estado esperado nem mostrava erros do banco.
- **O que foi implementado (Server-Side + Front-end):**
  1. **Server-Side / PostgreSQL (`supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`):** trigger `fn_solicitacao_protege_colunas()` impõe a **máquina de estados estrita por papel**, imutabilidade de datas/valores, bloqueio absoluto da transição `aguardando_pagamento → aprovado` por clientes e prevenção de solicitações duplicadas ativas.
  2. **Front-end (`src/pages/Chat.tsx`):** adicionadas travas `.eq('status', statusEsperado)` nas transições, mensagens de erro visíveis e restauração de `msgInput` em caso de falha de envio.
- **Arquivos afetados:** `supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`, `src/pages/Chat.tsx`.
- **Status:** ✅ Concluída

---

### M7 — Controle de concorrência, cancelamento pós-aprovação e canal Admin isolado
- **Prioridade:** Crítica
- **Contexto / Problema:** Locador conseguia aceitar solicitações concorrentes, não havia cancelamento pré-entrega após aprovação e o chat direto de moderação tirava do ar um item real aleatório (`disponivel = FALSE`).
- **O que foi implementado:**
  1. **Concorrência no banco (`pg_advisory_xact_lock`):** impede aprovar duas solicitações conflitantes para o mesmo item e rejeita automaticamente pedidos `pendente` conflitantes ao aceitar um deles.
  2. **Cancelamento e Canal de Moderação:** liberado cancelamento antes da entrega (incluindo fluxo de estorno via `mp-estornar-pagamento` quando pago); criada coluna `eh_moderacao boolean`, status `'moderacao'` e `iditem` anulável para isolar conversas administrativas sem tocar em anúncios reais nem nos KPIs de `Dashboard.tsx` / `Admin.tsx`.
- **Arquivos afetados:** `src/pages/Chat.tsx`, `src/pages/Dashboard.tsx`, `src/pages/Admin.tsx`, `supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`.
- **Status:** ✅ Concluída

---

### M8 — Realtime no Chat para mudanças de status
- **Prioridade:** Alta
- **O que foi implementado:** Canal Realtime `chat-sols-realtime-${profile.id}` em `src/pages/Chat.tsx` escutando eventos `*` em `solicitacao_aluguel` para atualizar cards, fotos e botões instantaneamente entre locador e locatário sem recarregar a página.
- **Arquivos afetados:** `src/pages/Chat.tsx`.
- **Status:** ✅ Concluída

---

### M9 — KPIs do Dashboard e badges de ação pendente (`BottomNav` e `Home`)
- **Prioridade:** Alta
- **O que foi implementado:** Estados, cores e helper `precisaAcaoUsuario(status, papel)` centralizados em `src/lib/aluguel.ts`; `Dashboard.tsx` distingue faturamento concluído vs. em andamento/previsto (ignorando canais `eh_moderacao`); `BottomNav.tsx` contabiliza pendências reais de ambos os papéis em tempo real.
- **Arquivos afetados:** `src/lib/aluguel.ts`, `src/pages/Dashboard.tsx`, `src/components/BottomNav.tsx`, `src/pages/Home.tsx`.
- **Status:** ✅ Concluída

---

### M10 — Proteção Server-Side contra exclusão de anúncio com aluguel ativo e UX em `DetalhesItem`
- **Prioridade:** Alta
- **O que foi implementado:** Triggers `fn_item_bloqueia_delete_ativo` e `fn_solicitacao_bloqueia_delete_ativo` bloqueiam exclusão de anúncios ou pedidos ativos por usuários comuns; `MeusAnuncios.tsx` informa o bloqueio; `DetalhesItem.tsx` corrige legenda de qualquer dia `REC:<0-6>`, exibe indisponibilidades no modal e adiciona atalho **"Ir para o Chat"** via `App.tsx`.
- **Arquivos afetados:** `src/pages/MeusAnuncios.tsx`, `src/pages/DetalhesItem.tsx`, `src/App.tsx`, `supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`.
- **Status:** ✅ Concluída

---

### M11 — Avaliação pós-aluguel (blindada por RLS) e Histórico de Aluguéis
- **Prioridade:** Média
- **O que foi implementado:** Modal de avaliação mútua (1–5 estrelas + comentário censurado) em `src/pages/Chat.tsx` protegido por política RLS `avaliacao_insert_participante` e índice único `(idsolicitacao, idavaliador)` no banco; modal funcional **"Histórico de Aluguéis"** com filtros por papel em `src/pages/Perfil.tsx`.
- **Arquivos afetados:** `src/pages/Chat.tsx`, `src/pages/Perfil.tsx`, `src/pages/DetalhesItem.tsx`, `supabase/migrations/20261125_fluxo_aluguel_blindagem.sql`.
- **Status:** ✅ Concluída

---

### M12 — Arquitetura Server-Side Blindada de Pagamentos e Webhook (Mercado Pago)
- **Prioridade:** Crítica *(pagamentos reais com segurança Zero Trust)*
- **Gateway escolhido:** **Mercado Pago Checkout Pro — API de Orders (`/v1/orders`)**.
- **Contexto / Problema:**
  - As tabelas `pagamento` e `transacao_aluguel` estavam sem fluxo integrado e bloqueadas por RLS (`supabase/migrations/20261112_rls_seguranca.sql`).
  - Nenhuma regra de cobrança, valor ou confirmação podia depender do navegador: era necessário separar borda HTTP de worker idempotente, conferir valores em centavos no servidor e proteger contra replay, divergência e duplicidade.
- **O que foi implementado (PostgreSQL + 5 Edge Functions + Front-end):**
  1. **Modelo de Dados (`supabase/migrations/20261125_mercadopago_pagamentos.sql`):**
     - `public.solicitacao_aluguel`: `codigo_referencia uuid UNIQUE`, `pagamento_expira_em timestamptz` (TTL 24h) e status `aguardando_pagamento` com transição para `aprovado` bloqueada para `anon`/`authenticated`.
     - `public.transacao_aluguel` e `public.pagamento`: `INSERT/UPDATE/DELETE` revogados no cliente (escrita exclusiva `service_role`); suporte a múltiplas tentativas e coluna `cartao_ultimos4` (`^[0-9]{4}$`, PCI-DSS).
     - Novas tabelas de infraestrutura: `public.mp_webhook_queue` (fila durável com `FOR UPDATE SKIP LOCKED`), `public.webhook_eventos` (`event_key = '{mp_payment_id}:{mp_status}:{refunded_centavos}'`), e `public.mp_alertas` (visível apenas a admins).
  2. **Criação da Ordem (`supabase/functions/mp-criar-pagamento` — `verify_jwt: true`):**
     - Lê `valor_total_previsto` e `codigo_referencia` diretamente do PostgreSQL e cria a ordem no Checkout Pro (`POST /v1/orders`, `type: "online"`, `processing_mode: "manual"`), omitindo `config.online` em `localhost` e omitindo `payer.email` real em Sandbox.
  3. **Zona 1 (`supabase/functions/mp-webhook-ingest` — `--no-verify-jwt`):**
     - Valida `x-signature` (HMAC SHA-256 em tempo constante, normalizando `data.id` alfanumérico `ORD...` para lowercase), janela anti-replay de 5 min (`MP_WEBHOOK_MAX_AGE_SECONDS=300`), ambiente `live_mode` vs `MP_ENV` e enfileira na `mp_webhook_queue`, acionando o worker via `EdgeRuntime.waitUntil`.
  4. **Zona 2 (`supabase/functions/mp-webhook-worker`) & Reconciliação (`supabase/functions/mp-reconcile`):**
     - Confirma pedidos via `GET /v1/orders/{id}` e, quando o pagamento usa cartão, consulta `GET /v1/payments/{reference_id}` para capturar apenas `card.last_four_digits`.
     - Executa a RPC atômica `public.mp_processar_pagamento_server(...)` (12 parâmetros) com idempotência, conferência em centavos inteiros (`bigint`), detecção de duplicidade/divergência e transição de status.
     - `mp-reconcile` + `mp_expirar_pagamentos_pendentes()` cobrem reconciliação periódica e expiração após 24h.
  5. **Estorno Oficial (`supabase/functions/mp-estornar-pagamento` — `verify_jwt: true`):**
     - Disponível no Chat pré-entrega (`aprovado` / `aguardando_entrega`): aciona `POST /v1/orders/{id}/refund`, reconsulta o pedido e atualiza atomicamente via `mp_processar_pagamento_server`, restaurando `item.disponivel = TRUE`.

- **Checklist operacional concluído:**
  - [x] Webhook HTTPS cadastrado no Mercado Pago apontando para `mp-webhook-ingest` (evento `Orders` / `Pedidos` — `type: "order"`).
  - [x] Secrets (`MP_ENV`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `MP_WEBHOOK_MAX_AGE_SECONDS`, `MP_WORKER_INTERNAL_SECRET`, `APP_PUBLIC_URL`) configurados nos Supabase Secrets (sem `REACT_APP_`).
  - [x] `external_reference` (`codigo_referencia`) preenchido em toda ordem criada por `mp-criar-pagamento`.
  - [x] Fluxo end-to-end testado e validado ao vivo em Sandbox: pagamento via saldo (`account_money`), pagamento via cartão de crédito Visa (com captura dos 4 últimos dígitos), entrega em andamento e estorno oficial (`Refunded` / `Estornado`).

  **Ciclo de vida completo integrado (`M1` + `M5` + `M6` + `M12`):**
  ```text
  [pendente]
     ├─ Locador rejeita / Locatário cancela ─────────────────────────► [rejeitado / cancelado] (terminal)
     └─ Locador aceita (valida período/concorrência no banco) ──────► [aguardando_pagamento] (TTL 24h no server)
           ├─ Expirou sem pagar (pg_cron + reconcile) / Cancelado ──► [cancelado] (libera item)
           ├─ Tentativa rejected/cancelled (só em pagamento) ───────► [aguardando_pagamento] (permite nova tentativa)
           └─ Webhook 8 etapas / Reconciliação (service_role) ──────► [aprovado] (pago)
                 ├─ Cancelado/estornado antes da entrega ──────────► [cancelado] (estorno oficial + libera item)
                 └─ Locador envia foto antes da entrega ────────────► [aguardando_entrega]
                       └─ Locatário envia foto recebimento ─────────► [em_andamento]
                             └─ Locatário informa devolução ────────► [aguardando_devolucao]
                                   └─ Locador confirma vistoria ────► [concluido] (libera item + habilita M11)
  ```

- **Arquivos afetados:** `supabase/migrations/20261125_mercadopago_pagamentos.sql`, `supabase/functions/` (`_shared/mp.ts`, `mp-criar-pagamento`, `mp-webhook-ingest`, `mp-webhook-worker`, `mp-reconcile`, `mp-estornar-pagamento`), `src/lib/pagamentos.ts`, `src/lib/__tests__/pagamentos.test.ts`, `src/pages/Chat.tsx`, `src/pages/Admin.tsx`, `src/pages/Perfil.tsx`, `src/App.tsx`.
- **Status:** ✅ Concluída e validada em Sandbox

---

### M13 — Central de Notificações persistentes na plataforma + Confirmação de Estorno
- **Prioridade:** Crítica
- **Contexto / Problema:** Faltava notificação persistente na plataforma sobre pagamentos aprovados, estornos concluídos, disputas e transições de aluguel (não apenas toast temporário).
- **O que foi implementado:**
  1. **Banco (`supabase/migrations/20261125_notificacoes_plataforma.sql`):** criada tabela `public.notificacoes_app` (escrita exclusiva por triggers/servidor; cliente apenas lê e marca `lida = true` via `fn_notificacoes_app_protege_colunas`), habilitada no Realtime, com 3 triggers automáticos em `solicitacao_aluguel` e `transacao_aluguel` para eventos de solicitação, pagamento aprovado, estorno total/parcial, disputa, expiração e entregas.
  2. **Front-end (`src/lib/notificacoes.ts`, `src/components/NotificacoesBell.tsx`, `src/pages/Home.tsx`, `src/App.tsx`, `src/pages/Chat.tsx`):** sino de notificações persistentes com contador não lido e ação de marcar todas como lidas, toasts globais via Realtime com deduplicação contra canais legados e banner explícito de confirmação de estorno no Chat.
- **Arquivos afetados:** `supabase/migrations/20261125_notificacoes_plataforma.sql`, `src/lib/notificacoes.ts`, `src/lib/__tests__/notificacoes.test.ts`, `src/components/NotificacoesBell.tsx`, `src/pages/Home.tsx`, `src/App.tsx`, `src/pages/Chat.tsx`.
- **Status:** ✅ Concluída

---

### M14 — Histórico de Pagamentos em `Perfil` (PCI-DSS `•••• 1234`) + Blindagem Zero Trust
- **Prioridade:** Crítica
- **Contexto / Problema:** A aba `Pagamentos` em `Perfil.tsx` precisava exibir informações legíveis (nome do item, nome do locador, data, status em português e últimos 4 dígitos do cartão conforme norma PCI-DSS), além de auditoria geral garantindo que nenhum dado ou validação sensível dependesse do navegador.
- **O que foi implementado:**
  1. **`Perfil.tsx` e `src/lib/pagamentos.ts`:** `formatarFormaPagamentoMP` e `formatarStatusPagamentoMP` exibem **título do item**, **locador**, **data/hora**, **forma de pagamento** (`Cartão de crédito Visa •••• 5682` / `Pix` / `Saldo Mercado Pago`) e rótulos PT-BR (`Aprovado`, `Estornado`, `Pendente`, etc.).
  2. **Backend PCI-DSS (`supabase/functions/_shared/mp.ts` & `20261125_mercadopago_pagamentos.sql`):** `extractLastFourDigits` e consulta `/v1/payments/{reference_id}` persistem exclusivamente os 4 dígitos (`cartao_ultimos4 ~ '^[0-9]{4}$'`).
  3. **Auditoria Zero Trust de navegador:** removidos segredos `REACT_APP_*` sensíveis e autoridade via `localStorage` de `AuthContext.tsx`, `admin.ts`, `Admin.tsx` e `.env`, mantendo `src/` e `build/` livres de credenciais privadas.
- **Arquivos afetados:** `src/pages/Perfil.tsx`, `src/lib/pagamentos.ts`, `src/lib/__tests__/pagamentos.test.ts`, `supabase/functions/_shared/mp.ts`, `supabase/migrations/20261125_mercadopago_pagamentos.sql`.
- **Status:** ✅ Concluída

---

### M15 — Chat cronologicamente hierarquizado e imutável no servidor
- **Prioridade:** Alta
- **Contexto / Problema:** Era necessário garantir hierarquia cronológica estrita das mensagens no chat, exibir claramente quando cada mensagem foi enviada e impedir manipulação ou edição no cliente.
- **O que foi implementado:**
  1. **Banco (`supabase/migrations/20261125_chat_mensagens_blindagem.sql`):** `fn_mensagem_blindagem_insert()` força `NEW.criado_em := now()` pelo relógio do servidor, valida remetente via `meu_usuario_id()`, impede mensagens vazias ou > 2000 caracteres, aplica `censurar_texto` (`*`) e revoga/bloqueia `UPDATE` (`trg_mensagem_bloqueia_update`); adicionado índice composto `(idsolicitacao, criado_em asc, idmensagem asc)`.
  2. **Front-end (`src/lib/chatMensagens.ts`, `src/pages/Chat.tsx`):** deduplicação por `idmensagem`, ordenação crescente por `criado_em + idmensagem`, agrupamento por separadores diários (`Hoje`, `Ontem`, data completa) e exibição explícita de `Enviada Hoje às HH:MM` (ou `DD/MM/AAAA às HH:MM`) em cada mensagem.
- **Arquivos afetados:** `supabase/migrations/20261125_chat_mensagens_blindagem.sql`, `src/lib/chatMensagens.ts`, `src/lib/__tests__/chatMensagens.test.ts`, `src/pages/Chat.tsx`.
- **Status:** ✅ Concluída

---

### M16 — Check-up do Painel Admin Zero Trust & Atualização da Documentação
- **Prioridade:** Crítica
- **Contexto / Problema:** Após remover a senha administrativa antiga do navegador, o fluxo "Tornar Admin" quebrou para contas Google OAuth, `Admin.tsx` não refletia admins gravados em `public.admins`, faltava RPC `SECURITY DEFINER` para banimento em `public.users`, havia race condition em `AuthContext.tsx` ao recarregar na rota `admin`, e logs de auditoria dependiam de `localStorage`.
- **O que foi implementado:**
  1. **Edge Function `supabase/functions/admin-promover-usuario` (`verify_jwt: true`):** valida JWT + permissão admin no servidor e verifica a **Senha de Segurança de Administrador** em tempo constante contra `ADMIN_PROMOTION_SECRET_HASH` / `ADMIN_PROMOTION_SECRET` nos Supabase Secrets — compatível com logins e-mail/senha e Google OAuth, suportando promoção e revogação sem expor nenhum segredo ou hash no front-end.
  2. **Banco (`supabase/migrations/20261126_admin_blindagem.sql`):**
     - Protege `users.is_banned` em `fn_users_protege_colunas()`.
     - Cria tabela imutável `public.admin_audit_logs` (leitura só para admins, escrita só servidor).
     - Bloqueia `admin_definir_admin` para clientes (exclusiva `service_role`).
     - Cria/endurece `admin_listar_admins()`, `admin_definir_banimento()`, `admin_atualizar_precos_item()`, `admin_resolver_alerta_mp()`, `admin_delete_item()`, `admin_delete_user()` (proibindo excluir/banir admins ou a si mesmo) e `admin_delete_avaliacao()`.
  3. **Front-end e Documentação (`AuthContext.tsx`, `admin.ts`, `Admin.tsx`, `DOCUMENTACAO.md`, `README.md`, `modificacao24_11.md`):** carrega `is_admin()` junto do perfil, sincroniza selos **Admin** reais via `admin_listar_admins()`, adiciona botão **Revogar Admin**, oculta "Conversar" na linha do próprio admin, consome auditoria imutável do servidor e atualiza toda a documentação do repositório.
- **Arquivos afetados:** `supabase/migrations/20261126_admin_blindagem.sql`, `supabase/functions/admin-promover-usuario/index.ts`, `src/contexts/AuthContext.tsx`, `src/lib/admin.ts`, `src/lib/__tests__/admin.test.ts`, `src/pages/Admin.tsx`, `DOCUMENTACAO.md`, `README.md`, `modificacao24_11.md`.
- **Status:** ✅ Concluída e publicada

---
---

## Parte 2 — Comparativo de APIs de Pagamento (CPF + Sandbox + Taxas + Mensalidade + Segurança)

O **AlugApp** é um marketplace P2P entre pessoas físicas. Por isso, o comparativo abaixo foca em provedores que permitem **cadastro e operação em produção usando CPF (Pessoa Física)** e oferecem **ambiente Sandbox gratuito** para testes de API e webhooks antes de ir ao ar.

> **Aviso importante sobre valores:** As tarifas abaixo refletem as tabelas públicas padrão consultadas em novembro/2026. Gateways alteram condições promocionais e prazos de liquidação periodicamente — sempre confira a aba *Tarifas / Seus Custos* no painel após criar sua conta.

---

### 1. Tabela Comparativa — Provedores que ACEITAM CPF em Produção + Sandbox

| Critério | **Mercado Pago** | **Asaas** | **Efí Bank (Efí Pro)** | **PagBank (Vendedor CPF)** | **Stripe Brasil** *(com ressalva)* |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Aceita CPF em produção?** | **Sim** (conta pessoal/vendedor PF; limites mensais de volume; ao escalar pode pedir MEI/CNPJ) | **Sim** (onboarding PF/MEI; recursos avançados de CNPJ restritos) | **Sim** (modalidade **Efí Pro** para autônomos sem CNPJ) | **Sim** (exige ativar perfil Vendedor / Para Negócio no CPF) | **Parcial** (aceita CPF para cartão; **Pix em conta PF nova costuma ter restrição/exigir CNPJ**) |
| **Ambiente Sandbox** | **Sim** (completo: Checkout Pro, Bricks/Transparente, cartões e contas de teste) | **Sim** (`sandbox.asaas.com`, grátis, simula Pix, cartão, boleto e webhooks) | **Sim** (homologação robusta e gratuita; API Pix exige certificado mTLS `.p12`) | **Sim** (`sandbox.api.pagseguro.com`) | **Sim** (excelente DX, chaves `sk_test_`, testa sem KYC prévio) |
| **Mensalidade** | **R$ 0** | **R$ 0** | **R$ 0** | **R$ 0** | **R$ 0** *(Stripe Billing cobra +0,7% se usado)* |
| **Taxa Pix (via API)** | **~0,99% a 1,19%** (recebe na hora) | PF: **100 Pix grátis/mês** (chave/QR estático); via cobrança API: **R$ 0,99** (promo 3 meses) / **R$ 1,99 fixo** (padrão) | **~1,19%** por Pix recebido via API | Até **~1,89%** via API comercial (varia por plano) | **1,19%** *(quando habilitado na conta)* |
| **Taxa Cartão Crédito (à vista)** | **~4,98%** (na hora) ou **~3,98%–3,99%** (em 30 dias) | **1,99% + R$ 0,49** (promo 3 meses) / **2,99% + R$ 0,49** (padrão) | A partir de **~3,49%** | **~3,99% a 4,99% + R$ 0,40** (conforme D+30 ou D+14/na hora) | **3,99% + R$ 0,39** (+2% se cartão internacional) |
| **Cartão Parcelado** | Acréscimo por parcela (opção de repassar juros ao locatário) | 2–6x: **2,49%** (promo) / **3,49% + R$ 0,49** (padrão); 7–12x progressivo | Taxa base + percentual de antecipação por parcela | Acréscimo conforme prazo de recebimento e parcelas | Parcelamento no Brasil sujeito a habilitação/taxas por faixa |
| **Taxa Boleto (compensado)** | **~R$ 3,45 a R$ 3,49** | **R$ 0,99** (promo) / **R$ 1,99** (padrão) — emissão/cancelamento grátis | **~R$ 3,45** | Taxa fixa por compensação | **R$ 3,45** |
| **Saque / Transferência** | Pix de saída **gratuito** para conta de mesma titularidade | Pix de saída **gratuito e ilimitado** para conta PF | Pix de saída **gratuito** na conta Efí | Pix de saída **gratuito** na conta PagBank | Repasse automático para conta bancária brasileira do mesmo CPF (sem taxa extra padrão) |
| **Split de Pagamento (Marketplace)** | **Sim** (Mercado Pago Marketplace via OAuth; suporta recebedores CPF com `marketplace_fee`) | **Sim** (nativo via API por valor fixo ou %, suporta subcontas/carteiras PF) | **Sim** (API de split percentual ou fixo para contas CPF/CNPJ) | **Sim** (Split PagBank suporta recebedores CPF) | **Sim** (Stripe Connect, porém exige KYC mais rígido e pode ter tarifa por conta conectada) |
| **Segurança de Webhook** | Assinatura **HMAC SHA-256** (`x-signature`) + consulta server-to-server (`GET /v1/payments/{id}`) | Cabeçalho secreto **`asaas-access-token`** configurável + consulta `GET /payments/{id}` | **mTLS obrigatório** na entrega do webhook Pix (ou validação por chave/IP) + consulta API | Validação via assinatura/chave + consulta `GET /orders/{id}` | Assinatura **HMAC SHA-256** (`Stripe-Signature`) validada com `webhook_secret` + consulta API |
| **Caução / Pré-autorização (cartão)** | **Sim** (captura manual em 2 etapas no cartão) | Limitado / foco em cobrança e assinatura | Foco em cobrança direta | Suporta pré-autorização em APIs selecionadas | **Sim** (captura manual nativa no PaymentIntent) |

---

### 2. Opções Populares que EXIGEM CNPJ em Produção (Atenção!)

Vale conhecer para não perder tempo integrando e depois descobrir na hora de ir ao ar:

| Provedor | Tem Sandbox? | Aceita CPF em Produção? | Taxas Principais | Quando considerar |
| :--- | :--- | :--- | :--- | :--- |
| **AbacatePay** | **Sim** (*Modo Dev* sem burocracia) | **Não — exige CNPJ (MEI/ME)** para produção e saques | Mensalidade **R$ 0** · Pix **R$ 0,80 fixo** · Saque **R$ 0,80** (até 20/mês, depois R$ 2,50) · Cartão sob consulta (~3,5%–5,42% + R$ 0,60) | Se você tiver ou abrir um **MEI** em breve e priorizar Pix barato |
| **Woovi (OpenPix)** | **Sim** | **Focado em PJ (CNPJ)** | Mensalidade **R$ 0** · Pix **~0,80% a 0,85%** (com piso de ~R$ 0,50) | Operações PJ com alto volume de Pix e split avançado |
| **Pagar.me** | **Sim** | **Exige CNPJ** para conta marketplace | Taxas negociadas / tabela PJ + custos de marketplace | Quando o AlugApp estiver formalizado como empresa (LTDA/ME) |

---

### 3. Simulação Prática de Custos por Valor de Aluguel

Quanto seria descontado em taxas padrão (sem considerar promoções temporárias):

#### Cenário A — Pagamento via Pix
| Valor do Aluguel | **Mercado Pago** (~0,99%) | **Asaas** (R$ 1,99 fixo) | **Efí Pro** (1,19%) | **PagBank** (~1,89%) |
| :--- | :---: | :---: | :---: | :---: |
| **R$ 50,00** | **R$ 0,50** *(melhor)* | R$ 1,99 | R$ 0,60 | R$ 0,95 |
| **R$ 150,00** | **R$ 1,49** *(melhor)* | R$ 1,99 | R$ 1,79 | R$ 2,84 |
| **R$ 201,00** | R$ 1,99 | **R$ 1,99** *(empate)* | R$ 2,39 | R$ 3,80 |
| **R$ 300,00** | R$ 2,97 | **R$ 1,99** *(melhor)* | R$ 3,57 | R$ 5,67 |
| **R$ 500,00** | R$ 4,95 | **R$ 1,99** *(melhor)* | R$ 5,95 | R$ 9,45 |

> **Ponto de equilíbrio no Pix:** Até ~**R$ 200**, o **Mercado Pago (0,99%)** cobra menos. Acima de **R$ 201**, o **Asaas (R$ 1,99 fixo)** passa a ser mais econômico (e nos 3 primeiros meses promocionais de R$ 0,99, o Asaas já empata a partir de R$ 100).

#### Cenário B — Pagamento via Cartão de Crédito à Vista
| Valor do Aluguel | **Asaas** (2,99% + R$ 0,49 — D+30/padrão) | **Efí Pro** (~3,49%) | **Mercado Pago** (~3,98% D+30) | **Stripe** (3,99% + R$ 0,39) | **Mercado Pago** (~4,98% na hora) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **R$ 50,00** | R$ 1,99 | **R$ 1,75** *(melhor)* | R$ 1,99 | R$ 2,39 | R$ 2,49 |
| **R$ 150,00** | **R$ 4,98** *(melhor)* | R$ 5,24 | R$ 5,97 | R$ 6,38 | R$ 7,47 |
| **R$ 300,00** | **R$ 9,46** *(melhor)* | R$ 10,47 | R$ 11,94 | R$ 12,36 | R$ 14,94 |

---

### 4. Outras Situações e Cuidados Importantes para o AlugApp

1. **Risco Fiscal no CPF (Split vs. Repasse Manual):**
   - **Nunca receba 100% do aluguel na sua conta CPF** para depois fazer um Pix manual para o locador. Para a Receita Federal, todo o valor recebido seria interpretado como renda sua (risco de Imposto de Renda e malha fina sobre um dinheiro que não é seu).
   - **Solução correta:** Use **Split de Pagamento** (suportado por **Mercado Pago Marketplace** e **Asaas**). Assim, se o aluguel custa R$ 100 e a taxa do AlugApp é 10%, R$ 90 vão direto para a carteira/conta do locador e apenas R$ 10 entram como receita sua.
   - **Escala:** Mesmo com split, contas CPF têm limites operacionais mensais nas instituições de pagamento; se o AlugApp tracionar, vale migrar a conta principal da plataforma para um **MEI/CNPJ**.

2. **Prazo de Liberação e Antecipação:**
   - **Pix:** cai na hora (D+0).
   - **Cartão de crédito:** taxas menores (ex.: 2,99% no Asaas ou 3,98% no Mercado Pago) exigem aguardar ~30 dias (`D+30`, ou pagamento por parcela). Se quiser liberar o dinheiro ao locador na hora, há custo extra de antecipação (~1% a 2%+ ao mês ou taxa de recebimento imediato de ~4,98%).
   - *Sugestão de regra:* Liberar repasse ao locador apenas após confirmação de recebimento ou conclusão do aluguel (reduz drasticamente risco de fraude).

3. **Caução / Garantia contra Danos:**
   - Se no futuro você quiser cobrar caução no cartão (bloquear limite e só cobrar se houver dano), **Mercado Pago** e **Stripe** suportam pré-autorização com captura manual; no Pix não existe bloqueio parcial — seria necessário cobrar e estornar depois.

4. **Chargeback (Contestação no Cartão):**
   - Em aluguel P2P, se o locatário contestar a compra no banco após devolver o item, o gateway exige provas da entrega/uso. As **fotos antes da entrega, de recebimento e de devolução (M5)** servem justamente como evidência contra chargeback.

5. **Custos Extras / "Pegadinhas" para Desligar:**
   - **Asaas:** Por padrão pode enviar notificações de cobrança pagas por SMS/WhatsApp/correio — **desative via API** (`notificationDisabled: true`) para usar apenas as notificações gratuitas do próprio AlugApp e e-mail.
   - **Mercado Pago:** Atenção às duas modalidades — **Checkout Pro** (abre tela do MP, mais rápido de implementar e já trata antifraude/3DS) vs **Checkout Transparente / Bricks** (tudo dentro do app, exige mais cuidado com tokenização).

6. **Complexidade Técnica de Integração (em Edge Functions):**
   - **Mais simples:** **Asaas** (REST JSON direto com `access_token` simples e webhooks com token secreto + double-check GET) e **Mercado Pago** (Checkout Pro/Bricks + OAuth para Marketplace + webhook com assinatura HMAC `x-signature` + double-check GET).
   - **Média/Alta:** **Efí Bank** (API Pix exige autenticação OAuth2 + certificado mTLS `.p12`/`.pem`, que requer configuração extra em Edge Functions/Serverless).

---

### 5. Resumo para Escolha da API

- **Opção 1 — Mercado Pago (Melhor para confiança do usuário e checkout pronto):**
  - *Por quê:* Todo brasileiro já conhece e confia; aceita CPF; Sandbox completo; Checkout Pro/Bricks reduz atrito no cartão e Pix; tem **Mercado Pago Marketplace** para split entre CPFs, webhook com **HMAC SHA-256** e permite pré-autorização no cartão.
  - *Ponto de atenção:* Taxa no cartão à vista (~3,98%–4,98%) é maior que a do Asaas, e o split exige que cada locador autorize a conta Mercado Pago dele via OAuth (um clique).

- **Opção 2 — Asaas (Melhor equilíbrio de taxas para cartão/Pix alto e API mais limpa):**
  - *Por quê:* Sem mensalidade; aceita CPF; Sandbox excelente; **menor taxa no cartão à vista (2,99% + R$ 0,49)**; **Pix fixo de R$ 1,99** (ótimo para aluguéis acima de R$ 200); **API de Split muito simples** para repassar ao locador e Pix de saída grátis.
  - *Ponto de atenção:* Para aluguéis baratos (< R$ 100) via Pix, a taxa fixa de R$ 1,99 pesa mais percentualmente que os ~0,99% do Mercado Pago (após os 3 meses promocionais de R$ 0,99). Lembrar de desativar cobranças pagas de SMS/WhatsApp na API.

- **Opção 3 — Efí Bank (Efí Pro) (Boa alternativa focada em Pix):**
  - *Por quê:* Sem mensalidade, aceita CPF, Sandbox sólido, Pix de 1,19% e cartão a partir de 3,49%.
  - *Ponto de atenção:* Exige certificado mTLS na API Pix (um pouco mais trabalhoso em ambiente Serverless/Edge).

---

## Resumo Final das Entregas e Verificações (26/11/2026)

- **Migrations SQL (`supabase/migrations/`):**
  1. `20261125_fluxo_aluguel_blindagem.sql` (regras M1–M11 server-side)
  2. `20261125_mercadopago_pagamentos.sql` (estrutura M12, Orders, fila, idempotência, `cartao_ultimos4`, RPCs)
  3. `20261125_notificacoes_plataforma.sql` (tabela `notificacoes_app` + triggers + Realtime)
  4. `20261125_chat_mensagens_blindagem.sql` (`criado_em := now()`, imutabilidade de `mensagem`, índice cronológico)
  5. `20261126_admin_blindagem.sql` (`admin_listar_admins`, `admin_definir_banimento`, `admin_atualizar_precos_item`, `admin_resolver_alerta_mp`, `admin_audit_logs`)
- **Edge Functions ativas (`supabase/functions/`):**
  - `mp-criar-pagamento`, `mp-webhook-ingest`, `mp-webhook-worker`, `mp-reconcile`, `mp-estornar-pagamento`, `admin-promover-usuario`.
- **Verificações executadas:**
  - `CI=true npm test -- --watchAll=false`: **12/12 suítes** e **56/56 testes** passando.
  - `npm run build` + auditoria de segredos (`BUILD_SECRET_AUDIT_CLEAN`): build limpo sem exposição de tokens, secrets ou hashes no bundle do navegador.
  - Documentação sincronizada em `DOCUMENTACAO.md`, `README.md` e `modificacao24_11.md`, **sem `git commit` / `git push`**.

---
---

## Parte 3 — Plano de Integração com o Commit `52045b3` (PR #29 — Canal Direto de Moderação)

> **Status:** ✅ **Concluída** — integração executada localmente em cima de `52045b3` (incluindo o aprimoramento opcional Zero Trust + data/hora em `ModeracaoChat.tsx` e `public.mensagem_moderacao`), sem `git commit` ou `git push`.

### 1. Diagnóstico do Commit `52045b3` (PR #29 — Pedro Emílio Gêa, 25/11/2026)

- **Commit:** `52045b3e100d831c493fe380ff9b8ec15a7560d4` (`Merge pull request #29 from AlugApp/issue-96-canal-moderacao`, contendo `e4d6f7a` — issue `#96` / `#98`).
- **Posição no histórico:** está apenas **1 PR à frente** do `HEAD` local atual (`386034e`), sem colidir com o núcleo de pagamentos, notificações ou painel admin.
- **Arquivos alterados no PR #29 (4 arquivos):**
  1. `supabase/migrations/20261126_mensagem_moderacao.sql` *(novo — 77 linhas)*: cria a tabela dedicada `public.mensagem_moderacao` (`idmensagem`, `idusuario`, `idremetente`, `conteudo`, `criado_em`) com RLS (usuário comum vê e escreve apenas no próprio canal; administradores leem, escrevem e removem em qualquer canal) e habilitação no Realtime.
  2. `src/pages/ModeracaoChat.tsx` *(novo — 196 linhas)*: componente de conversa dedicado entre usuário e moderação do AlugApp, consumindo `public.mensagem_moderacao`.
  3. `src/pages/Chat.tsx` *(modificado)*: carrega a lista `canaisModeracao` no topo da tela de conversas, abre `<ModeracaoChat />` quando `sessionStorage` contém `open_chat_user_id` (acionado pelo botão **"Conversar"** do `Admin.tsx`) e remove o antigo bypass `|| isAdmin` dos chats de aluguel comuns (`canChat = chatAtivo`).
  4. `DOCUMENTACAO.md` *(modificado — +11 linhas)*: adiciona a tabela `mensagem_moderacao` na seção 3.1.

---

### 2. Mapa de Conflitos e Compatibilidade (o que colide vs. o que não colide)

| Arquivo / Camada | Situação no Merge | Impacto / Estratégia |
| :--- | :--- | :--- |
| `src/pages/ModeracaoChat.tsx` | **Sem conflito** (novo no PR #29) | Entra limpo no repositório; preserva integralmente o componente criado pelo Pedro. |
| `supabase/migrations/20261126_mensagem_moderacao.sql` | **Sem conflito** (novo no PR #29) | Nome distinto da nossa `20261126_admin_blindagem.sql`; entra limpo. |
| Demais **25+ arquivos locais** (`Admin.tsx`, `admin.ts`, `AuthContext.tsx`, `App.tsx`, `Perfil.tsx`, `DetalhesItem.tsx`, `Home.tsx`, `Dashboard.tsx`, `pagamentos.ts`, `notificacoes.ts`, `chatMensagens.ts`, `aluguel.ts`, `NotificacoesBell.tsx`, todas as **6 Edge Functions** e as **5 migrations**) | **Sem conflito** | Nenhum foi tocado no PR #29; preservados 100% intactos. |
| `src/pages/Chat.tsx` | **Conflito esperado (mesclagem manual controlada)** | O PR #29 trocou o bloco de canal de moderação via `solicitacao_aluguel` para `<ModeracaoChat />`; nós alteramos o mesmo arquivo para `eh_moderacao`, pagamentos/estornos M12, M4–M8, M11, M13 e chat cronológico M15. |
| `DOCUMENTACAO.md` | **Conflito esperado (mesclagem manual controlada)** | Ambos atualizamos a seção de tabelas (`mensagem_moderacao` vs. documentação completa M1–M16). |

---

### 3. Decisão Arquitetural Recomendada (Manter 100% do trabalho dos dois)

1. **Adotar `public.mensagem_moderacao` + `src/pages/ModeracaoChat.tsx` como canal oficial de moderação:**
   - Isola definitivamente as conversas administrativas em tabela própria (arquitetura ainda mais limpa que `eh_moderacao = true` em `solicitacao_aluguel`).
   - Preserva integralmente o trabalho do Pedro e mantém o fluxo **"Conversar"** do `Admin.tsx` funcionando sem alterações no contrato de `sessionStorage` (`open_chat_user_id` / `open_chat_user_name`).
2. **Preservar `eh_moderacao` apenas por compatibilidade retroativa (sem operação destrutiva):**
   - Manter a coluna/filtros `eh_moderacao` em `20261125_fluxo_aluguel_blindagem.sql`, `20261125_mercadopago_pagamentos.sql`, `Dashboard.tsx` e `Admin.tsx` para que eventuais linhas legadas jamais quebrem o sistema ou poluam KPIs (sem nenhum `DROP COLUMN`).
3. **Mesclar `src/pages/Chat.tsx` unindo os dois conjuntos de entregas:**
   - **Manter 100% do que construímos:** criação de pagamento Checkout Pro + estorno oficial (M12), banner de confirmação de estorno (M13), hierarquia cronológica por dia e horário explícito de envio (`chatMensagens.ts` — M15), observações persistidas (M4), devolução em duas etapas (M5), trava de estados (M6/M7), Realtime de solicitações (M8) e avaliação pós-aluguel (M11).
   - **Incorporar 100% do PR #29:** `loadModeracao()`, seção **"Canais de moderação"** no topo da lista de conversas, abertura direta de `<ModeracaoChat />` via `open_chat_user_id` (substituindo a criação de `solicitacao_aluguel` de moderação) e `canChat = chatAtivo`.
4. **Aprimoramento Zero Trust opcional em `ModeracaoChat.tsx` e `mensagem_moderacao` (sem alterar a migration original do Pedro):**
   - **Front-end (`src/pages/ModeracaoChat.tsx`):** reutilizar `agruparMensagensPorDia`, `formatarDataHoraEnvio` e `formatarDataHoraCompleta` de `src/lib/chatMensagens.ts` para aplicar o mesmo padrão de separadores diários (`Hoje`, `Ontem`) e horário explícito (`Enviada Hoje às HH:MM`).
   - **Server-Side (`supabase/migrations/20261126_admin_blindagem.sql`):** adicionar bloco idempotente condicional (`if to_regclass('public.mensagem_moderacao') is not null`) para forçar `criado_em := now()` pelo relógio do servidor, aplicar `public.censurar_texto` (`*`) no `BEFORE INSERT` e bloquear `UPDATE` na tabela, mantendo `20261126_mensagem_moderacao.sql` intacta como enviada no PR #29.
   - **Exclusão de usuário (`admin_delete_user`):** como `mensagem_moderacao` já possui `ON DELETE CASCADE` em `idusuario` e `idremetente`, o cascade ao excluir usuário no `Admin.tsx` funcionará automaticamente.
5. **Unificar `DOCUMENTACAO.md` e `README.md`:**
   - Adicionar a seção da tabela `mensagem_moderacao`, o arquivo `src/pages/ModeracaoChat.tsx` e a migration `20261126_mensagem_moderacao.sql` na documentação já atualizada das entregas `M1`–`M16`.

---

### 4. Passo a Passo Seguro de Execução (somente após aprovação)

1. **Sincronizar base Git preservando histórico linear do PR #29:**
   - Salvar todo o trabalho local não commitado em snapshot temporário:
     `git stash push -u -m "local-m1-m16"`
   - Avançar `main` localmente com fast-forward para incluir o commit `52045b3` sem criar commit de merge artificial nem exigir `force-push`:
     `git merge --ff-only origin/main`
   - Restaurar todas as alterações locais por cima do `52045b3`:
     `git stash pop`
   *(Observação: nenhum `git commit` ou `git push` será executado automaticamente.)*
2. **Resolver os 2 únicos conflitos previstos (`src/pages/Chat.tsx` e `DOCUMENTACAO.md`):**
   - Unir `<ModeracaoChat />` + `canaisModeracao` + fluxo completo `M4`–`M15` em `src/pages/Chat.tsx`.
   - Unir documentação de `mensagem_moderacao` / `ModeracaoChat.tsx` dentro de `DOCUMENTACAO.md` (e atualizar referência em `README.md`).
3. **Aplicar os aprimoramentos Zero Trust em `ModeracaoChat.tsx` e `20261126_admin_blindagem.sql`** *(caso aprovado no item 5 abaixo)*.
4. **Ordem de execução SQL no Supabase SQL Editor:**
   - Executar primeiro `supabase/migrations/20261126_mensagem_moderacao.sql` (PR #29).
   - Executar em seguida `supabase/migrations/20261126_admin_blindagem.sql` (nossa migration administrativa — ambas idempotentes).
5. **Validação final completa após o merge local:**
   - Rodar `CI=true npm test -- --watchAll=false` (todos os testes passando).
   - Rodar `npm run build` (build sem erros de TypeScript).
   - Executar auditoria de segredos em `build/` (`BUILD_SECRET_AUDIT_CLEAN`).
   - Conferir `git status` e `git diff --stat` para você revisar e commitar quando desejar.

---

### 5. Checklist de Execução Concluída

- [x] Repositório sincronizado localmente com `origin/main` (`52045b3`) via fast-forward + restauração completa das entregas `M1`–`M16`.
- [x] Conflitos em `src/pages/Chat.tsx` e `DOCUMENTACAO.md` resolvidos preservando 100% do PR #29 (`ModeracaoChat.tsx` + `mensagem_moderacao`) e das melhorias locais.
- [x] Aplicada **blindagem Zero Trust + exibição cronológica (`chatMensagens.ts`)** em `ModeracaoChat.tsx` e `supabase/migrations/20261126_admin_blindagem.sql` (sem modificar `20261126_mensagem_moderacao.sql`).
- [x] Testes (`CI=true npm test`), build (`npm run build`) e auditoria de segredos (`BUILD_SECRET_AUDIT_CLEAN`) validados após a integração.
