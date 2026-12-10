# AlugApp — Documentação Técnica

> Última atualização: 10/12/2026  
> Plataforma: React 19 + TypeScript + TailwindCSS + Supabase (PostgreSQL + Auth + Storage + Realtime + Edge Functions) + Mercado Pago (API de Orders)

---

## 1. Visão Geral

O **AlugApp** é uma plataforma web de **aluguel de itens entre pessoas** (peer-to-peer). Qualquer usuário pode ser ao mesmo tempo **locador** (quem disponibiliza o item) e **locatário** (quem aluga). O sistema combina **React (TypeScript)** no front-end com uma arquitetura **Zero Trust** no back-end via **Supabase** (PostgreSQL com RLS/Triggers/RPCs, Auth, Storage, Realtime e Edge Functions em Deno) e **Mercado Pago** (Checkout Pro via API de Orders `/v1/orders`).

### Tecnologias principais

| Camada | Tecnologia |
|--------|-----------|
| Framework UI | React 19 + TypeScript |
| Estilização | TailwindCSS 3 |
| Back-end / BaaS | Supabase (PostgreSQL + Auth + Storage + Realtime + Edge Functions Deno) |
| Pagamentos | Mercado Pago Checkout Pro — API de Orders (`/v1/orders`) + Webhooks 2 Zonas + Estornos |
| Conformidade / Segurança | Zero Trust no navegador, PCI-DSS (apenas 4 últimos dígitos), HMAC SHA-256 + anti-replay |
| Testes Automatizados | Jest + Testing Library (unitários e contratos server-side) |
| Ícones | Lucide React + React Icons |
| Criptografia | CryptoJS (AES + SHA-256 para CPF) |
| Roteamento | Navegação por estado (`AppMode`) — sem React Router |
| Deploy | Vercel (Front-end) + Supabase Cloud (Banco e Edge Functions) |
| API externa | ViaCEP (auto-preenchimento de endereço) + Nominatim (geocodificação) |
| Validação de e-mail | Disify API |

---

## 2. Estrutura de Pastas

```
src/
├── App.tsx                       # Roteador principal por estado + MFA + Toasts globais Realtime
├── index.tsx                     # Entry point React
├── types.ts                      # Tipos globais (mínimo)
├── components/
│   ├── BotaoFavorito.tsx         # Coração de favoritar (cards do Início, tela do item e Favoritos) (#191)
│   ├── BottomNav.tsx             # Barra de navegação inferior fixa (badge pendentes locador/locatário)
│   ├── ConfigNotificacoes.tsx    # Tela Notificações aberta pelo Perfil: liga/desliga por tipo e aviso do navegador (#202)
│   ├── Cabecalho.tsx             # Cabeçalho padrão: logo e nome levam ao Início; ações da tela à direita (#189)
│   ├── DialogoHost.tsx           # Janelas de confirmação e aviso do app (montado em index.tsx)
│   ├── FormAnuncio.tsx           # Peças do Anunciar e do Editar: valor da diária, cartões de desconto, contador e calendário de indisponibilidade (#197)
│   ├── HistoricoPecas.tsx        # Peças comuns aos dois históricos: barra de título, seletor de papel, KPIs e filtros (#190)
│   ├── PerfilPublico.tsx         # Perfil público por cima do Chat ou da tela do item: foto, nome, tempo no AlugApp, nota, avaliações e anúncios ativos (#200)
│   └── NotificacoesBell.tsx      # Sino com histórico persistente e Realtime (notificacoes_app)
├── contexts/
│   ├── AuthContext.tsx           # Sessão, perfil, isAdmin (RPC no banco), is_banned, signOut
│   ├── FavoritosContext.tsx      # Favoritos do usuário: troca otimista e aviso "Salvo nos Favoritos" / "Desfazer" (#191)
│   ├── NavegacaoContext.tsx      # Atalhos de navegação (Início e Favoritos) usados pelo cabeçalho e pelos avisos
│   └── PreferenciasNotificacaoContext.tsx # Escolha de avisos do usuário, lida pelo App e alterada no Perfil (#202)
├── lib/
│   ├── supabaseClient.ts         # Instância única do cliente Supabase
│   ├── admin.ts                  # Funções de moderação, RBAC, Edge Function e auditoria server-side
│   ├── aluguel.ts                # Validação estrita de datas (M1), cálculo M2 e estados M5/M6/M12
│   ├── anuncios.ts               # Exclusão lógica de anúncio (excluido_em) e validade de 1 ano com renovação (expira_em, #198)
│   ├── censura.ts                # Lista de palavras censuradas e substituição por '*' único (M3)
│   ├── chatMensagens.ts          # Ordenação cronológica determinística e formatação de datas/horas
│   ├── conversas.ts              # Conversa antes do aluguel: abrir pelo item, destino da mensagem, agrupamento por pessoa
│   ├── conversaPreferencia.ts    # Apagar e silenciar conversa no Chat: preferências por pessoa, o que aparece depois de apagar (#199)
│   ├── crypto.ts                 # encrypt / decrypt / hashCPF
│   ├── deepLink.ts               # Tratamento de deep links OAuth/recuperação (Android/Capacitor)
│   ├── dialogo.ts                # confirmar() e avisar(): janelas do app no lugar de window.confirm/alert
│   ├── geocoding.ts              # Geocodificação de endereços (Nominatim)
│   ├── notificacoes.ts           # Mapeamento visual e helpers das notificações persistentes
│   ├── preferenciasNotificacao.ts # Tipos de aviso, escolha na conta (com cópia no aparelho) e aviso do navegador (#202)
│   ├── dashboard.ts              # Dashboard: períodos (mês, ano, intervalo, tudo), filtros dinâmicos, indicadores só com pagamento aprovado, série e rankings
│   ├── historico.ts              # Histórico: filtros por papel e situação, resumos e motivos de recusa do MP
│   ├── perfilPublico.ts          # Perfil público: leitura da view perfil_publico, anúncios ativos e "há quanto tempo no AlugApp" (#200)
│   ├── favoritos.ts              # Favoritos: leitura e gravação, filtros, ordem pelo último salvo e preço menor (#191)
│   ├── limites.ts                # Limites dos campos (#197): tamanho dos textos, faixa de valores e desconto, filtro de preço e regra dos dias livres
│   ├── pagamentos.ts             # Helpers Mercado Pago (Orders, PCI-DSS ultimos4, invocação Edge)
│   ├── validacoes.ts             # Validações de CPF, CEP, telefone e senha
│   └── __tests__/                # Suíte de testes Jest por módulo (admin, aluguel, censura, etc.)
└── pages/
    ├── Login.tsx                 # Login e-mail + OAuth Google
    ├── Cadastro.tsx              # Cadastro completo com validações e RPC segura
    ├── CompletarPerfil.tsx       # Complemento de perfil pós-OAuth
    ├── RecuperarSenha.tsx        # Envio de e-mail de reset
    ├── RedefinirSenha.tsx        # Formulário de nova senha (link do e-mail)
    ├── Home.tsx                  # Listagem pública de itens + filtros + NotificacoesBell
    ├── DetalhesItem.tsx          # Página do item + Conversar com o anunciante + solicitação de aluguel com reserva ativa
    ├── CadastrarItem.tsx         # Formulário de criação de anúncio
    ├── EditarItem.tsx            # Formulário de edição de anúncio
    ├── MeusAnuncios.tsx          # Listagem dos anúncios do usuário logado
    ├── Perfil.tsx                # Perfil: dados, Pagamentos MP, Segurança/MFA e atalhos (históricos, Admin)
    ├── Historico.tsx             # Histórico de aluguéis (itens que aluguei / meus itens alugados)
    ├── HistoricoPagamentos.tsx   # Histórico de pagamentos (pagamentos que fiz / pagamentos recebidos) (#190)
    ├── Favoritos.tsx             # Anúncios salvos (último salvo primeiro): categoria, busca e preço menor (#191)
    ├── EditarPerfil.tsx          # Edição de dados pessoais e endereço
    ├── Dashboard.tsx             # Indicadores, gráfico, rankings e resumo anual com filtros (locador / locatário)
    ├── Chat.tsx                  # Chat: conversas antes do aluguel, solicitações, pagamentos, estornos, vistoria e avaliação
    ├── ModeracaoChat.tsx         # Canal Direto de Moderação (tabela dedicada mensagem_moderacao)
    └── Admin.tsx                 # Painel Administrativo Zero Trust (anúncios, usuários, aluguéis, alertas MP, auditoria)

supabase/
├── functions/
│   ├── _shared/mp.ts                 # CORS, HMAC SHA-256, timeout, normalização Orders API e RPC bridge
│   ├── admin-promover-usuario/       # Promoção/revogação de admin validada por Secret no servidor
│   ├── mp-criar-pagamento/           # Criação server-side da Order (/v1/orders) no Checkout Pro
│   ├── mp-retorno-checkout/          # Redirect 303 Zero Trust (descarta parâmetros MP na URL de retorno)
│   ├── mp-webhook-ingest/            # Zona 1: validação HMAC SHA-256 + fila mp_webhook_queue
│   ├── mp-webhook-worker/            # Zona 2: SKIP LOCKED + double-check GET + mp_processar_pagamento_server
│   ├── mp-reconcile/                 # Reconciliação periódica + expiração de pagamentos vencidos
│   └── mp-estornar-pagamento/        # Estorno oficial server-side (POST /v1/orders/{id}/refund)
└── migrations/
    ├── 20261112_rls_seguranca.sql              # RLS, perfil_publico, admins e proteção básica
    ├── 20261125_fluxo_aluguel_blindagem.sql    # Regras M1–M11 server-side
    ├── 20261125_mercadopago_pagamentos.sql     # Tabelas/RPCs M12 (Orders, fila, idempotência, alertas)
    ├── 20261125_notificacoes_plataforma.sql    # public.notificacoes_app + triggers automáticos
    ├── 20261125_chat_mensagens_blindagem.sql   # Timestamp servidor + imutabilidade + índice cronológico
    ├── 20261126_mensagem_moderacao.sql         # Canal Direto de Moderação dedicado (#96)
    ├── 20261126_admin_blindagem.sql            # RPCs de admin, banimento server-side, admin_audit_logs e blindagem moderação
    ├── 20261205_conversa_antes_do_aluguel.sql  # conversa_item + mensagem_conversa, RPC abrir_conversa_item e fechamento automático (#184)
    ├── 20261206_gatilhos_security_invoker.sql  # Religa as regras do aluguel e do chat que não rodavam por security definer (#187)
    ├── 20261207_favoritos.sql                  # Tabela favorito, RLS, totais sem nomes e aviso de preço menor (#191)
    ├── 20261208_limites_campos.sql             # Limites de texto e de valores no anúncio, avaliação, pedido e perfil (#197)
    ├── 20261209_anuncio_validade.sql           # item.expira_em: anúncio vale 1 ano, renovação e pedido só dentro da validade (#198)
    ├── 20261210_conversa_apagar_silenciar.sql  # conversa_preferencia: apagar e silenciar conversa sem apagar mensagens (#199)
    ├── 20261211_perfil_publico_membro_desde.sql # perfil_publico ganha o mês de entrada no AlugApp (#200)
    ├── 20261212_notificacao_preferencia.sql    # notificacao_preferencia: quais avisos cada pessoa quer receber (#202)
    ├── 20261213_varredura_seguranca.sql        # Varredura de segurança: e-mail do perfil, banido, visitante, CPF, fotos, Storage e alerta de pagamento (#205)
    └── 20261214_storage_listagem.sql           # Storage: cada pessoa só lista os próprios arquivos; fotos seguem abrindo pelo endereço público (#205)
```

---

## 3. Banco de Dados Supabase

### 3.1 Tabelas

#### `users` — Perfil do usuário
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `id` | bigint PK | ID interno (serial) |
| `auth_id` | uuid UNIQUE | ID do Supabase Auth |
| `fullName` | text | Nome completo |
| `email` | text UNIQUE | E-mail |
| `cpf` | text UNIQUE | CPF criptografado (AES) |
| `phone` | text UNIQUE | Telefone mascarado |
| `gender` | text | `male` / `female` / `other` |
| `birthDate` | date | Data de nascimento |
| `cep`, `rua`, `numero`, `complemento`, `bairro`, `cidade`, `estado` | text | Endereço |
| `avatar_url` | text | URL do avatar |
| `is_banned` | boolean | Suspensão controlada **exclusivamente no servidor** via `admin_definir_banimento` (protegida contra autoalteração em `fn_users_protege_colunas`) |

> **View `perfil_publico` (#200):** o que qualquer pessoa vê de outra: `id`, `auth_id`, `fullName`, `avatar_url` e `membro_desde` (primeiro dia do mês de entrada, nunca a data exata; migration `20261211_perfil_publico_membro_desde.sql`). Roda com os privilégios do dono (`security_invoker = false`) e não expõe e-mail, telefone, CPF nem endereço.

#### `admins` e `admin_audit_logs` — Governança e Auditoria Administrativa
| Tabela | Colunas principais | Regras de acesso |
|--------|--------------------|------------------|
| `admins` | `email` (PK lowercase), `criado_em` | Sem acesso direto para `anon`/`authenticated`; leitura via `is_admin()` e `admin_listar_admins()`, escrita via Edge Function `admin-promover-usuario` (`service_role`) |
| `admin_audit_logs` | `id`, `criado_em`, `admin_email`, `acao`, `alvo`, `detalhes` | Tabela **imutável**; `SELECT` apenas para admins (`is_admin()`), `INSERT` exclusivo por funções `SECURITY DEFINER` e Edge Function (`service_role`) |

#### `categoria` — Categorias de itens
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `idcategoria` | int PK | ID da categoria |
| `nome_categoria` | text | Nome exibido |

#### `item` — Anúncios de itens
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `iditem` | int PK | ID do item |
| `idlocador` | uuid | `auth_id` do dono (FK → auth.users) |
| `idcategoria` | int | FK → categoria |
| `nome` | text | Título |
| `descricao` | text | Descrição (pode conter prefixo `[subtipo]`) |
| `estado` | text | `Novo` / `Seminovo` / `Usado` |
| `valor_aluguel_diario` | numeric | Preço por dia |
| `valor_aluguel_semana` | numeric | Preço semanal (com desconto) |
| `valor_aluguel_mensal` | numeric | Preço mensal (com desconto) |
| `desconto_percentual` | numeric | Desconto promocional (0–99%, gerenciado também no Painel Admin) |
| `adicionais` | text[] | Ex: `["Entrega incluída"]` |
| `datas_indisponiveis` | jsonb / text[] | Ex: `["2026-11-30", "REC:0"]` |
| `disponivel` | boolean | `TRUE` = disponível, `FALSE` = aluguel ativo (gerenciado por trigger `trg_atualiza_disponivel`) ou anúncio removido |
| `excluido_em` | timestamptz | Quando o anunciante excluiu o anúncio. `NULL` = anúncio ativo. O item fica no banco para manter o histórico |
| `expira_em` | timestamptz | Até quando o anúncio vale (#198). Novo: 1 ano; renovar pelo app põe agora + 1 ano (`trg_item_validade`). Expirado sai do Início e não aceita pedido |
| `latitude` / `longitude` | float8 | Coordenadas do locador |
| `created_at` | timestamptz | Data de criação |

> **Limites (#197):** título até 60 caracteres e descrição até 500 (600 no banco, por causa do prefixo `[subtipo]`); diária maior que R$ 0,00 e menor que R$ 1.000.000; semanal e mensal sem negativos e até 7 e 30 diárias; desconto de 0 a 99; não pode bloquear os 7 dias da semana. O banco confere pelo gatilho `trg_item_limites`. A regra de "pelo menos um dia livre por mês" é conferida na tela (`verificarIndisponibilidade` em `lib/limites.ts`).

> **Sentinelas de indisponibilidade recorrente:** strings no formato `"REC:<dia_da_semana>"` (0=Domingo a 6=Sábado), validadas tanto no front-end quanto pela sobrecarga `periodo_contem_indisponivel(jsonb/text[], date, date)` no PostgreSQL.

#### `fotoitem` — Fotos dos itens
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `idfotoitem` | int PK | ID da foto |
| `iditem` | int | FK → item |
| `url_foto` | text | URL pública no Supabase Storage (bucket `items`) |
| `ordem_exibicao` | int | Ordem da exibição (1 = capa) |

#### `solicitacao_aluguel` — Solicitações de aluguel
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `idsolicitacao` | int PK | ID da solicitação |
| `iditem` | int (nullable para moderação) | FK → item (`eh_moderacao = true` permite `NULL`) |
| `idlocador` / `idlocatario` | bigint | FK → users.id |
| `data_inicio_prevista` / `data_fim_prevista` | date | Período solicitado (validado contra passado, >365d, bloqueios e sobreposições) |
| `valor_total_previsto` | numeric | **Recalculado obrigatoriamente no servidor** (`calcular_valor_aluguel`, blocos 30d + 7d + diárias) |
| `status` | text | Ciclo de vida completo (ver tabela abaixo) |
| `observacoes` | text | Observações persistidas e censuradas (`*`) |
| `eh_moderacao` | boolean | `true` identifica canal direto admin ↔ usuário sem item real |
| `codigo_referencia` | uuid UNIQUE | `external_reference` enviada ao Mercado Pago |
| `pagamento_expira_em` | timestamptz | Prazo limite de 24h após aceite para conclusão do pagamento |
| `foto_antes_url` / `foto_recebimento_url` / `foto_devolucao_url` | text | Evidências fotográficas das etapas de entrega e devolução |

**Ciclo de vida do status (`solicitacao_aluguel.status`):**

| Status | Quem age | Transição / Regra server-side |
|--------|----------|-------------------------------|
| `pendente` | Locador | Aceitar → `aguardando_pagamento` (trava concorrência com `pg_advisory_xact_lock`, rejeita pendentes conflitantes, define janela de 24h) / Rejeitar → `rejeitado` |
| `pendente` | Locatário | Cancelar → `cancelado` |
| `aguardando_pagamento` | Servidor MP | Webhook Zona 2 / reconciliação confirma pagamento → `aprovado` (**bloqueado no cliente via trigger!**) |
| `aguardando_pagamento` | Participante / Cron | Cancelamento pré-pagamento ou expiração → `cancelado` |
| `aprovado` | Locador / Participante | Locador fotografa estado antes da entrega → `aguardando_entrega`; cancelamento usa `mp-estornar-pagamento` (estorno oficial) |
| `aguardando_entrega` | Locatário / Participante | Confirma recebimento com foto → `em_andamento`; estorno oficial pré-entrega permitido → `cancelado` |
| `em_andamento` | Locatário | Informa devolução (com foto opcional) → `aguardando_devolucao` |
| `aguardando_devolucao` | Locador | Confirma devolução após vistoria → `concluido` |
| `rejeitado` / `cancelado` / `concluido` | — | Estado terminal |

> O trigger `trg_atualiza_disponivel` define `item.disponivel = FALSE` durante `aprovado`, `aguardando_entrega`, `em_andamento` e `aguardando_devolucao`, e volta para `TRUE` em `concluido`, `cancelado` e `rejeitado`.

#### `transacao_aluguel` e `pagamento` — Financeiro (M12 — Somente leitura no cliente)
| Tabela | Principais colunas | Observação Zero Trust |
|--------|--------------------|-----------------------|
| `transacao_aluguel` | `idsolicitacao`, `external_reference`, `valor_esperado_centavos`, `valor_pago_centavos`, `valor_reembolsado_centavos`, `mp_payment_id_aprovado`, `status_pagamento` | `INSERT`/`UPDATE`/`DELETE` revogados para `anon`/`authenticated`; escrita exclusiva de `service_role` |
| `pagamento` | `idtransacao`, `idsolicitacao`, `idlocatario`, `mp_payment_id`, `mp_preference_id`, `idempotency_key`, `status_mp`, `status_detail`, `valor_centavos`, `valor_reembolsado_centavos`, `metodo_pagamento`, `tipo_pagamento`, `cartao_ultimos4` (`^[0-9]{4}$`), `pago_em`, `atualizado_em` | Armazena apenas os **4 últimos dígitos** do cartão (PCI-DSS); histórico visível ao locador e locatário via RLS |

#### `mp_webhook_queue`, `webhook_eventos` e `mp_alertas` — Infraestrutura de Webhooks
| Tabela | Função | Acesso |
|--------|--------|--------|
| `mp_webhook_queue` | Zona 1: fila durável de notificações com `tentativas`, `max_tentativas` e `proxima_tentativa_em` (status: `pendente`, `processando`, `processado`, `dlq`) | Exclusivo `service_role` |
| `webhook_eventos` | Tabela de idempotência `(provider, event_key)` no formato `payment_id:status:refunded_centavos` | Exclusivo `service_role` |
| `mp_alertas` | Alertas críticos (ex.: divergência de valor, pagamento duplicado, disputa/chargeback, DLQ) | Visível e resolúvel apenas para administradores |

#### `notificacoes_app` — Notificações Persistentes na Plataforma
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `id` | bigserial PK | ID da notificação |
| `idusuario` | bigint FK → users.id | Destinatário |
| `idsolicitacao` | integer | Referência à solicitação (opcional) |
| `tipo` | text | `solicitacao_nova`, `solicitacao_aceita`, `pagamento_aprovado`, `estorno_confirmado`, `estorno_parcial`, `pagamento_em_disputa`, `pagamento_expirado`, `entrega_pronta`, `entrega_confirmada`, `devolucao_informada`, `aluguel_concluido`, `aluguel_cancelado`, `conversa_nova`, `favorito_preco`, etc. |
| `titulo` / `mensagem` | text | Texto formatado no servidor (inclui valor em BRL quando aplicável) |
| `mp_payment_id` / `valor_centavos` | text / bigint | Metadados financeiros |
| `lida` | boolean | Única coluna atualizável pelo próprio usuário (`fn_notificacoes_app_protege_colunas`) |
| `criado_em` | timestamptz | Carimbo de data/hora do servidor |

#### `mensagem` — Mensagens do chat (Imutáveis e Cronológicas)
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `idmensagem` | serial PK | ID sequencial |
| `idsolicitacao` | int FK → solicitacao_aluguel | Solicitação vinculada |
| `idremetente` | int FK → users.id | Validado pelo servidor (`meu_usuario_id()`) |
| `conteudo` | text | Censurado com `*` único no servidor (1 a 2000 chars) |
| `criado_em` | timestamptz | **Forçado no servidor (`now()`)** no `INSERT` + índice `(idsolicitacao, criado_em, idmensagem)` |

> `UPDATE` em `public.mensagem` é revogado de `anon`/`authenticated` e bloqueado pelo trigger `trg_mensagem_bloqueia_update`.

#### `mensagem_moderacao` — Canal Direto de Moderação (#96 + Blindagem Zero Trust)
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `idmensagem` | bigint PK | ID da mensagem |
| `idusuario` | bigint | FK → users.id (dono do canal) |
| `idremetente` | bigint | FK → users.id (quem enviou: o próprio usuário ou um admin) |
| `conteudo` | text | Texto (1 a 2000 caracteres, censurado com `*` no cliente e servidor) |
| `criado_em` | timestamptz | Carimbo oficial do servidor (`now()`) + índice `(idusuario, criado_em, idmensagem)` |

> Aberto pelo painel Admin → "Conversar" (`ModeracaoChat.tsx`). Não cria solicitação de aluguel. O usuário vê e responde só no próprio canal; admins veem e escrevem em todos. `UPDATE` é bloqueado pelo servidor (`trg_mensagem_moderacao_bloqueia_update`).

#### `conversa_item` — Conversa antes do aluguel (#184)
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `idconversa` | bigint PK | ID da conversa |
| `iditem` | int FK → item | Anúncio sobre o qual a conversa foi aberta |
| `idinteressado` | bigint FK → users.id | Quem abriu a conversa pela tela do item |
| `idlocador` | bigint FK → users.id | Anunciante (diferente do interessado) |
| `criado_em` | timestamptz | Abertura da conversa |
| `encerrada_em` | timestamptz | Preenchida quando a conversa fecha; `null` = aberta |

> No máximo uma conversa aberta por item e interessado (índice único parcial `conversa_item_aberta_uidx`). A conversa só é criada pela RPC `abrir_conversa_item(p_iditem)` (exige login, conta não suspensa, anúncio ativo e que não seja do próprio usuário; reaproveita a conversa aberta). Fecha sozinha quando o aluguel daquele item entre as duas pessoas chega a `concluido` (depois da devolução; `trg_conversa_fecha_aluguel_concluido`) ou quando o anúncio é excluído (`trg_conversa_fecha_anuncio_removido`). Fechada, continua visível e não aceita mensagem nova. Fica fora de `solicitacao_aluguel`, então não entra no Dashboard, no Histórico nem na disponibilidade do item.

#### `mensagem_conversa` — Mensagens da conversa antes do aluguel (#184)
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `idmensagem` | bigint PK | ID da mensagem |
| `idconversa` | bigint FK → conversa_item | Conversa vinculada |
| `idremetente` | bigint FK → users.id | Validado pelo servidor (`meu_usuario_id()`) |
| `conteudo` | text | Censurado com `*` único no servidor (1 a 2000 chars) |
| `criado_em` | timestamptz | **Forçado no servidor (`now()`)** + índice `(idconversa, criado_em, idmensagem)` |

> RLS: só os dois participantes e administradores leem; só participantes escrevem, e apenas em conversa aberta (`trg_mensagem_conversa_blindagem`). Sem `UPDATE`; só administradores apagam. Na primeira mensagem do interessado, o anunciante recebe a notificação `conversa_nova` ("Fulano perguntou sobre …"). As duas tabelas estão na publicação Realtime.

#### `favorito` — Anúncios salvos (#191)
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `idusuario` | bigint FK → users.id | Quem salvou. **Forçado no servidor** (`meu_usuario_id()`) |
| `iditem` | integer FK → item | Anúncio salvo. PK `(idusuario, iditem)`: salvar de novo não duplica |
| `criado_em` | timestamptz | Quando salvou. O servidor aceita data no passado (o "Desfazer" devolve a original), nunca no futuro |
| `valor_diario_ao_favoritar` | numeric | Diária quando salvou; a tela Favoritos compara com a atual para mostrar "Baixou R$ X" |

> RLS: cada pessoa só lê, cria e apaga os próprios favoritos; não há `UPDATE`. O gatilho `trg_favorito_blindagem` (security invoker) recusa favoritar o próprio anúncio ou anúncio removido. Quem anuncia nunca vê quem salvou, só o total (RPCs abaixo). Quando a diária de um item baixa, cada pessoa que o salvou recebe a notificação `favorito_preco`; tocar nela abre os Favoritos.

#### `conversa_preferencia` — Conversa apagada ou silenciada (#199)
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `idusuario` / `idoutro` | bigint FK → users.id | Quem apagou ou silenciou e a outra pessoa da conversa. PK `(idusuario, idoutro)`; `idusuario` **forçado no servidor** |
| `oculta` | boolean | `true` = some da lista. Volta a `false` quando chega mensagem, pedido ou conversa nova entre as duas pessoas |
| `apagada_em` | timestamptz | Última vez que apagou (hora do servidor): mensagens até essa hora não aparecem mais para quem apagou |
| `ultima_solicitacao` / `ultima_conversa` | integer | Maior pedido e maior conversa antes do aluguel com a pessoa no momento em que apagou: os anteriores não aparecem mais |
| `silenciada` | boolean | Sem aviso de mensagem nova dessa pessoa |
| `atualizado_em` | timestamptz | Última mudança |

> Nada é apagado: mensagens, pedidos e conversas continuam no banco para o histórico, os pagamentos e a moderação, e a outra pessoa continua vendo tudo. RLS: cada pessoa lê e grava só as próprias linhas (sem `DELETE`). O gatilho `trg_conversa_preferencia_blindagem` (security invoker) recusa apagar com pedido pendente ou aluguel em andamento e preenche `apagada_em` e os limites; o app não escolhe esses valores. Os gatilhos `trg_conversa_reaparece_*` (security definer, porque gravam a linha da outra pessoa) desligam `oculta` para as duas pessoas em toda mensagem, pedido ou conversa nova. A tabela está no Realtime para a lista do Chat atualizar.

#### `avaliacao` — Avaliações pós-aluguel (M11)
| Coluna | Tipo | Descrição |
|--------|------|-----------|
| `idavaliacao` | int PK | ID |
| `idsolicitacao` | int UNIQUE com `idavaliador` | Vínculo obrigatório com aluguel `concluido` |
| `idavaliado` / `idavaliador` | bigint | Participantes distintos da solicitação |
| `nota` | numeric | Escala 1 a 5 (validada na RLS) |
| `comentario` | text | Comentário opcional (censurado no servidor) |
| `data_avaliacao` | timestamptz | Data/hora do registro |

#### `avaliacao_denuncia` — Denúncias de avaliação (RF055, Entrega 4)
Uma linha por denúncia, com a cópia da avaliação feita na hora (`nota_copia`, `comentario_copia`, `idsolicitacao`, `idavaliador`, `idavaliado`); `motivo` (`ofensiva`, `falsa`, `dados_pessoais`, `outro`), `detalhe` (até 500 caracteres, obrigatório em `outro`), `iddenunciante`, `status` (`aberta`, `removida`, `mantida`), `decidida_em` e `decisao_motivo`. RLS: só o Admin lê; ninguém grava direto (só pelas RPCs da seção 3.3). `idavaliacao` e `iddenunciante` viram nulo quando a avaliação ou a conta é apagada; a cópia fica. Detalhes na seção 16.

### 3.2 Storage

- **Bucket:** `items` (público)
- **Fotos de itens:** `{iditem}-{timestamp}-{index}`
- **Avatares:** `avatars/{auth_id}`
- **Fotos de vistoria:** `rental/{idsolicitacao}-antes-{timestamp}`, `rental/{idsolicitacao}-recebimento-{timestamp}`, `rental/{idsolicitacao}-devolucao-{timestamp}`

### 3.3 Funções RPC (PostgreSQL)

| Função | Parâmetros | Uso |
|--------|-----------|-----|
| `cleanup_orphaned_auth_user` | `p_email text` | Remove registro órfão sem confirmação de e-mail em `auth.users` |
| `delete_user_account` | `input_password text` | Reautentica e exclui conta do próprio usuário |
| `cadastro_existe` | `p_email`, `p_phone`, `p_cpf` | Checa duplicidade sem expor linhas da tabela `users` |
| `criar_perfil_cadastro` | dados do cadastro + `p_auth_id` | Cria perfil após `signUp` |
| `listar_periodos_reservados_item` | `p_iditem integer` | Retorna janelas ocupadas do item sem expor dados de usuários |
| `is_admin` | — | Verifica se o usuário autenticado está em `public.admins` ou `app_metadata.role = 'admin'` |
| `admin_listar_admins` | — | Lista os e-mails de administradores cadastrados em `public.admins` (só admin) |
| `admin_definir_banimento` | `p_iduser bigint`, `p_banido boolean` | Bane/desbane usuário no servidor, proibindo admins e autoalteração + grava auditoria |
| `admin_atualizar_precos_item` | `p_iditem`, diário, semanal, mensal, desconto | Atualiza preços/desconto de item + grava auditoria |
| `admin_resolver_alerta_mp` | `p_id bigint` | Marca alerta de pagamento como resolvido + grava auditoria |
| `admin_delete_item` / `admin_delete_user` / `admin_delete_avaliacao` | ID alvo | Exclusão administrativa em cascata (bloqueia exclusão de admins) + grava auditoria |
| `admin_definir_admin` | `p_email text`, `p_admin boolean` | Bloqueada para clientes (`REVOKE`); uso exclusivo `service_role` |
| `mp_processar_pagamento_server` | 12 parâmetros do pedido/pagamento | Processa pagamento/estorno idempotentemente no servidor (`service_role`) |
| `mp_expirar_pagamentos_pendentes` | — | Cancela solicitações vencidas com `pagamento_expira_em < now()` |
| `total_favoritos_item` | `p_iditem integer` | Quantas pessoas salvaram o item, sem dizer quem (tela do item: "N pessoas salvaram") (#191) |
| `contar_favoritos_meus_itens` | — | Para o anunciante: total de pessoas que salvaram cada anúncio dele (Meus Anúncios) (#191) |
| `reputacao_factual` | `p_idusuario bigint` | Só números sobre a pessoa (aluguéis realizados, acordos não cumpridos no prazo e quitados depois, CPF informado); nulo para conta inexistente ou anonimizada. Só `authenticated` (seção 16) |
| `denunciar_avaliacao` | `p_idavaliacao`, `p_motivo`, `p_detalhe` | Denuncia a avaliação de outra pessoa (uma por pessoa e avaliação, até 10 por pessoa em 24 h) (seção 16) |
| `admin_decidir_denuncia_avaliacao` | `p_iddenuncia`, `p_decisao` (`remover`/`manter`), `p_motivo` | Só Admin: encerra todas as denúncias abertas da avaliação, apaga a avaliação em `remover` e grava auditoria (`delete_review`/`keep_review`) |

### 3.4 Triggers Principais

| Trigger | Tabela | Evento | Ação |
|---------|--------|--------|------|
| `trg_users_protege_colunas` | `users` | `BEFORE UPDATE` | Impede edição pelo cliente de `id`, `auth_id`, `email`, `created_at` e `is_banned` |
| `trg_solicitacao_01_origem_app` | `solicitacao_aluguel` | `BEFORE INSERT` | Pedido feito pelo app nasce `pendente`, com `codigo_referencia` do servidor e sem prazo de pagamento; só admin abre canal de moderação (#187) |
| `trg_solicitacao_validar_insert` | `solicitacao_aluguel` | `BEFORE INSERT` | Valida datas (fuso Brasília), indisponibilidade e conflitos; recalcula `valor_total_previsto` |
| `trg_solicitacao_protege_colunas` | `solicitacao_aluguel` | `BEFORE UPDATE` | Valida máquina de estados por papel, bloqueia aprovação por cliente, define o prazo de 24h para pagar e recusa os outros pedidos pendentes ao aceitar (advisory lock) |
| `trg_atualiza_disponivel` | `solicitacao_aluguel` | `AFTER UPDATE` | Atualiza `item.disponivel` conforme status da solicitação |
| `trg_item_bloqueia_delete_ativo` / `trg_solicitacao_bloqueia_delete_ativo` | `item` / `solicitacao_aluguel` | `BEFORE DELETE` | Impede locador/locatário apagar item ou solicitação com aluguel ativo (M10) |
| `trg_item_exclusao_logica` | `item` | `BEFORE UPDATE` | Na exclusão do anúncio (`excluido_em`), recusa se houver pedido pendente ou aluguel ativo, grava a hora do servidor e mantém `disponivel = FALSE`; só admin reativa |
| `trg_solicitacao_00_item_removido` | `solicitacao_aluguel` | `BEFORE INSERT` | Recusa pedido novo para anúncio removido (roda antes da validação geral) |
| `trg_solicitacao_00_item_expirado` | `solicitacao_aluguel` | `BEFORE INSERT` | Security invoker: recusa pedido para anúncio expirado e devolução depois do último dia do anúncio (#198) |
| `trg_conversa_preferencia_blindagem` | `conversa_preferencia` | `BEFORE INSERT OR UPDATE` | Security invoker: linha sempre do usuário da sessão; não apaga com pedido pendente ou aluguel em andamento; ao apagar, grava a hora e até qual pedido e conversa (#199) |
| `trg_conversa_reaparece_mensagem` / `_mensagem_conversa` / `_solicitacao` / `_conversa_item` | `mensagem` / `mensagem_conversa` / `solicitacao_aluguel` / `conversa_item` | `AFTER INSERT` | Security definer: a conversa apagada volta para a lista das duas pessoas (`conversa_reaparece`) (#199) |
| `trg_item_validade` | `item` | `BEFORE INSERT OR UPDATE` | Security invoker: pelo app, a validade é sempre do servidor; no cadastro vale 1 ano e qualquer mudança de `expira_em` é renovação (agora + 1 ano); anúncio removido não renova (#198) |
| `trg_mensagem_blindagem_insert` / `trg_mensagem_bloqueia_update` | `mensagem` | `BEFORE INSERT` / `BEFORE UPDATE` | Força `criado_em := now()`, valida remetente/tamanho, censura (`*`) e torna mensagens imutáveis |
| `trg_notificar_solicitacao_insert` / `_update` / `trg_notificar_transacao_mp` | `solicitacao_aluguel` / `transacao_aluguel` | `AFTER INSERT / UPDATE` | Grava notificações persistentes em `public.notificacoes_app` |
| `trg_favorito_blindagem` | `favorito` | `BEFORE INSERT` | Security invoker: dono do favorito é o usuário da sessão, data não futura, recusa o próprio anúncio e anúncio removido; guarda a diária do momento (#191) |
| `trg_favorito_avisa_preco` | `item` | `AFTER UPDATE OF valor_aluguel_diario` | Quando a diária baixa, avisa quem salvou o item (`favorito_preco`) (#191) |
| `trg_item_limites` / `trg_avaliacao_limites` / `trg_solicitacao_limites` / `trg_users_limites` | `item` / `avaliacao` / `solicitacao_aluguel` / `users` | `BEFORE INSERT OR UPDATE` | Security invoker: confere só o campo que mudou (anúncio antigo fora do limite continua editável nos outros campos): título, descrição, valores, desconto e os 7 dias da semana; comentário até 300; observações até 500; nome até 80 e bio até 300 quando a própria pessoa grava (#197) |

> **Regra para gatilhos que checam quem chamou (#187):** um gatilho que usa `current_user in ('anon', 'authenticated')` para aplicar regras do usuário do app precisa ser `security invoker` (o padrão, sem `security definer`). Numa função `security definer`, `current_user` é o dono da função e a checagem nunca vale. Se o gatilho também precisa ler dados de outros usuários (como a checagem de conflito do pedido novo), separe: a parte do usuário num gatilho invoker e a leitura ampla numa função definer. A migration `20261206_gatilhos_security_invoker.sql` corrigiu `trg_solicitacao_protege_colunas`, `trg_mensagem_blindagem_insert` e `trg_mensagem_moderacao_blindagem_insert`, que estavam como definer.

### 3.5 Edge Functions (Supabase / Deno)

| Função | `verify_jwt` | Responsabilidade |
|--------|:------------:|------------------|
| `mp-criar-pagamento` | `true` | Lê solicitação e valor oficial do banco, cria Order no Checkout Pro (`/v1/orders`) e registra tentativa `pending` |
| `mp-retorno-checkout` | `false` | Descarta 100% da query string do retorno Mercado Pago e redireciona via HTTP `303` para a URL raiz limpa |
| `mp-webhook-ingest` | `false` | **Zona 1:** valida assinatura HMAC `x-signature` (lowercasing `ORD...`), anti-replay 5 min, `live_mode` e enfileira em `mp_webhook_queue` |
| `mp-webhook-worker` | `false` (interno) | **Zona 2:** autentica via `x-internal-secret`/`service_role`, consulta `GET /v1/orders/{id}` e `GET /v1/payments/{ref}` (`last_four_digits`) e executa `mp_processar_pagamento_server` |
| `mp-reconcile` | `false` (interno) | Reconcilia pedidos em aberto via API do Mercado Pago e expira prazos vencidos |
| `mp-estornar-pagamento` | `true` | Valida participante/admin e estágio pré-entrega (`aprovado` / `aguardando_entrega`) e executa `POST /v1/orders/{id}/refund` |
| `admin-promover-usuario` | `true` | Valida JWT + `admins`/`app_metadata`, confere `ADMIN_PROMOTION_SECRET` (ou hash) em tempo constante, atualiza `public.admins` e grava `admin_audit_logs` |

---

## 4. Autenticação, Sessão e Módulos Principais

### 4.1 `supabaseClient.ts`
Exporta a instância única do cliente Supabase usando `REACT_APP_SUPABASE_URL` e `REACT_APP_SUPABASE_TOKEN`. Nenhum secret administrativo ou token privado do Mercado Pago fica no front-end.

### 4.2 `AuthContext.tsx`
Contexto global que expõe `{ session, user, profile, loading, isAdmin, refreshProfile, signOut }`:
1. `fetchProfile(authId)` executa em paralelo a consulta do perfil (`users`) e `supabase.rpc('is_admin')` antes de liberar `loading = false`, eliminando falhas de carregamento quando a página é recarregada direto em `mode === 'admin'`.
2. Executa `cleanOAuthUrl()` para limpar tokens `#access_token=` e `?code=` da barra de endereço.
3. Verifica `profile.is_banned` (exclusivamente do PostgreSQL) e encerra a sessão automaticamente se `true`.
4. Descriptografa o campo `cpf` via `decrypt()` antes de salvar no contexto.

### 4.3 Módulo Administrativo Zero Trust (`admin.ts`)
| Função | Descrição |
|--------|-----------|
| `isAdmin(user, profile)` | Verifica `app_metadata.role` ou o papel carregado do banco (`is_admin()`). O app não guarda e-mails de admin no código (#205); nunca confia em `user_metadata` ou `localStorage` |
| `listarAdminsServidor()` | Consulta a RPC `admin_listar_admins()` para sincronizar a UI com a tabela `public.admins` |
| `promoteToAdmin` / `demoteAdmin` | Invocam a Edge Function `admin-promover-usuario` enviando a senha de segurança para validação server-side |
| `banUser` / `unbanUser` | Chamam a RPC `admin_definir_banimento` (proíbe banir admins e grava log no servidor) |
| `forceDeleteItem` / `deleteUserAccount` / `deleteAvaliacao` | Chamam RPCs `SECURITY DEFINER` com limpeza em cascata e auditoria |
| `updateItemPricing` / `resolverAlertaMp` | Atualizam preços/desconto e resolvem alertas MP via RPC com log automático |
| `listarLogsAuditoriaAdmin()` | Lê os últimos 300 eventos da tabela imutável `public.admin_audit_logs` |

### 4.4 Pagamentos (`pagamentos.ts`), Aluguel (`aluguel.ts`), Chat (`chatMensagens.ts`) e Censura (`censura.ts`)
- **`aluguel.ts`:** validação de datas (`validarPeriodoAluguel`), cálculo com pacotes mensal (30d) + semanal (7d) + diárias (`calcularTotal`) e configuração visual dos 9 status (`STATUS_ALUGUEL_CONFIG`).
- **`pagamentos.ts`:** regra de valores do pagamento (veja **Taxa do AlugApp** logo abaixo). Também: conversão segura em centavos (`reaisParaCentavos`), extração de erros reais de Edge Functions (`extrairErroEdgeFunction`), formatação PCI-DSS (`formatarFormaPagamentoMP` → exibe apenas `•••• 5682`), rótulos PT-BR (`formatarStatusPagamentoMP`) e chamadas `iniciarPagamentoMercadoPago` / `solicitarEstornoMercadoPago`.
- **`conversas.ts`:** conversa antes do aluguel (#184). `abrirConversaItem` chama a RPC `abrir_conversa_item` e devolve o motivo em português quando o banco recusa; `destinoDaMensagem` decide para onde vai o texto digitado (aluguel em andamento mais recente; sem ele, a conversa aberta mais recente; sem nenhum dos dois, o campo fica bloqueado); `agruparPorPessoa` junta aluguéis e conversas por pessoa em cada aba, com perguntas novas no topo.
- **`chatMensagens.ts`:** deduplicação por tabela de origem + `idmensagem` (`chaveMensagem`: mensagens do aluguel e da conversa podem ter o mesmo id), ordenação cronológica crescente (`criado_em` + `idmensagem`) e agrupamento por dia (`Hoje`, `Ontem`, data por extenso) com horário explícito de envio.
- **`censura.ts`:** substitui qualquer palavra proibida por um único `*` (`censurarTexto`), mantendo coerência com `public.censurar_texto` no banco.

#### Taxa do AlugApp

- **Regra:** o locatário paga o valor do anúncio (B) mais a tarifa do Pix ou do cartão: `total = ceil((B + tarifa fixa) × 10000 / (10000 − tarifa do meio em bps))`. A taxa do AlugApp, `round(B × alíquota)` (10% hoje, editável por meio de pagamento no Admin), vai no `marketplace_fee` e sai do valor do locador, que recebe B − taxa. Num aluguel de R$ 10,00: no Pix o locatário paga R$ 10,10, no cartão R$ 10,53; o locador recebe R$ 9,00 e o AlugApp R$ 1,00.
- **Dinheiro:** o pagamento é criado com o token OAuth do locador. O Mercado Pago desconta do vendedor a tarifa dele e depois o `marketplace_fee` ([documentação](https://www.mercadopago.com.br/developers/pt/docs/split-payments/split-1-1/integration-configuration/integrate-marketplace)); o dinheiro do aluguel não passa pela conta do AlugApp.
- **Onde está a conta:** `calcularSplitPagamento` (`src/lib/pagamentos.ts`, só para mostrar) e `calcularSplitServerCentavos` (`supabase/functions/_shared/split.ts`, a que cobra, usada por `mp-criar-pagamento`). O teste `splitParidade.test.ts` confere que as duas dão o mesmo resultado. O total é arredondado para cima: o locador nunca recebe menos que B − taxa.
- **Onde aparece:** Criar e Editar Anúncio, Perfil (conta de recebimento) e Chat mostram ao locador a taxa e quanto ele recebe, com a alíquota lida de `config_tarifas_pagamento` (`useTaxaAlugapp` / `taxaAlugappDasTarifas`; com meios de taxas diferentes, a maior; se a leitura falhar, 10%). O locatário vê só valor do aluguel + tarifa = total. No Histórico de pagamentos, quem recebe vê e soma o líquido (`valor_locador_centavos`).
- **Conferência no servidor:** `mp_processar_pagamento_server` compara o valor pago com o gravado na transação; desde a migration `20261220_taxa_paga_pelo_locador.sql` aceita também o valor de um checkout anterior do mesmo pedido no meio pago e avisa em `mp_alertas` (`divergencia_taxa_alugapp`) quando a taxa do AlugApp registrada pelo Mercado Pago vem menor que a esperada.
- **Decisões e informações do dono (08/12/2026):**
  1. **Regra nova para todos.** Todo checkout criado depois da publicação usa a regra nova, inclusive de pedidos aceitos antes. Não há regra antiga por data nem por pedido. Checkouts antigos já criados continuam valendo pelo valor gravado neles.
  2. **Sem aviso aos locadores.** Não há notificação sobre a mudança.
  3. **Até 08/12/2026 todas as transações do AlugApp eram de teste.** Por isso a troca não afeta pagamentos reais, e a compatibilidade com pagamentos antigos fica só no que já existia.

---

## 5. Roteamento — Sistema de Modos (`AppMode`)

O projeto não usa React Router; a navegação é controlada pelo estado `mode` em `src/App.tsx` e persistida em `sessionStorage`.

- **Modos:** `home`, `details`, `announce`, `edit-item`, `my-announcements`, `perfil`, `editar-perfil`, `dashboard`, `chat`, `admin`, `historico`, `pagamentos`, `favoritos`. Os três últimos abrem pelo Perfil (Favoritos também pelo coração do Início) e não têm ícone na barra inferior: a aba **Perfil** fica destacada, exceto em Favoritos aberto pelo Início, que destaca **Início** (#193) (`favoritosPeloInicio` no `BottomNav`).
- **Notificações globais em tempo real (`App.tsx`):**
  - Escuta `public.notificacoes_app` (fonte primária persistente via triggers) com deduplicação contra os canais de `solicitacao_aluguel` e `mensagem`, exibindo toasts em `top-4 right-4` e evitando duplicidade visual.

---

## 6. Telas e Funcionalidades

### Cabeçalho padrão (`components/Cabecalho.tsx`, #189)
- Todas as telas do app usam o mesmo cabeçalho branco com o logo e o nome do AlugApp no canto superior esquerdo: Início, Meus Anúncios, Dashboard, Chat (lista, conversa e canal de moderação), Perfil, Editar Perfil, Histórico de aluguéis, Histórico de pagamentos, Favoritos, Detalhes do item, Criar e Editar Anúncio e Painel Admin.
- Logo e nome formam um único botão ("AlugApp: ir para o Início"): leva ao Início e, se a pessoa já estiver nele, volta ao topo. O App fornece a ação pelo `NavegacaoContext`, sem repassar callbacks por página.
- As ações de cada tela (coração dos Favoritos, sino de notificações, Anunciar Item) entram como filhos do componente e ficam à direita. Coração e sino têm o mesmo tamanho (`w-7 h-7`), a mesma cor cinza e ficam centralizados na mesma linha. O título e os controles próprios de cada tela continuam logo abaixo do cabeçalho.

### Janelas de confirmação e aviso (`lib/dialogo.ts`, `components/DialogoHost.tsx`)
- O app não usa `window.confirm` nem `window.alert`, que mostram "alugapp.vercel.app diz" com o visual do navegador. Use `await confirmar({ titulo, mensagem, textoConfirmar, tom })` (devolve `true`/`false`) e `await avisar({ titulo, mensagem, tom })`.
- `tom`: `padrao`, `perigo` (botão vermelho, para excluir, banir e cancelar), `sucesso` ou `erro`. Funciona também fora de componentes (contexto de autenticação, deep links): os pedidos entram numa fila e o `DialogoHost` mostra um de cada vez.
- Acessível: `role="alertdialog"`/`"dialog"`, foco no botão principal, Esc e clique fora cancelam. No celular, a janela abre na parte de baixo da tela.

### 6.1–6.5 Autenticação e `Home.tsx`
- `Login.tsx`, `Cadastro.tsx`, `CompletarPerfil.tsx`, `RecuperarSenha.tsx` e `RedefinirSenha.tsx` mantêm o fluxo completo de autenticação e OAuth Google.
- `Home.tsx` integra filtros, geolocalização por raio e o componente **`NotificacoesBell.tsx`**, com sino de badge não lido, histórico persistente de eventos (pagamentos aprovados, estornos, solicitações, entregas e devoluções), marcação individual/em lote como lida e navegação direta para Chat, Pagamentos ou Favoritos.
- **Filtro "Data do anúncio" (#198):** como o anúncio vale 1 ano, as datas vão de 1 ano atrás até hoje, e a inicial não passa da final; fora disso o app avisa e não aplica o filtro.
- **Filtro de preço (#197):** mínimo e máximo de R$ 0 a R$ 1.000.000, só dígitos e vírgula; com o mínimo acima do máximo o app avisa e não aplica a faixa. A busca vai até 100 caracteres. Os campos de cadastro, login, senha e perfil têm `maxLength` pelos valores de `LIMITES_TEXTO`.
- **Favoritos no Início (#191):** cada card tem um coração no canto superior direito da foto (a categoria fica no esquerdo e a distância embaixo, à esquerda). No computador o coração aparece ao passar o mouse; no celular fica sempre visível; item já salvo mostra o coração vermelho sempre. Não aparece nos anúncios da própria pessoa. O cabeçalho do Início tem um coração cinza, ao lado do sino, que abre os Favoritos; o rótulo de acessibilidade diz quantos itens estão salvos.

### 6.6 `DetalhesItem.tsx`
- Carrega janelas ocupadas via `listar_periodos_reservados_item` (sem expor dados pessoais).
- Exibe cálculo com economia semanal/mensal e valida datas contra fuso local e regras recorrentes `REC:<0-6>`.
- Persiste `observacoes` no `INSERT` e cria mensagem inicial censurada no chat quando preenchido.
- **Conversar com o anunciante (#184):** ao lado de **Solicitar**, o botão **Conversar** abre (ou reaproveita) a conversa sobre o item pela RPC `abrir_conversa_item` e leva direto ao Chat, sem pedir aluguel nem escolher datas. Não aparece para o dono do anúncio, para quem não entrou na conta nem em anúncio removido. Se o banco recusar, o motivo aparece numa janela do app.
- **Perfil do anunciante (#200):** o bloco "Proprietário" mostra a foto e abre o mesmo perfil público do Chat; tocar em outro anúncio dele troca o item, e o voltar continua levando para a tela de origem.
- **Favoritar (#191):** coração no canto superior direito da foto e, ao lado da avaliação, "N pessoas salvaram" (só o número, pela RPC `total_favoritos_item`). Em anúncio removido o coração só aparece para quem já tinha salvo, para poder tirar.

### 6.7–6.9 Anúncios (`CadastrarItem.tsx`, `EditarItem.tsx`, `MeusAnuncios.tsx`)
- Upload para `items/`, remoção segura bloqueada no servidor se houver aluguel ativo (`M10`), e suporte a `desconto_percentual`.
- **Excluir anúncio é exclusão lógica** (`lib/anuncios.ts`, migration `20261204_item_exclusao_logica.sql`): preenche `item.excluido_em` e não apaga solicitações, chat, pagamentos, fotos nem avaliações. O anúncio sai da busca, de Meus Anúncios e das contagens do Perfil e do Dashboard; o Histórico e o chat continuam mostrando o item. Em `DetalhesItem.tsx` o anúncio removido aparece com a etiqueta "Anúncio removido" e sem Solicitar/Alugar. No painel admin aparece como "Removido". A mesma migration retira as políticas `solicitacao_delete_locador` e `mensagem_delete_participante`: só administradores apagam solicitações e mensagens.
- **Meus Anúncios** mostra em cada card quantas pessoas salvaram o anúncio nos favoritos (RPC `contar_favoritos_meus_itens`, sem nomes) (#191).
- **Validade de 1 ano (#198, `lib/anuncios.ts`, migration `20261209_anuncio_validade.sql`):** cada card de Meus Anúncios mostra "Vale até dd/mm/aaaa". A 30 dias do fim aparece "Expira em N dias" e o botão **Renovar por mais 1 ano**; depois do fim, o selo **Expirado**, a foto em cinza e o mesmo botão. Renovar grava a nova data na hora do servidor e o anúncio volta ao Início. O anúncio expirado sai do Início, não aceita pedido nem conversa nova (a tela do item mostra "Anúncio expirado"; para o dono, "Expirado: renove em Meus Anúncios") e, nos Favoritos, aparece como **Anúncio expirado**. No pedido, a devolução vai até o último dia do anúncio. No Editar, o calendário de indisponibilidade vai até o fim do anúncio. Anúncios que já existiam ganharam 1 ano a partir da criação, com pelo menos 30 dias a partir da migration.
- **Limites no Anunciar e no Editar (#197, `components/FormAnuncio.tsx`):** título até 60 e descrição até 500 caracteres, com contador; valor por diária só com dígitos e vírgula, de R$ 0,01 a R$ 999.999,99; cada cartão (Semanal e Mensal) tem o próprio campo de desconto, inteiro de 0 a 99, com o preço final e o valor sem desconto riscado. No calendário, o app recusa bloquear os 7 dias da semana ou deixar um mês sem nenhum dia livre até o fim do anúncio, e explica o motivo; liberar um dia sempre pode. Anúncio antigo com descrição maior pode ser editado, mas só salva depois de encurtar.

### 6.10 `Perfil.tsx` e `EditarPerfil.tsx`
- **Aba Informações:** exibe dados pessoais, CPF descriptografado e KPIs.
- **Aba Pagamentos:** explica o pagamento pelo Mercado Pago e tem o botão **Histórico de pagamentos**.
- **Aba Segurança:** alteração de senha, **Notificações**, MFA TOTP (`enroll` / `verify` / `unenroll`) e exclusão da própria conta.
- **Notificações (#202, `components/ConfigNotificacoes.tsx`):** o botão mostra "Todas ligadas" ou quantas estão desligadas e abre a tela por cima do Perfil (Voltar ou Esc fecham; sem ícone na barra inferior). Liga e desliga quatro tipos: **Pedidos e aluguéis**, **Pagamentos**, **Mensagens** e **Favoritos**. A escolha fica na conta (`notificacao_preferencia`) e vale no site e no app; desligar tira o aviso que aparece na tela, e o sino continua guardando tudo. No site há ainda **Avisos do navegador**: pede a permissão do navegador e, com o AlugApp em outra aba, mostra o aviso do sistema (`public/sw-notificacoes.js`, service worker sem cache, só para o aviso). Essa opção vale só naquele navegador. Se o navegador bloqueou, a tela explica como liberar; no app Android, explica que os avisos aparecem com o app aberto. Sem a migration `20261212_notificacao_preferencia.sql`, a escolha fica só no aparelho e a tela avisa.
- **Ações Rápidas:** atalho **Painel de Administração** (apenas para `isAdmin`), **Favoritos** (com o total salvo), **Histórico de aluguéis** (`Historico.tsx`), **Histórico de pagamentos** (`HistoricoPagamentos.tsx`) e **Sair da Conta**.

### 6.11 Históricos de aluguéis e de pagamentos (`Historico.tsx`, `HistoricoPagamentos.tsx`, #190)
Duas telas separadas, com linguagem do dia a dia: uma responde "o que eu aluguei?" e a outra "o que eu paguei ou recebi?". Nenhuma tem ícone na barra inferior; a aba **Perfil** fica destacada enquanto estão abertas. As peças comuns (barra de título com voltar e Atualizar, seletor de papel, indicadores, chips de filtro) ficam em `components/HistoricoPecas.tsx`.

- **Histórico de aluguéis** (modo `historico`):
  - **Acesso:** Perfil → Ações Rápidas → Histórico de aluguéis, ou "Ver aluguel" no Histórico de pagamentos.
  - **Visões:** **Itens que aluguei** e **Meus itens alugados**. Sem preferência salva, abre no lado em que a pessoa tem aluguéis.
  - **Card:** foto, item, outra parte, período, diárias, valor, situação do pagamento e status. Ao expandir mostra o nº do pedido, a data da solicitação, os **Pagamentos (n)** daquele aluguel e os botões **Abrir conversa** e **Ver anúncio**.
  - **Filtros e resumo:** busca sem diferenciar acentos (item, pessoa ou nº do pedido), ordenação (recentes, antigos, maior valor), filtros com contagem (Todos, Pendentes, Em andamento, Concluídos, Cancelados e recusados) e indicadores (aluguéis, em andamento, concluídos, total pago ou recebido já descontados os estornos).
  - **Ligação:** o card "Procurando um pagamento ou estorno?" leva ao Histórico de pagamentos. Vindo de "Ver aluguel", a tela abre no papel certo, com o aluguel expandido e rolado até ele (chave `hist_abrir` no `sessionStorage`, apagada depois de usada).
- **Histórico de pagamentos** (modo `pagamentos`):
  - **Acesso:** Perfil → Ações Rápidas → Histórico de pagamentos, aba Pagamentos do Perfil e botão "Ver pagamentos" das notificações financeiras.
  - **Visões:** **Pagamentos que fiz** e **Pagamentos recebidos**. Sem preferência salva, abre no lado em que a pessoa tem pagamentos.
  - **Linha:** item, para quem pagou ou de quem recebeu, forma de pagamento (cartão só com os 4 últimos dígitos), data, **motivo da recusa em português** (`status_detail`, ex.: saldo ou limite insuficiente), nº do pedido e do Mercado Pago, valor, situação e valor estornado. Botões **Ver aluguel** e **Abrir conversa**.
  - **Filtros e resumo:** busca (item, pessoa, nº do pedido ou do Mercado Pago), ordenação, filtros com contagem (Todos, Aprovados, Pendentes, Recusados ou cancelados, Estornos e disputas) e indicadores (total pago ou recebido, aprovados, pendentes, recusados ou cancelados).
  - **Ligação:** o card "Procurando um aluguel?" leva ao Histórico de aluguéis.
- **Preferências:** papel, filtro e ordenação de cada tela ficam no `sessionStorage` (`hist_*` e `pag_*`); as listas mostram 20 itens por vez.
- **Dados:** as duas telas usam `carregarHistorico` (`lib/historico.ts`), que busca as solicitações do usuário e, em paralelo, itens, fotos, nomes públicos e os pagamentos **filtrados pelas solicitações do próprio usuário** (a RLS deixa o administrador ler todos os pagamentos; o histórico mostra só os dele). Mudanças de status chegam por Realtime.
- **Layout:** cards empilhados no celular e colunas alinhadas no computador (`md:grid`); barra de título fixa só em telas médias ou maiores.

### Favoritos (`Favoritos.tsx`, `FavoritosContext.tsx`, `BotaoFavorito.tsx`, #191)
- **Acesso:** Perfil → Ações Rápidas → Favoritos, coração do cabeçalho do Início e o botão **Ver lista** do aviso que aparece ao salvar. Sem ícone na barra inferior. O voltar devolve para onde a pessoa estava (Perfil ou Início), e a barra inferior destaca essa mesma aba.
- **Salvar e tirar:** o coração muda na hora (`FavoritosContext`, troca otimista) e volta se o banco recusar, com o motivo no aviso. Ao salvar aparece "Salvo nos Favoritos · Ver lista"; ao tirar, "Removido dos Favoritos · Desfazer", que devolve o item com a data e o preço originais. O aviso some sozinho em 5 segundos.
- **Lista:** cards com foto, categoria, diária, "Salvo em dd/mm/aaaa" e a situação: **Alugado no momento**, **Anúncio expirado** (#198) e **Anúncio removido** (foto em cinza) ou, se a diária baixou desde que salvou, **Baixou R$ X** com o preço antigo riscado. Um aviso no topo conta quantos itens baixaram de preço.
- **Filtros:** busca sem diferenciar acentos, chips de categoria com contagem (só as categorias que a pessoa salvou), "Mostrar só os disponíveis para alugar agora". Filtros ficam no `sessionStorage` (`fav_*`).
- **Ordem (#193):** sempre do último item salvo para o primeiro, com ou sem filtro (`ordenarFavoritos`); descendo a tela, a pessoa vê o que salvou há mais tempo. Não há seletor de ordenação. "Desfazer" devolve o item ao mesmo lugar, porque mantém a data original.
- **Abrir:** tocar no card abre o anúncio (`DetalhesItem`), onde a pessoa pede o aluguel ou conversa com o anunciante; o voltar do anúncio retorna aos Favoritos.
- **Sem favoritos:** explica como salvar e tem o botão **Explorar anúncios**.
- **Banco:** tabela `favorito` (seção 3.1). Se a migration `20261207_favoritos.sql` ainda não foi aplicada, os corações não aparecem e o resto do app segue normal.

### 6.12 `Dashboard.tsx` — Dashboard do locador e do locatário
- **Visual:** sóbrio, sem emojis: cards brancos com borda cinza, um único tom de azul para dados e destaque, controles segmentados em cinza-escuro. Cores de alerta só nas variações (verde/vermelho, apenas na visão de locador) e na faixa de pendências.
- **Período:** seletor **Mês / Ano / Intervalo / Tudo**. Mês e Ano têm setas de anterior/próximo e listas de mês e ano (só anos com dados, mais o atual); Intervalo escolhe mês e ano de início e fim; botão "Mês atual"/"Ano atual" volta ao período corrente.
- **Filtros dinâmicos:** categoria, item e situação. As opções só mostram o que existe no período e nos demais filtros, com a quantidade entre parênteses; os filtros ativos aparecem como etiquetas removíveis com "Limpar filtros". No celular ficam atrás do botão **Filtros (n)**; a partir de `md` a barra fica fixa no topo.
- **Indicadores:** receita (ou gasto) confirmada, aluguéis confirmados, ticket médio com média de diárias e taxa de confirmação, todos com variação em relação ao período anterior. Indicadores secundários: itens anunciados, avaliação média, em curso, pendentes (locador) ou concluídos, pendentes, cancelados e itens diferentes (locatário).
- **Pendências:** aluguéis que aguardam ação da pessoa; cada linha abre a conversa certa no Chat.
- **Gráfico:** barras por dia (mês), por mês (ano ou intervalo de até 36 meses) ou por ano (tudo), alternando Valor/Quantidade. Clicar numa barra abre aquele mês ou ano.
- **Situação, rankings e lista:** barra empilhada por situação (clique filtra), ranking por categoria e por item com participação (clique filtra), tabela "Aluguéis no período" (8 por página; abre a conversa) e "Resumo por ano" (clique no ano muda o período).
- **Regras:** um aluguel só conta como confirmado (receita ou gasto, aluguéis confirmados, ticket médio, em curso, concluídos, gráfico, rankings e resumo por ano) quando está num status confirmado (`STATUS_DASHBOARD_ATIVOS`) **e** tem pagamento aprovado no Mercado Pago: `transacao_aluguel.status_pagamento` em `pago` ou `reembolsado_parcial`, a mesma regra do gatilho do fluxo de aluguel (#195). Canais de moderação ficam fora; a taxa de confirmação desconsidera solicitações ainda pendentes e as sem pagamento. Valores são líquidos: valor do locador (ou o pago pelo locatário) − estornado ao locatário + indenização de acordo paga pelo app (seção 15.4). Cálculos em `lib/dashboard.ts`.
- **Sem pagamento (#195):** pedido que chegou a aprovado, entrega ou concluído sem pagamento aprovado (teste ou mudança feita fora do app) continua na lista "Aluguéis no período" com a marca **Sem pagamento**, aparece como "Sem pagamento confirmado" na situação e no filtro (só quando existe) e é citado no detalhe de "Aluguéis confirmados". Não entra em nenhum valor.
- **Dados e estado:** uma consulta traz as solicitações dos dois papéis com item e categoria, mais a contagem de itens, as avaliações, os nomes públicos e a situação do pagamento em `transacao_aluguel` (a RLS só mostra as do próprio usuário); mudanças chegam por Realtime. Papel, período, filtros e métrica ficam no `sessionStorage` (`dash_*`).

### 6.13 `Chat.tsx`
- **Ações por etapa do aluguel:** aceite/recusa, botão **"Pagar com Mercado Pago"** (Checkout Pro via Orders API), **"Cancelar e Solicitar Estorno"** (estorno oficial via `mp-estornar-pagamento` com aviso visual de confirmação), foto antes da entrega, confirmação com foto no recebimento, devolução em duas etapas (`em_andamento` → `aguardando_devolucao` → `concluido`) e modal de **Avaliação pós-aluguel (1–5 estrelas)**. Em aluguéis com contrato `v2` ou maior, as fotos dão lugar às **provas** feitas pela câmera do app, com **"Ver provas"** e **"Registrar prova extra"** no cartão do aluguel (seção 14).
- **Conversa antes do aluguel (#184):** aparece junto das outras conversas com a mesma pessoa. Quem perguntou vê a conversa em **Minhas Requisições**; o anunciante a vê em **Pedidos Recebidos** a partir da primeira mensagem, com a marca "Conversa antes do aluguel" na lista. Na conversa, um card mostra o item e a situação (**Aberta** ou **Encerrada**). Enquanto houver aluguel em andamento com a pessoa, a mensagem vai para ele; sem aluguel em andamento, vai para a conversa aberta. Quando o aluguel do item é concluído (depois da devolução) ou o anúncio é excluído, a conversa fecha e o campo mostra "Conversa encerrada"; as mensagens continuam visíveis. Se a tabela ainda não existir no banco, o Chat segue funcionando só com os aluguéis.
- **Perfil público (#200, `components/PerfilPublico.tsx`):** tocar na foto ou no nome no topo da conversa abre o perfil da pessoa por cima do Chat: foto, nome, "No AlugApp desde <mês> de <ano> · há N meses", nota média, as 5 avaliações mais recentes e os anúncios ativos (sem removidos nem expirados; "Alugado no momento" quando for o caso). Tocar num anúncio abre a tela do item. **Voltar** (ou Esc) fecha o perfil e a pessoa continua na mesma conversa. Não tem ícone na barra inferior.
- **Apagar e silenciar (#199, `lib/conversaPreferencia.ts`):** o botão ⋮ à direita do nome, no topo da conversa, abre **Silenciar conversa** (ou **Voltar a avisar**) e **Apagar conversa**. Silenciar tira o aviso de mensagem nova daquela pessoa (`App.tsx`) e mostra o sino cortado na lista e no topo; as mensagens continuam chegando. Apagar pede confirmação, tira a conversa da lista e esconde o que veio antes, só para quem apagou: nada sai do banco e a outra pessoa continua vendo tudo. Com pedido pendente ou aluguel em andamento com a pessoa, apagar é recusado (no app e no banco). Como no WhatsApp, a conversa volta quando chega mensagem, pedido ou conversa nova, mostrando só o que veio depois (com o aviso "Você apagou esta conversa em …"). Se a migration `20261210_conversa_apagar_silenciar.sql` ainda não foi aplicada, o menu não aparece.
- **Mensagens hierarquizadas:** separadores por dia (`Hoje`, `Ontem`, data completa), bolhas ordenadas cronologicamente pelo carimbo do servidor (`criado_em` + `idmensagem`) e exibição explícita da data/hora de envio em cada mensagem (`Enviada Hoje às HH:MM`).
- **Canal Direto de Moderação (`ModeracaoChat.tsx` + `public.mensagem_moderacao`):** administradores iniciam conversa direta pelo botão **"Conversar"** do Painel Admin em tabela dedicada, sem criar solicitações em `solicitacao_aluguel`, com ordenação cronológica e horário explícito de envio (`chatMensagens.ts`) e blindagem no servidor.

### 6.16 `Admin.tsx` — Painel de Administração Zero Trust
1. **Acesso e Dados Reais (`RBAC`):** o estado `isAdmin` é validado no PostgreSQL e recarregado junto do perfil no `AuthContext`; a aba Usuários consulta `admin_listar_admins()` para exibir o selo **Admin** real a todos os promovidos no banco.
2. **Moderação de Anúncios:** busca, edição forçada de preços e `desconto_percentual` (`admin_atualizar_precos_item`), e exclusão em cascata (`admin_delete_item`). O modal de preços confere as mesmas faixas do anúncio (#197): diária de R$ 0,01 a R$ 999.999,99, semanal até R$ 6.999.999,99, mensal até R$ 29.999.999,99 e desconto de 0 a 99.
3. **Moderação de Usuários:**
   - **Tornar Admin / Revogar Admin:** aciona a Edge Function `admin-promover-usuario` exigindo a **Senha de Segurança de Administrador** (comparada em tempo constante no servidor via Supabase Secret — compatível com logins via e-mail/senha **e Google OAuth**, sem nenhum segredo ou hash no navegador).
   - **Banir / Desbanir e Excluir Conta:** executados via RPCs `admin_definir_banimento` e `admin_delete_user`, com proteção estrita tanto no front-end quanto no servidor contra banimento, autoexclusão ou remoção de administradores.
   - **Conversar:** abre canal de moderação (oculto na linha do próprio administrador).
4. **Monitoramento de Aluguéis e Alertas Mercado Pago:** exibe aluguéis reais (filtrando canais `eh_moderacao`) e painel de alertas `mp_alertas` com resolução via `admin_resolver_alerta_mp`. Reclamações e estornos automáticos aparecem só para leitura (`AdminReclamacoes.tsx`, seção 15.4): o Admin não estorna nem move dinheiro.
5. **Moderação de Avaliações:** listagem em escala 1–5 (e legado 1–10) com remoção via `admin_delete_avaliacao`. Filtro "Só denunciadas" com o total, os motivos e os detalhes das denúncias abertas; com denúncia, "Remover" e "Manter" pedem o motivo e passam por `admin_decidir_denuncia_avaliacao` (seção 16).
6. **Auditoria Imutável (Aba Logs):** leitura somente-leitura de `public.admin_audit_logs`, sem opção local de apagar histórico.

---

## 8. Segurança, Arquitetura Zero Trust e MFA

- **Fronteira de Confiança (Zero Trust):** o navegador nunca calcula preço final, não altera `status` para `aprovado`, não grava em `pagamento`/`transacao_aluguel`, não altera `is_banned`, não define `criado_em` de mensagens nem valida senhas mestras localmente.
- **Proteção de Secrets:** credenciais do Mercado Pago e a chave de promoção administrativa (`ADMIN_PROMOTION_SECRET` / `ADMIN_PROMOTION_SECRET_HASH`) existem exclusivamente nos **Supabase Secrets** e são lidas apenas pelas Edge Functions no servidor. Variáveis `REACT_APP_*` contêm somente URL pública e chave `anon` do Supabase.
- **Pagamentos & PCI-DSS:** nenhum dado completo de cartão transita pelo AlugApp; o Checkout Pro processa no ambiente Mercado Pago e apenas a bandeira, tipo e `cartao_ultimos4` (`^[0-9]{4}$`) são armazenados após confirmação via API server-side.
- **Webhooks & Anti-Replay:** validação HMAC SHA-256 em tempo constante de `x-signature`, tolerância máxima de 5 minutos (`MP_WEBHOOK_MAX_AGE_SECONDS=300`) e idempotência por chave composta em `webhook_eventos`.
- **MFA (TOTP):** fluxo completo `enroll` / `challenge` / `verify` via Supabase Auth (`aal2`) em `Perfil.tsx` e `App.tsx`.
- **Varredura de segurança (#205):**
  - **Banco (`20261213_varredura_seguranca.sql`):** o perfil novo recebe o e-mail da conta logada (ninguém cria perfil com e-mail de outra pessoa nem se passa por admin); conta banida não grava nada (anúncio, foto, pedido, mensagem, avaliação, favorito, perfil); visitante sem login não lê anúncios, fotos, avaliações nem perfis; coordenadas do anúncio ficam com 2 casas (~1 km); CPF só é consultado por quem está logado e ainda não tem perfil, e precisa ter dígitos válidos; o cliente não muda prazo, data nem observações do pedido, e cada foto de vistoria só entra na etapa certa; upload no bucket `items` só no caminho do próprio anúncio ou aluguel; buckets aceitam só foto (sem SVG) de até 20 MB; `fotoitem.url_foto` e `users.avatar_url` só apontam para o Storage do projeto (ou a foto do Google); pagamento aprovado depois do cancelamento gera alerta crítico em `mp_alertas`. Desfazer: `supabase/rollback/20261213_varredura_seguranca_rollback.sql`. A parte 2 (`20261214_storage_listagem.sql`) tira a leitura pública de `storage.objects`: antes, qualquer pessoa sem login listava todos os arquivos dos buckets, inclusive as fotos de vistoria; agora cada pessoa logada só lista os próprios arquivos, e as fotos continuam abrindo pelo endereço público.
  - **Edge Functions:** o estorno confere admin pelo `is_admin()` do banco e, depois que o locador prepara o item (`aguardando_entrega`), só o locador ou um admin estornam; conta banida não paga nem estorna; erros devolvem mensagem genérica e o log guarda só códigos; o webhook exige o `data.id` assinado na URL, recusa corpo com outro id, não grava chamadas sem assinatura no banco e nunca envia a chave `service_role` em cabeçalho.
  - **App:** Recuperar senha responde igual com ou sem conta; a mesma regra de senha vale em Cadastro, Alterar e Redefinir senha; fotos são conferidas (tipo e tamanho) antes do envio; o texto da busca não altera o filtro; sair limpa o `sessionStorage`; o console não mostra mensagens nem coordenadas.
  - **Site e Android:** build sem source maps (`GENERATE_SOURCEMAP=false`), cabeçalhos `Permissions-Policy` e `Content-Security-Policy` (`frame-ancestors`, `base-uri`, `object-src`, `form-action`) com a política completa em `Report-Only`; `android:allowBackup="false"`.

---

## 9. Variáveis de Ambiente e Secrets

### Front-end (`.env` / Vercel — apenas valores públicos)
```env
REACT_APP_SUPABASE_URL=https://<projeto>.supabase.co
REACT_APP_SUPABASE_TOKEN=<anon-public-key>
```

Tudo o que começa com `REACT_APP_` vai junto no código público do site. Não use chave secreta aqui: o CPF é cifrado no banco (`privado.chave_cpf()`), e a antiga `REACT_APP_ENCRYPTION_KEY` não deve mais existir na Vercel.

### Back-end (Supabase Secrets — nunca usar prefixo `REACT_APP_`)
| Secret | Uso |
|--------|-----|
| `MP_ENV` | `sandbox` ou `production` |
| `MP_ACCESS_TOKEN` | Token privado do Mercado Pago |
| `MP_WEBHOOK_SECRET` | Assinatura secreta HMAC dos webhooks |
| `MP_WEBHOOK_MAX_AGE_SECONDS` | Janela máxima de replay (padrão `300`; valor inválido ou acima de `3600` volta para `300`) |
| `MP_WORKER_INTERNAL_SECRET` | Segredo interno entre Zona 1, Zona 2 e `mp-reconcile`. Sem ele, o webhook não dispara o worker na hora e o evento espera o `mp-reconcile` |
| `APP_PUBLIC_URL` | URL pública usada nas `back_urls` do Checkout Pro |
| `ADMIN_PROMOTION_SECRET` / `ADMIN_PROMOTION_SECRET_HASH` | Senha (ou hash SHA-256) para promover/revogar admins na Edge Function `admin-promover-usuario` |

---

## 10. Fluxos Completos

### 10.1–10.3 Cadastro, Google OAuth e Solicitação
- Cadastro tradicional e Google OAuth seguem inalterados com validações (`Disify`, `ViaCEP`, `cadastro_existe`, `criar_perfil_cadastro`).
- Solicitação de aluguel valida período (M1), reserva ativa e calcula previsão com pacotes semanal/mensal (M2), recalculada pelo servidor no `BEFORE INSERT`.

### 10.4–10.5 Fluxo Completo de Aluguel, Pagamento, Devolução e Chat
```
[pendente]
  Locador aceita → [aguardando_pagamento] (prazo 24h)
  Locatário clica "Pagar com Mercado Pago" → Edge Function mp-criar-pagamento (/v1/orders)
  Webhook Zona 1 → Fila → Worker Zona 2 (GET /v1/orders + /v1/payments) → [aprovado]
[aprovado]
  (Cancelamento opcional → Edge Function mp-estornar-pagamento → [cancelado] + estorno MP)
  Locador registra foto antes da entrega → [aguardando_entrega]
[aguardando_entrega]
  Locatário confirma recebimento com foto → [em_andamento]
[em_andamento]
  Locatário informa devolução (foto opcional) → [aguardando_devolucao]
[aguardando_devolucao]
  Locador confirma devolução após vistoria → [concluido] → ambos podem se avaliar (M11)
```
- No chat, toda mensagem recebe `criado_em := now()` no banco, censura `*`, bloqueio contra edição (`UPDATE` proibido) e exibição cronológica agrupada por dia com carimbo explícito de envio.

### 10.6 Fluxo de Notificações na Plataforma
- Triggers `AFTER INSERT / UPDATE` em `solicitacao_aluguel` e `transacao_aluguel` (e a primeira pergunta em `mensagem_conversa`, e o preço menor de um favorito) inserem registros persistentes em `public.notificacoes_app`.
- O cliente escuta via Realtime (`NotificacoesBell` + `App.tsx`) para exibir badge, lista cronológica e toast único na tela.
- **Configuração (#202):** antes de mostrar o toast, `App.tsx` confere o tipo do aviso (`categoriaDoTipo` / `categoriaDoStatus` em `lib/preferenciasNotificacao.ts`) contra a escolha do Perfil → Notificações. Tipo desligado não mostra toast nem aviso do navegador; o sino guarda tudo. Conversa silenciada no Chat (#199) também não avisa.
- **Mensagens:** mensagem nova no chat do aluguel (`mensagem`) e na conversa antes do aluguel (`mensagem_conversa`) avisam a outra pessoa. A primeira pergunta do interessado chega ao anunciante pelo sino (`conversa_nova`) e não repete o toast.
- **Site × app:** com a tela à vista, o aviso é o toast; no site, com o AlugApp em outra aba e "Avisos do navegador" ligado, aparece o aviso do sistema. O app Android mostra os avisos com o app aberto (o WebView não tem aviso do navegador). Aviso com o app e o site fechados (push) não existe: ver seção 11.

### 10.7 Fluxo Administrativo Zero Trust (Promoção e Revogação de Admin)
```
Admin (e-mail/senha ou Google OAuth) clica "Tornar Admin" ou "Revogar Admin"
→ Informa a Senha de Segurança de Administrador no modal
→ Front-end invoca Edge Function admin-promover-usuario (verify_jwt: true)
→ Servidor valida JWT + verifica se chamador é admin + compara senha com ADMIN_PROMOTION_SECRET(_HASH) em tempo constante
→ Valida existência do alvo e bloqueia auto-revogação
→ Atualiza public.admins via service_role e registra evento imutável em public.admin_audit_logs
→ Admin.tsx recarrega admin_listar_admins() e exibe badges/ações atualizados
```

---

## 11. Funcionalidades Pendentes / Evoluções Futuras

| Funcionalidade | Status |
|----------------|--------|
| Pagamentos e Estornos (Mercado Pago Orders) | **Implementado** (Checkout Pro, Webhooks 2 Zonas, Estorno e aba Pagamentos no Perfil) |
| Históricos de aluguéis e de pagamentos | **Implementado** (duas telas abertas pelo Perfil, com filtros por papel e situação) |
| Favoritos | **Implementado** (coração nos cards e na tela do item, tela Favoritos e aviso de preço menor) |
| Avaliação pós-aluguel | **Implementado** (modal M11 no Chat + moderação no Admin) |
| Reputação factual e denúncia de avaliação | **Implementado** (selo de fatos no perfil público e no pedido; denúncia com decisão do Admin auditada; seção 16) |
| Notificações persistentes na plataforma (in-app) | **Implementado** (`notificacoes_app` + `NotificacoesBell` + Realtime) |
| Configuração das notificações no Perfil | **Implementado** (liga/desliga por tipo na conta e aviso do navegador no site, #202) |
| Envio automático de e-mail transacional / Web Push externo | Pendente (requer provedor SMTP/Resend e tokens de push externos) |
| Central de Ajuda | Botão visual em `Perfil.tsx` aguardando tela dedicada |

---

## 12. Deploy e Verificação

1. **Front-end (Vercel):** redirecionamento SPA configurado em `vercel.json` e variáveis `REACT_APP_*` no painel (sem segredos).
2. **Banco de Dados (Supabase):** aplicar as migrations em ordem cronológica em `supabase/migrations/`.
3. **Edge Functions e Secrets (Supabase CLI):** configurar secrets listados na Seção 9 e publicar as 6 funções (`mp-criar-pagamento`, `mp-estornar-pagamento`, `mp-webhook-ingest`, `mp-webhook-worker`, `mp-reconcile`, `admin-promover-usuario`).
4. **Qualidade:** validar antes de publicar com `CI=true npm test -- --watchAll=false` e `npm run build`, garantindo ausência de segredos ou hashes sensíveis no bundle final (`build/`).
5. **Proteção dos aluguéis (Entrega 1):** seguir o roteiro da seção 13.5. As migrations `20261216` e `20261217` exigem publicar o site e o Android novos junto.
6. **Provas (Entrega 2):** seguir o roteiro da seção 14.5. As migrations `20261221` e `20261222` exigem publicar o site e o Android novos junto.
7. **Reclamação (Entrega 3):** seguir o roteiro da seção 15.6 (só o site, pela Vercel).
8. **Reputação e denúncia (Entrega 4):** seguir o roteiro da seção 16.5 (só o site, pela Vercel). A `20270101` pede um novo aceite dos Termos.

---

## 13. Proteção dos aluguéis — Entrega 1

### 13.1 Objetivo

Deixar escrito e aceito, por cada usuário e em cada aluguel, que o contrato é entre locador e locatário e que o AlugApp é só intermediário:

- todo usuário aceita os **Termos de Uso** versionados (versão `2026-12-v1`);
- todo anúncio declara **valor de reposição** (R$ 1,00 a R$ 1.000.000,00), **diária de atraso** (R$ 0,01 a R$ 999.999,99), se o registro do estado do item pede **vídeo** e o aviso **"sem caução"**;
- todo pedido novo nasce com um **contrato** (modelo `v1`) aceito pelo locatário, ao pedir, e pelo locador, antes de aceitar o pedido; depois do pagamento, o contrato ganha o **anexo de identificação**;
- conta com contrato é **anonimizada** em vez de apagada, e os registros do aluguel ficam guardados por 5 anos.

Desenho: `docs/superpowers/specs/2026-12-07-protecao-alugueis-design.md`. Plano: `docs/superpowers/plans/2026-12-08-entrega-1-base-legal.md`. Textos para o usuário: `public/termos-de-uso.html`, `public/politica-privacidade.html` e o modelo `v1` dentro de `supabase/migrations/20261217_contrato_aluguel.sql`.

### 13.2 Ressalva jurídica

"Nunca ser responsabilizado" não é garantível. O AlugApp cobra 10% e processa o pagamento, o que o aproxima do modelo "Mercado Livre" na jurisprudência. O CDC anula cláusulas que excluem responsabilidade (art. 25 e art. 51, I). O desenho **reduz o risco e documenta a diligência**. Os textos finais (Termos de Uso, modelos de contrato, Política de Privacidade) devem ser revisados por advogado ou professor de Direito. Até essa revisão, os três levam a marca `RASCUNHO: revisar com advogado antes de publicar`.

### 13.3 Banco de dados: tabelas, colunas e funções novas

| Migration | O que cria ou muda |
|---|---|
| `20261215_termos_uso.sql` | `users.aceite_termos_em` e `users.aceite_termos_versao` (o app não consegue alterar: gatilho `trg_users_termos_protege`); `termos_versao_vigente()` devolve `'2026-12-v1'`; `aceitar_termos(p_versao)` grava a data e a versão; `criar_perfil_cadastro(..., p_versao_termos)` grava o aceite no cadastro |
| `20261216_anuncio_protecao.sql` | `item.valor_reposicao`, `item.diaria_atraso`, `item.exige_video`, `item.aviso_sem_caucao_aceito_em`; `categoria.sugere_video`; gatilho `trg_item_protecao` (anúncio novo sem reposição ou sem aviso é recusado; a hora do aviso é a do servidor; a diária de atraso vazia vira a diária do anúncio); `admin_definir_sugere_video(p_idcategoria, p_sugere)`, só Admin, com auditoria |
| `20261217_contrato_aluguel.sql` | Tabelas `modelo_contrato` e `contrato_aluguel`; coluna `solicitacao_aluguel.hash_contrato_visto`; RPCs e gatilhos abaixo |
| `20261218_guarda_exclusao.sql` | `users.anonimizado_em`; `usuario_tem_contrato(p_iduser)`; `privado.anonimizar_usuario` (usada por `admin_delete_user` e pela exclusão da própria conta, `delete_user_account`, agora versionada com a mesma assinatura); `admin_delete_user` passa a devolver `'anonimizado'` ou `'excluido'`, e `admin_delete_item`, `'excluido_logico'` ou `'excluido'`; conta com aluguel em andamento não pode ser excluída; a anonimização grava valores neutros nas colunas obrigatórias (nome "Usuário removido", e-mail `removido.<id>@anonimizado.invalid`, telefone `removido-<id>`, CPF e gênero vazios, nascimento 1900-01-01), bane a conta, limpa o login (e-mail, telefone, metadados, senha, tokens, sessões, identidades, MFA) e mantém o `cpf_hash` (impede recadastro com o mesmo CPF); a versão antiga `delete_user_account()` sem parâmetro perde todas as permissões |

**`modelo_contrato`**: modelos com marcadores `{{...}}`, um único vigente (`v1`, número 1). Depois de publicado, o texto não muda (`trg_modelo_contrato_imutavel`): texto novo é versão nova.

**`contrato_aluguel`** (um por pedido, chave `idsolicitacao` com `on delete restrict`):

- cópia final do texto aceito, versão do modelo e **valores congelados em centavos** (aluguel, reposição, diária de atraso) e `exige_video`. Prazos e tetos leem daqui, nunca do anúncio;
- aceites: `aceite_locatario_em` / `aceite_locatario_ip` (gravados no pedido) e `aceite_locador_em` / `aceite_locador_ip` (gravados por `aceitar_contrato`). O IP vem de `cf-connecting-ip`; se não houver, do **último** valor de `x-forwarded-for`. É dado auxiliar, nunca prova única;
- **três hashes SHA-256** (hex, texto em UTF-8): `hash_sha256` (texto do contrato aceito), `anexo_hash_sha256` (anexo visível) e `anexo_completo_hash_sha256` (anexo completo antes de cifrar);
- **anexo de identificação**, gravado quando o pagamento é aprovado (status `aprovado` ou posterior), em duas versões gravadas juntas:
  - `anexo_identificacao`, visível às duas partes: nome completo e CPF mascarado `***.456.789-**` (ocultos os 3 primeiros dígitos e os 2 verificadores);
  - `anexo_completo_cifrado`, só para o AlugApp: nome completo e CPF inteiro, cifrado como `users.cpf` (`enc:v1:`, chave `cpf_chave` do Vault; abre com `privado.decifrar_cpf`). Fica no contrato, então continua guardado depois que a conta é anonimizada. É fornecido só quando a lei exigir;
- o app lê o contrato por **grant de coluna**: não lê os IPs, `anexo_completo_cifrado` nem `anexo_completo_hash_sha256` (com o nome e os 6 dígitos do meio do CPF, esse hash revelaria o CPF inteiro em poucas tentativas). No app, ler as colunas pelo nome: `select('*')` falha;
- imutável (`trg_contrato_aluguel_imutavel`): o aceite do locador e o anexo entram uma vez; o resto nunca muda. Só o papel `postgres` apaga (`trg_contrato_aluguel_sem_apagar`, também para TRUNCATE).

**RPCs** (executáveis por `authenticated` e `service_role`):

| Função | O que faz |
|---|---|
| `previa_contrato(p_iditem, p_inicio, p_fim)` | Devolve `{ texto, hash, versao }` para o app mostrar antes do pedido. Recusa anúncio sem valor de reposição ou sem o aviso de caução |
| `aceitar_contrato(p_idsolicitacao, p_hash)` | Aceite do locador, só com o pedido pendente e o hash igual ao gravado. Pode ser chamada de novo sem mudar data nem IP |
| `contrato_aceito_locador(p_idsolicitacao)` | `true` quando o locador já aceitou |
| `versao_contrato_aluguel(p_idsolicitacao)` | Número da versão do contrato do pedido (nulo em pedido sem contrato) |

**Funções internas** (schema `privado`, sem acesso do app): `hash_texto`, `formatar_brl`, `formatar_cpf`, `mascarar_cpf`, `cifrar_texto`, `ip_requisicao`, `chamada_do_servidor`, `montar_texto_contrato`.

**Gatilhos em `solicitacao_aluguel`**:

- `trg_solicitacao_regras_contrato` (BEFORE INSERT e UPDATE): pedido do app sem `hash_contrato_visto` → `'Atualize o AlugApp para pedir este aluguel.'`; o hash não muda depois do pedido; aceitar um pedido com contrato sem o aceite do locador → `'Leia e aceite o contrato antes de aceitar o pedido.'`;
- `trg_00_solicitacao_cria_contrato` (primeiro AFTER INSERT): regenera o texto com o valor já recalculado pelo servidor e cria o contrato com o aceite do locatário. Hash diferente → `'O contrato foi atualizado. Revise e aceite de novo.'` e o pedido não é gravado;
- `trg_solicitacao_contrato_anexo` (AFTER UPDATE OF status): gera o anexo quando o pagamento é aprovado. Se falhar, só registra um aviso (nunca impede a confirmação do pagamento) e tenta de novo na próxima mudança de status.

Pedidos feitos antes da `20261217` não têm contrato e seguem as regras de antes.

**No app:** `src/lib/termos.ts` e `src/components/AceiteTermos.tsx` (tela de aceite dos Termos, antes de entrar no app); campos novos em `src/components/FormAnuncio.tsx` (`CadastrarItem` e `EditarItem`) e o cartão "Categorias que sugerem vídeo" no Admin; `src/lib/contrato.ts` e `src/components/ModalContrato.tsx` (prévia e aceite no `DetalhesItem`, aceite do locador e botão "Ver contrato" no `Chat`); mensagens de anonimização no Admin (`src/lib/admin.ts`).

### 13.4 Script de teste

`supabase/testes/teste_base_legal.sql` roda no SQL Editor (colar tudo e rodar). Ele cria os próprios usuários de teste (e-mail `@exemplo.invalid`), anúncios e pedidos dentro de sub-blocos que são desfeitos no fim (`errcode = 'P0001'`): nenhuma linha real é usada ou alterada e nada fica gravado. Pré-requisito: pelo menos 1 categoria.

| Seção | O que testa |
|---|---|
| 1. Termos de Uso | O app não altera o aceite direto na tabela; versão desatualizada é recusada; aceite da versão vigente grava data e versão; visitante não aceita |
| 2. Anúncio protegido | Anúncio sem reposição ou sem aviso é recusado; hora do aviso é a do servidor; diária de atraso herdada; não volta a nulo; só Admin muda a categoria |
| 3. Contrato | Prévia com hash estável e sem CPF; nome com acento e aspas; hash diferente; app antigo sem hash; anúncio sem reposição; aceite do locador; pedido antigo sem contrato; contrato imutável e invisível a terceiros; canal de moderação; anexo com CPF mascarado, cópia completa cifrada e hashes |
| 4. Guarda e exclusão | Conta com contrato é anonimizada pelo Admin e pela própria pessoa (nome "Usuário removido", e-mail e telefone trocados por marcadores, `cpf_hash` mantido, login bloqueado, contrato, pagamentos e mensagens preservados); conta com aluguel em andamento é recusada; pedido com contrato não é apagado; conta sem contrato é excluída como antes |

**Resultado esperado:** todas as linhas com situação **OK**, e a linha "Seção N executada até o fim" de cada uma das 4 seções com `ok`. Se essa linha vier com erro, a seção parou no meio; se vier "ausente", a seção nem chegou ao fim. Nos dois casos é falha.

A linha "Apagar o contrato de um aluguel" (service_role) usa `set role service_role`. Se vier "permission denied to set role", o papel `postgres` do projeto não pode assumir `service_role`: o teste não rodou, mas não é falha da migration.

### 13.5 Roteiro de publicação

Só existe o banco de produção, com pagamentos reais. Quem aplica as migrations e roda o script é o dono do produto, no SQL Editor.

**Antes de aplicar**

1. **Textos jurídicos:** em 08/12/2026 o dono decidiu publicar os Termos de Uso, o modelo `v1` (dentro da `20261217`) e a Política de Privacidade sem revisão de advogado, e as marcas de rascunho foram retiradas. Depois de aplicado, o texto do `v1` não muda: uma revisão futura vira um modelo novo (`v2`), e Termos novos sobem a versão (`2026-12-v2`).
2. Se a publicação não acontecer em 08/12/2026, trocar a data de "Última atualização" dos Termos e da Política para o dia da publicação.
3. Conferir os anúncios antes da `20261216`:

   ```sql
   select count(*) from public.item where valor_reposicao < 1;
   ```

   Esperado: `0`. Se der erro de coluna inexistente, a coluna ainda não existe e não há o que conferir. Se vier mais que 0, não aplicar e avisar quem implementou.

**Aplicar, nesta ordem** (cada arquivo inteiro, um por vez; cada um roda dentro de `begin; ... commit;`, então um erro desfaz só aquele arquivo: parar e avisar):

1. `supabase/migrations/20261214_agendamentos_mp.sql`
2. `supabase/migrations/20261215_termos_uso.sql`
3. `supabase/migrations/20261216_anuncio_protecao.sql`
4. `supabase/migrations/20261217_contrato_aluguel.sql`
5. `supabase/migrations/20261218_guarda_exclusao.sql`

`20261215_entrega_retirada.sql` e `20261219_conta_mp_consulta_restrita.sql` **já estão aplicadas em produção: não reaplicar.**

Cada migration tem o rollback em `supabase/rollback/<mesmo nome>_rollback.sql`. O rollback da `20261217` para com erro se já houver contrato gravado (são registros legais).

**Testar:** rodar `supabase/testes/teste_base_legal.sql` e conferir o resultado da seção 13.4 (todas OK, nenhuma seção ausente). Falha é corrigida antes de seguir.

**Publicar o site e o Android novo junto, logo depois das migrations:**

- site: merge na `main` (o Vercel publica a partir dela);
- Android: build novo na Play Store.

O motivo: depois da `20261216`, o app antigo não consegue criar anúncio, porque não manda o valor de reposição (`'Informe o valor de reposição do item.'`). Depois da `20261217`, o app antigo não consegue pedir aluguel (`'Atualize o AlugApp para pedir este aluguel.'`), e o locador não consegue aceitar pedido com contrato (`'Leia e aceite o contrato antes de aceitar o pedido.'`), porque o app antigo não tem o aceite do contrato. Anúncios antigos sem valor de reposição não recebem pedidos até o locador completar o anúncio: vale avisar os locadores.

**Depois de publicar (checklist)**

- [ ] Termos e Política no ar com a data do dia da publicação (publicados sem revisão de advogado, por decisão do dono em 08/12/2026).
- [ ] Num aceite real, pelo celular e pelo navegador, conferir no SQL Editor o IP gravado:

  ```sql
  select idsolicitacao, aceite_locatario_em, aceite_locatario_ip, aceite_locador_em, aceite_locador_ip
  from public.contrato_aluguel
  order by aceite_locatario_em desc
  limit 5;
  ```

  Esperado: o IP do aparelho, não o do proxy do Supabase. Se gravar o do proxy, registrar como limitação (o IP é dado auxiliar).
- [ ] Os aluguéis em andamento sem contrato (em 08/12/2026, um `aprovado` e um `aguardando_pagamento`) continuam seguindo as regras de antes.
- [ ] Um pedido novo pelo app gera o contrato, o locador aceita o contrato antes de aceitar o pedido e, depois do pagamento, "Ver contrato" mostra o anexo com o CPF mascarado (casos CT-057 e CT-058 do QASE).

### 13.6 Riscos conhecidos

- **Fotos guardadas por mais tempo que o prometido:** a Entrega 2 traz o job que apaga os arquivos das provas novas (bucket `evidencias`, seção 14). As fotos dos aluguéis sem contrato ou com contrato `v1` ficam no bucket público `items` (`rental/...`) e esse job não as apaga: elas continuam guardadas por mais tempo do que os Termos e a Política dizem.
- **Troca da chave `cpf_chave` do Vault:** além de `users.cpf`, é preciso cifrar de novo `contrato_aluguel.anexo_completo_cifrado`. Sem isso, a cópia completa do anexo deixa de abrir.
- **Prazo de 5 anos:** só o papel `postgres` apaga contrato. O primeiro contrato completa 5 anos em 2031; até lá, o job anual que apaga os registros vencidos precisa estar agendado.
- **Modalidade fora do contrato:** a modalidade (entrega ou retirada) não aparece no texto do `v1`. Se o dono decidir que deve entrar, vira um modelo novo.

---

## 14. Proteção dos aluguéis — Entrega 2 (Provas)

### 14.1 Objetivo

Em aluguéis com contrato `v2` ou maior, a entrega (locador), o recebimento e a devolução (locatário) só avançam com **provas feitas na hora pela câmera do app**: uma foto e, quando o contrato tem `exige_video`, também um vídeo de até 60 s em que a pessoa diz em voz alta o código de 4 dígitos mostrado na tela. Cada prova fica no bucket **privado** `evidencias`, com o **SHA-256** do arquivo, o **horário do servidor**, o **carimbo de tempo RFC 3161** (TSA gratuita) e prazo de guarda. Aluguéis sem contrato ou com contrato `v1` continuam com o modal de foto de antes.

Desenho: seções 5.0, 5.2, 5.5 e 7 de `docs/superpowers/specs/2026-12-07-protecao-alugueis-design.md`. Plano: `docs/superpowers/plans/2026-12-08-entrega-2-provas.md` (com os ajustes de `docs/superpowers/plans/PROGRESSO.md`).

O texto "o que as provas provam" é o mesmo nos Termos (seção 7), na tela de provas (`TEXTO_O_QUE_AS_PROVAS_PROVAM` em `src/lib/evidencias.ts`) e, na Entrega 3, no dossiê:

> Esta prova mostra que o arquivo, com a impressão digital indicada, foi enviado pela conta indicada entre a emissão do código e o registro no servidor, e que não foi alterado desde então. Com carimbo de tempo, uma entidade independente confirma que a impressão digital existia naquele horário. A prova não garante que o arquivo foi capturado pela câmera do app, quem segurava o celular, nem que o item mudou de mãos.

### 14.2 Banco, Storage e Edge Functions

| Migration | O que cria ou muda |
|---|---|
| `20261221_evidencias.sql` | Bucket `evidencias` (privado, até 10 MB, só `image/jpeg`, `video/webm` e `video/mp4`, **nenhuma** política de storage para clientes); tabela `evidencia` (as partes leem as provas já registradas; só o servidor escreve); `solicitacao_aluguel.encerrado_em` (gatilho, base da guarda); funções `evidencia_iniciar_server`, `evidencia_registrar_server`, `evidencia_tsa_server`, `evidencia_caminho_para_leitura`, `evidencias_para_apagar` (só `service_role`) e `evidencias_completas(p_idsolicitacao, p_momento)`; modelo de contrato `v2` vigente (o `v1` continua guardado); Termos `2026-12-v2` em `termos_versao_vigente()` |
| `20261222_evidencias_maquina_estados.sql` | `fn_solicitacao_protege_colunas`: em contrato `v2` ou maior, `aprovado → aguardando_entrega`, `aguardando_entrega → em_andamento` e `em_andamento → aguardando_devolucao` exigem `evidencias_completas` ('Registre as provas da entrega/do recebimento/da devolução antes de continuar.'); sem contrato ou `v1`, a regra de foto de antes |

Cada migration tem o rollback em `supabase/rollback/<mesmo nome>_rollback.sql`.

**Edge Functions** (detalhes, segredos e agendamentos em `supabase/functions/README.md`):

| Função | Quem chama | O que faz |
|---|---|---|
| `evidencia-iniciar` | App | Cria a prova (com o código de 4 dígitos, no vídeo) e devolve a URL assinada de upload, sem upsert |
| `evidencia-registrar` | App | Baixa o arquivo, confere tipo e tamanho, calcula o SHA-256, grava a hora do servidor (até 15 min depois de iniciar) e pede o carimbo de tempo; arquivo inválido ou prazo vencido → apaga o arquivo e responde 422 |
| `evidencia-url` | App | URL assinada de leitura por 5 minutos, só para as partes |
| `evidencias-manutencao` | pg_cron (`x-internal-secret`) | `tsa` (carimbo pendente, a cada hora), `apagar` (arquivos fora do prazo, 1x/dia às 03:00 UTC), `limpar_pendentes` (provas iniciadas e nunca registradas há mais de 1 dia, 1x/dia às 03:30 UTC) |

### 14.3 No app

- `src/lib/gravacao.ts`: formato do vídeo (`video/webm;codecs=vp8,opus`, `video/webm` ou, no Safari, `video/mp4`), câmera traseira em 720p, ~1 Mbps, limite de 60 s.
- `src/lib/evidencias.ts`: `iniciarProva`, `enviarProva` (inicia, envia o arquivo com o tipo base, sem `;codecs=`, e registra), `listarProvas` (colunas pelo nome), `urlProva`, `provasPendentes`. Envio que cai pode ser repetido com a mesma prova dentro dos 15 min ("Tentar de novo"); depois disso, ou com o arquivo recusado, aparece a mensagem do servidor e "Gravar de novo" (ou "Tirar outra foto").
- `src/components/CameraCaptura.tsx`: câmera ao vivo (sem seletor de arquivo nem galeria). Foto = quadro do vídeo em JPEG (lado maior até 1920 px); vídeo = `MediaRecorder` com o código em letras grandes, contador e parada sozinha em 60 s. Libera a câmera e o microfone ao capturar e ao fechar. Mensagens: 'Permita o acesso à câmera e ao microfone para continuar.' e 'Este navegador não grava vídeo. Use o app AlugApp ou o Google Chrome.'
- `src/components/RegistroProvas.tsx`: o que falta no momento, câmera para cada item, "Enviando...", e `onConcluido` quando tudo está registrado. No vídeo, a prova começa antes de gravar (o código vem do servidor).
- `src/components/ListaProvas.tsx` ("Ver provas"): cada prova com o momento, a conta, o horário do servidor, a impressão digital (12 primeiros caracteres e a completa), "Carimbo de tempo: sim/pendente", "Abrir" (URL assinada) ou "Arquivo apagado (prazo de guarda)".
- `src/pages/Chat.tsx`: decide pela versão do contrato do aluguel (`versao_numero` do resumo já carregado; se o resumo não veio, lê o contrato antes). `v2` ou maior: "Registrar provas da entrega", "Confirmar Recebimento" e "Informar Devolução" abrem o `RegistroProvas` e, no fim, fazem a mesma mudança de status de antes, sem `foto_*_url`; o cartão ganha "Ver provas" e, nos status ativos, "Registrar prova extra" (momento `livre`). Sem contrato ou `v1`: o modal de foto de antes, sem mudança. Os dois modais abrem dentro do Chat (nada novo na barra inferior).
- Termos `2026-12-v2` (`VERSAO_TERMOS` em `src/lib/termos.ts`): todos aceitam de novo ao entrar.
- Android (`mobile/android/app/src/main/AndroidManifest.xml`): `CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS` e `android.hardware.camera` com `required="false"`. A WebView do Capacitor pede a câmera e o microfone na hora de usar.
- Textos: Termos (seção 7, "Provas do aluguel"), Política de Privacidade (imagem, voz e ambiente; finalidade; quem acessa; guarda; armazenamento privado), regras do anúncio (`DetalhesItem`, `CadastrarItem`), Central de Ajuda e avisos de status (`App.tsx`).

### 14.4 Script de teste

`supabase/testes/teste_provas.sql` roda no SQL Editor, no mesmo formato de `teste_base_legal.sql` (usuários, anúncios e pedidos do próprio script, desfeitos no fim). Confere: quem pode iniciar cada prova e em que etapa; prazo de 15 min; `evidencias_completas` com e sem vídeo; a máquina de estados em `v2`, `v1` e sem contrato; que o app não lê provas alheias, não escreve em `evidencia` e não vê o bucket; `encerrado_em`; e a escolha dos arquivos a apagar (91 dias sim, 89 não). **Resultado esperado:** todas as linhas OK.

### 14.5 Roteiro de publicação

Só existe o banco de produção. Quem aplica as migrations, roda o script e publica as funções é o dono do produto.

**Antes de publicar (checklist)**

- [ ] **Android real:** gravar foto e vídeo da entrega num aparelho Android com o build novo (`getUserMedia` e `MediaRecorder` na WebView do Capacitor 8): o app pede câmera e microfone, mostra o código, para em 60 s, envia e o cartão mostra "Ver provas"; negar a permissão mostra a mensagem e não muda o status (casos CT-059 e CT-060 do QASE).
- [ ] **Cota de Storage:** comparar a cota do plano do Supabase com o volume esperado. Vídeo até 10 MB e foto até 5 MB por prova (as fotos do app ficam bem menores, em geral abaixo de 1 MB); um aluguel com vídeo pede 3 fotos e 3 vídeos (até ~33 MB), mais as provas extras; os arquivos ficam 90 dias depois do fim do aluguel (1 ano em reclamação sem acordo, a partir da Entrega 3).
- [ ] **TSA gratuita respondendo** (`https://freetsa.org/tsr`, ou `TSA_URL`): sem ela, a prova fica "Carimbo de tempo: pendente" e o job `tsa` tenta de novo a cada hora. Conferir depois da primeira prova real:

  ```sql
  select count(*) from public.evidencia where registrado_em is not null and tsa_em is null;
  ```

  Esperado: 0 depois de algumas horas.
- [ ] **Textos jurídicos:** Termos `2026-12-v2`, modelo `v2` (dentro da `20261221`) e Política publicados sem revisão de advogado, por decisão do dono em 08/12/2026, como na Entrega 1 (sem marca de rascunho). Trocar a data de "Última atualização" dos Termos e da Política para o dia da publicação.
- [ ] **Play Console:** atualizar "Segurança dos dados" com fotos, vídeos e gravações de áudio (provas do aluguel).

**Aplicar, nesta ordem** (cada arquivo inteiro, um por vez; um erro desfaz só aquele arquivo: parar e avisar):

1. `supabase/migrations/20261221_evidencias.sql`
2. `supabase/migrations/20261222_evidencias_maquina_estados.sql`

**Testar:** rodar `supabase/testes/teste_provas.sql` (seção 14.4). Falha é corrigida antes de seguir.

**Publicar as Edge Functions** (com a pasta `_shared` inteira):

```bash
npx supabase functions deploy evidencia-iniciar
npx supabase functions deploy evidencia-registrar
npx supabase functions deploy evidencia-url
npx supabase functions deploy evidencias-manutencao --no-verify-jwt
```

**Agendamentos:** depois de publicar `evidencias-manutencao`, rodar no SQL Editor os três `cron.schedule` de `supabase/functions/README.md` (`pg_cron`, `pg_net` e o segredo `mp_worker_internal_secret` no Vault já existem no projeto). Conferir em `cron.job` (três linhas `evidencias-*`) e, depois da primeira execução, em `net._http_response` (status 200).

**Publicar o site e o Android novo junto, logo depois das migrations e das funções.** O motivo: depois da `20261221`, os aluguéis novos nascem com contrato `v2`, e o app antigo só sabe mandar foto pelo modal de antes, que o banco recusa ('Registre as provas da entrega antes de continuar.'); além disso, os Termos vigentes passam a ser `2026-12-v2` e o app antigo tenta registrar o aceite da `v1`. O app novo antes das migrations também não serve: pediria o aceite dos Termos `v2` a um banco que ainda não os conhece.

**Depois de publicar**

- [ ] Os aluguéis em andamento com contrato `v1` ou sem contrato continuam com a foto de antes.
- [ ] Um aluguel novo, pago, passa pela entrega, pelo recebimento e pela devolução com as provas, e "Ver provas" mostra as provas das duas partes com "Carimbo de tempo: sim".

### 14.6 Riscos conhecidos

- **A captura ao vivo é uma barreira de interface:** a URL assinada aceita qualquer arquivo do tipo e tamanho certos. O texto "o que as provas provam" diz isso; o código falado e o horário do servidor limitam a janela.
- **Navegadores sem gravação de vídeo** (iPhone antigo, alguns navegadores embutidos): mostram 'Este navegador não grava vídeo. Use o app AlugApp ou o Google Chrome.' e o aluguel com vídeo obrigatório não avança nesse aparelho.
- **Prova de vídeo iniciada e abandonada:** a linha nasce antes da gravação (por causa do código). As que nunca são registradas somem com `limpar_pendentes` depois de 1 dia.
- **Guarda de 1 ano em reclamação:** só existe a partir da Entrega 3; até lá, todos os arquivos das provas são apagados 90 dias depois do fim do aluguel.

## 15. Proteção dos aluguéis — Entrega 3 (Reclamação)

### 15.1 Objetivo

Em aluguéis com contrato `v3` ou maior, qualquer parte abre uma **reclamação** dentro das janelas do contrato; as partes trocam até 3 propostas (72 h cada); o dinheiro só se move com um valor que quem paga propôs ou aceitou: **indenização** paga pelo Mercado Pago, sem taxa do AlugApp (reclamação do locador), ou **estorno parcial** do pagamento do aluguel no valor acordado (reclamação do locatário), ou **pagamento por fora** confirmado por quem recebe. Sem acordo, cada parte gera um **dossiê em PDF**. Recebimento e devolução se confirmam sozinhos em 48 h; estornos automáticos que falham dão 72 h ao locador; quem descumpre fica **restrito** até quitar; o Admin só lê, não move dinheiro.

Desenho: seções 2, 5.0, 5.3, 5.5, 6, 7, 9 e 10 de `docs/superpowers/specs/2026-12-07-protecao-alugueis-design.md`. Plano: `docs/superpowers/plans/2026-12-08-entrega-3-reclamacao.md`, com os ajustes de `docs/superpowers/plans/PROGRESSO.md` (migrations somadas de 2 dias, AUT somados de 13, sem marca de rascunho, taxa paga pelo locador: o teto do locatário é o valor do aluguel e não existem `config_protecao` nem `devolver_taxa_alugapp`). Textos para o usuário: Termos `2026-12-v3` (seção 6), Política de Privacidade e o modelo de contrato `v3` (dentro da `20261223`).

### 15.2 Banco

| Migration | O que cria ou muda |
|---|---|
| `20261223_reclamacao_base.sql` | Status `em_reclamacao`; marcos `entrega_registrada_em`, `recebido_em`, `devolucao_informada_em`; `users.restrito_por_acordo_desde`; tabelas `reclamacao` e `reclamacao_proposta` (só leitura para as partes e o Admin); tetos `teto_reclamacao_centavos` e `dias_atraso_aluguel`; `item_ocupado` (o aceite do pedido também o usa: o locador não aceita outro pedido enquanto o item está com o locatário durante a reclamação); modelo de contrato `v3` vigente e `termos_versao_vigente()` = `'2026-12-v3'` |
| `20261224_reclamacao_rito.sql` | RPCs `abrir_reclamacao`, `responder_proposta`, `acrescentar_dano`, `registrar_devolucao_reclamacao`, `contestar_devolucao`; `privado.reclamacao_encerrar` (conclui o aluguel quando a última reclamação termina); tabela `dossie_gerado`; avisos `privado.notificar` |
| `20261225_reclamacao_dinheiro.sql` | Tabelas `reclamacao_pagamento` (indenização e estorno do acordo) e `estorno_automatico` (desistência que falhou, pagamento após cancelamento, pagamento duplicado; `valor_centavos` e `descumprido_em`); `privado.atualizar_restricao`; webhook da indenização (`mp_processar_indenizacao_server`, referência `ind-<id>`; grava em `reclamacao_pagamento` o meio pago e a tarifa real do Mercado Pago, que só o webhook escreve; líquido abaixo do acordado, como na indenização paga com o saldo da conta pelo checkout de Pix, gera o alerta `indenizacao_liquido_menor` (info); paga pelo app com um pagamento por fora informado e ainda sem resposta, o acordo fecha e gera o alerta `indenizacao_possivel_pagamento_em_dobro` e o aviso `acordo_possivel_pagamento_em_dobro` às duas partes); estorno do acordo ou estorno automático feito pelo Mercado Pago (acordos-executar, reembolso pelo webhook ou `registrar_resultado_estorno_server`) com a devolução por fora informada e ainda sem resposta: o estorno fica feito, com o alerta `estorno_possivel_pagamento_em_dobro` e o mesmo aviso às duas partes; `mp_processar_pagamento_server` a partir da versão de `20261220_z` (cada fim de mediação e cada nova disputa no mesmo pagamento são processados; repetição do mesmo evento não muda nada); pagamento por fora (negativa de quem recebe: ver "Casos especiais do dinheiro" abaixo); pausa da reclamação com o pagamento em disputa no Mercado Pago; reembolso total do pagamento do aluguel, com ou sem disputa (ver abaixo); reembolso que cobre o estorno do acordo (base: `reclamacao.estorno_reembolsado_antes_centavos`, gravada quando o acordo é fechado) cumpre o acordo, mesmo feito pelo locador direto no Mercado Pago; com o estorno da desistência em aberto (pendente, falhou, recebimento do por fora negado ou descumprido sem quitação), o aluguel não segue, só pode ser cancelado; o por fora confirmado cancela o pedido; o reembolso pelo webhook quita o estorno |
| `20261226_jobs_protecao.sql` | Jobs de confirmação automática (recebimento e devolução, 48 h), validação da devolução registrada, propostas vencidas, lembretes de prazo (24 h antes) e guarda de 5 anos (o registro de aluguel com acordo ou estorno automático em aberto fica, inclusive o estorno com o recebimento do por fora negado; o mesmo vale para limpar o `cpf_hash` da conta anonimizada, `privado.tem_acordo_em_aberto`); `evidencias_para_apagar` com a guarda de 1 ano em reclamação sem acordo ou com acordo descumprido; aviso `provas_serao_apagadas` 30 dias antes de apagar os arquivos pela regra de 1 ano |
| `20261227_restricao_conta.sql` | Restrição da conta por acordo ou estorno descumprido (Task 7, feita em paralelo; ver o cabeçalho da migration): quem está restrito não pede, não aceita, não anuncia nem renova anúncio, e o pedido que fez antes não pode ser aceito (`pedido_pode_ser_aceito`; o locador vê só "Este pedido não pode ser aceito no momento."). Quem tem pedido pendente nos anúncios de quem ficou restrito recebe o aviso `pedido_locador_indisponivel`. `anuncio_aceita_pedidos` e `pedido_pode_ser_aceito` são só para quem entrou. O Admin pode remover uma restrição com `admin_remover_restricao(p_idusuario, p_motivo)`, auditada como `remove_restricao`: as dívidas que restringem naquele momento ficam marcadas (`restricao_dispensada_em` em `reclamacao` e `estorno_automatico`) e não restringem mais; qualquer outro descumprimento restringe de novo. Avisos `restricao_aplicada` (diz que a conta não pede, não aceita, não anuncia nem renova anúncio, e que os pedidos já feitos não podem ser aceitos) e `restricao_removida` (o mesmo texto para acordo e estorno quitados; a remoção pelo Admin tem texto próprio) |
| `20261228_dossie.sql` | `dados_dossie_server` e `registrar_dossie_server` (só `service_role`): dados do PDF com o anexo **mascarado**, sem IP dos aceites, até 10 dossiês por pessoa e reclamação por hora |
| `20261229_receita_liquida.sql` | `insights.v_receita_aluguel` (valor do locador − estornado ao locatário + indenização aprovada no Mercado Pago, em centavos; a indenização entra pelo valor recebido, o pago menos a tarifa real, quando a tarifa está gravada, e pelo acordado quando não está); `insights.v_fato_solicitacoes` e `insights.v_fato_itens` com `em_reclamacao` ("Em reclamação") entre os aceitos e as colunas novas `reembolsado`, `indenizacao` e `receita_liquida` (nos itens, só `receita_liquida`) no fim; as colunas antigas não mudam |

**Casos especiais do dinheiro** (as mesmas regras do contrato `v3`, cláusulas 8, 11 e 12, e dos Termos, itens 5, 6.5 e 6.6):

- **Reembolso total pelo Mercado Pago** (todo o pagamento do aluguel devolvido ao locatário, com ou sem disputa): as reclamações abertas pelo locatário que ainda estão sem acordo terminam como `resolvida_no_mp`, e ninguém aceita mais um acordo de estorno nesse aluguel. As reclamações abertas pelo locador continuam, com 72 h novas para responder e para pagar. Antes, isso só valia para a reclamação pausada pela disputa.
- **Por fora negado num acordo que ainda não foi descumprido:** a reclamação termina sem acordo (`sem_acordo`), sem restrição automática, com o fato no dossiê.
- **Por fora negado num acordo ou estorno já descumprido:** a negativa só é registrada; a restrição continua e quem paga pode informar de novo um pagamento por fora (ou quitar pelo app).
- **Por fora negado num estorno automático que ainda não foi descumprido** (`recebimento_negado`): sem restrição automática; o locador pode tentar o estorno de novo pelo app (`tentar_estorno_de_novo`; se falhar, volta a `recebimento_negado`, sem prazo) **ou** informar de novo um pagamento por fora (o estorno volta a `falhou`, com 72 h para a resposta). Na **desistência**, enquanto o estorno estiver em aberto, o aluguel não segue: só pode ser cancelado. No Chat, o cartão do estorno mostra "Tentar de novo" e "Paguei por fora" ao locador; depois de "Não recebi" num acordo ou estorno já descumprido, quem paga vê de novo "Paguei por fora" (`porForaAguardandoResposta`), e o "Não recebi" de cada caso diz o que acontece.

Cada migration tem o rollback em `supabase/rollback/<mesmo nome>_rollback.sql` (desfazer na ordem inversa).

**Tipos de aviso** (`notificacoes_app`), com a categoria do Perfil (`categoriaDoTipo` em `src/lib/preferenciasNotificacao.ts`) e o visual em `NOTIFICACAO_VISUAL_CONFIG` (`src/lib/notificacoes.ts`):

| Categoria | Tipos |
|---|---|
| Pedidos e aluguéis (rito e pedido parado) | `reclamacao_aberta`, `reclamacao_proposta`, `reclamacao_acordo`, `reclamacao_sem_acordo`, `reclamacao_devolucao_registrada`, `reclamacao_devolucao_contestada`, `reclamacao_pausada`, `reclamacao_retomada`, `recebimento_confirmado_automatico`, `aluguel_concluido_automatico`, `pedido_locador_indisponivel` (visual "Pedido parado", a quem espera resposta num anúncio de quem ficou restrito) |
| Pagamentos (dinheiro) | `acordo_pagamento_pendente`, `acordo_cumprido`, `acordo_descumprido`, `por_fora_oferecido`, `por_fora_negado`, `estorno_automatico_falhou`, `reclamacao_resolvida_mp`, `acordo_possivel_pagamento_em_dobro` |
| Sem categoria (aparecem sempre, mesmo com tudo desligado no Perfil) | Avisos de prazo (`TIPOS_AVISO_PRAZO`): `prazo_reclamacao_24h`, `prazo_reclamacao_vencido`, `confirmacao_automatica_24h`, `provas_serao_apagadas`. Avisos de restrição (`TIPOS_AVISO_RESTRICAO`): `restricao_aplicada`, `restricao_removida`, para que quem desliga Pagamentos não deixe de saber que a conta ficou restrita |

### 15.3 Edge Functions

Detalhes e agendamentos em `supabase/functions/README.md`. Todas sobem com a pasta `_shared` **inteira** (`mp.ts`, `split.ts`, `acordo_regras.ts`, `auth.ts`, `dossie_secoes.ts` e os demais): `mp.ts` importa `split.ts` e `acordo_regras.ts`.

| Função | Novo ou mudou | O que faz |
|---|---|---|
| `mp-criar-pagamento-indenizacao` | nova (com JWT) | Checkout da indenização: valor acordado + tarifa do meio, `marketplace_fee = 0`, token do locador, `external_reference` `ind-<id>`. Sem conta do locador → libera o pagamento por fora; erro ao ler a conta no banco (`erro_leitura`) ou ao renovar o token → 503, sem liberar |
| `acordos-executar` | nova (`--no-verify-jwt`, `x-internal-secret`) | Estornos do acordo e automáticos com o token do locador; acordos vencidos: consulta o Mercado Pago e só então marca descumprimento (a única peça que marca). Resposta 408, 409, 429 ou 5xx do Mercado Pago e erro ao ler a conta do locador no banco são indefinidos: nada é registrado e a próxima execução confere. As listas reservam cada linha entregue (`processando_ate`: 15 min; 6 h o estorno já descumprido) e começam pelas não entregues há mais tempo; prazo vencido só entra 1 h depois e sem webhook do pagamento na fila, e `marcar_descumprido_server` confere de novo com a mesma folga de 1 h |
| `dossie-gerar` | nova (com JWT) | Monta o PDF, grava o SHA-256 e devolve o arquivo |
| `mp-estornar-pagamento` | mudou | Sem estorno pelo Admin; desistência que falha vira estorno automático; pagamento que já tem estorno automático é recusado com 409 (nova tentativa só pelo "Tentar de novo" do Chat); resposta 408, 409, 429 ou 5xx do Mercado Pago e erro ao ler a conta do locador → 503, sem registrar falha |
| `mp-webhook-worker` | mudou (`_shared/mp.ts`) | Pagamento `ind-<id>` vai para `mp_processar_indenizacao_server`, com o meio pago e a tarifa real (`fee_details`); o caminho do pagamento do aluguel não muda |
| `mp-reconcile` | mudou (`_shared/mp.ts`) | Mesmo roteamento do worker; expira os pagamentos pendentes antes das indenizações; confere no máximo 20 indenizações por execução, as de checkout mais recente e sem pagamento aprovado registrado |

### 15.4 No app

- **Chat:** `src/components/reclamacao/` (abrir, propor, responder, devolução, pagar, tentar de novo, por fora, dossiê) e `src/lib/reclamacoes.ts`. Nada novo na barra inferior: tudo abre dentro do Chat.
- **Chat, estorno da desistência que falha:** o estorno da desistência que falha não muda o status do aluguel, então o Chat relê os estornos daquele aluguel na hora (`refreshKey` de `ReclamacoesDoAluguel`), e "Registrar provas da entrega" e "Confirmar Recebimento" ficam travados. A outra parte relê em tempo real com qualquer aviso novo do aluguel em `notificacoes_app` (o locador recebe `estorno_automatico_falhou` quando quem alugou desiste) e, sem aviso (quem alugou, quando o locador desiste), ao voltar para o app. O aviso de erro de leitura dos estornos segue a versão do contrato lida pelo Chat, também no status aprovado.
- **Status `em_reclamacao`:** rótulo "Em reclamação" (`STATUS_ALUGUEL_CONFIG`), conta como aluguel em aberto (`STATUS_ALUGUEL_ATIVOS_E_PENDENTES`: anúncio e conversa não podem ser apagados), entra em "Em andamento" no Histórico e em "Em curso" no Dashboard.
- **Restrição no Chat:** relida a cada carga, ao voltar para o app, quando as reclamações de um aluguel são relidas e com os avisos `restricao_aplicada` e `restricao_removida`; a faixa "Conta restrita" e o "Aceitar" desabilitado somem sem recarregar a página. Quem pediu e ficou restrito vê a faixa no pedido pendente (o pedido parou). Se quem pediu está restrito, o locador vê "Este pedido não pode ser aceito no momento." antes de abrir o contrato.
- **Dashboard:** receita líquida por aluguel = valor do locador (já sem a taxa do AlugApp) − estornado ao locatário (`transacao_aluguel.valor_reembolsado_centavos`) + indenização do acordo aprovada no Mercado Pago, pelo valor recebido (o pago menos a tarifa real, quando o webhook a gravou; sem ela, o acordado; `indenizacaoRecebidaCentavos`). Na visão do locatário, a mesma conta sobre o que ele pagou. Pagamento por fora não entra.
- **Avisos:** o aviso genérico "Aluguel concluído" não se repete quando o servidor já mandou o aviso da reclamação ou da conclusão automática (`TIPOS_QUE_CONCLUEM`, `App.tsx`).
- **Admin, aba Aluguéis:** `src/components/AdminReclamacoes.tsx` lista reclamações (aluguel, quem abriu, motivos, status, teto, acordo, prazo atual) e estornos automáticos (origem, status, valor, tentativas, último erro, descumprimento e quitação), **só para leitura**, sem nenhum botão de dinheiro (`src/lib/adminReclamacoes.ts`).
- **Termos `2026-12-v3`** (`VERSAO_TERMOS` em `src/lib/termos.ts`): todos aceitam de novo ao entrar.
- Testes Jest da entrega: `[AUT-203]` a `[AUT-232]` (AUT-212 e 213 são da restrição), `[AUT-243]` a `[AUT-250]` (correções das revisões; AUT-243 e 244 são do modal "Solicitar Aluguel" e das denúncias no Admin) e `[AUT-251]` a `[AUT-256]` (Chat: estorno da desistência que falha, erro de leitura no status aprovado, restrição relida com a tela aberta e pagamento por fora informado de novo depois do "Não recebi").

### 15.5 Scripts de teste

Rodar no SQL Editor, depois de aplicar todas as migrations da entrega. Todos só criam e alteram linhas próprias, dentro de sub-blocos desfeitos (`errcode = 'P0001'`). **Resultado esperado:** todas as linhas OK e a linha "Seção N executada até o fim" com `ok` em cada seção.

| Script | O que confere |
|---|---|
| `supabase/testes/teste_reclamacao.sql` | Seção 1 base (status, marcos, tetos, aceite com o item retido pela reclamação, contrato v3, inclusive os textos das cláusulas 8, 11, 12 e 13: desistência em aberto, reembolso total, por fora negado e restrição); 2 rito; 3 dinheiro do acordo (indenização, estornos, por fora, pausa no Mercado Pago); 4 prazos automáticos, lembretes e guarda; 5 restrição da conta (o que o restrito pode e não pode, aviso a quem espera resposta, textos dos avisos de restrição aplicada e removida, remoção pelo Admin) |
| `supabase/testes/teste_dossie.sql` | Quem gera o dossiê, quando, o limite por hora e o conteúdo (anexo mascarado, sem IP) |
| `supabase/testes/teste_receita_liquida.sql` | `v_receita_aluguel`, `v_fato_solicitacoes` e `v_fato_itens`: estorno descontado, indenização aprovada somada, indenização pendente fora, "Em reclamação" aceito e o app sem acesso às views |

Depois da `20261223`, a seção 1 de `teste_provas.sql` mostra o modelo `v3` e os Termos `v3`: é o esperado.

### 15.6 Roteiro de publicação

Só existe o banco de produção, com pagamentos reais. O app Android **não** é pré-requisito: o dono decidiu publicar só o site.

**Atenção à ordem:** aplicar o SQL **logo antes do merge**. Assim que a `20261223` entra, o banco exige os Termos `2026-12-v3`, e o site antigo ainda mostra os `v2`. Deixar a janela entre o SQL e o site o mais curta possível.

**Antes de publicar (checklist)**

- [ ] **Sandbox do Mercado Pago** (seção 7 do desenho), antes de publicar as funções que movem dinheiro:
  1. Estorno parcial em pagamento com `marketplace_fee`: quanto sai do saldo do locador e se o Mercado Pago devolve a ele a parte proporcional da taxa do AlugApp. Se não devolver, registrar como **limitação conhecida** (seção 15.7): o código não tem chave para mudar isso.
  2. Preferência com `marketplace_fee = 0` aceita no Checkout Pro com o token do locador (indenização).
  3. Estorno total automático de pagamento duplicado e de pagamento após cancelamento, com o token do locador.
  4. Estorno parcial em pagamento sob mediação falha, e a reclamação fica `pausada_mp`.
  5. Erro devolvido pelo Mercado Pago quando o prazo de estorno venceu, para conferir `erroEstornoEhTecnico` (`supabase/functions/_shared/acordo_regras.ts`).
  6. O token da plataforma (`MP_ACCESS_TOKEN`) consegue ler um pagamento com split do vendedor (`GET /v1/payments/{id}` de um pagamento criado com o token do locador)? É a consulta que `acordos-executar` faz para conferir um estorno vencido quando o token do locador não serve (acesso revogado ou conta desconectada). Se não conseguir, vale a limitação da seção 15.7 (locador que revoga o acesso e deve um estorno).
  7. Formato da lista `refunds` em `GET /v1/payments/{id}` (Pix e cartão): a lista vem sempre, mesmo vazia? Cada estorno traz `status` (`approved`, `in_process`, `pending`, `rejected`, `cancelled`)? Um estorno de Pix ainda em processamento aparece com status não final? E a resposta 2xx do `POST /v1/payments/{id}/refunds` traz o `status` do estorno criado? `acordos-executar` trata a lista ausente ou um status desconhecido como estorno em processamento (indefinido): se a lista não vier, nenhum estorno sai e cada linha gera o alerta `estorno_indefinido` em 24 h. Nesse caso, ajustar `estornoEmProcessamentoNoMp` e `resultadoEstornoCriado` (`supabase/functions/_shared/acordo_regras.ts`) antes de publicar.
- [ ] No painel das Edge Functions, conferir que o código em produção de cada função é o da main antes de publicar por cima.
- [ ] Trocar a data de "Última atualização" dos Termos e da Política para o dia da publicação.

**Aplicar, nesta ordem** (cada arquivo inteiro, um por vez; um erro desfaz só aquele arquivo: parar e avisar):

1. `supabase/migrations/20261223_reclamacao_base.sql`
2. `supabase/migrations/20261224_reclamacao_rito.sql`
3. `supabase/migrations/20261225_reclamacao_dinheiro.sql`
4. `supabase/migrations/20261226_jobs_protecao.sql`
5. `supabase/migrations/20261227_restricao_conta.sql`
6. `supabase/migrations/20261228_dossie.sql`
7. `supabase/migrations/20261229_receita_liquida.sql`

**Testar:** `teste_reclamacao.sql`, `teste_dossie.sql` e `teste_receita_liquida.sql` (seção 15.5). Falha é corrigida antes de seguir.

**Publicar as Edge Functions**, com a pasta `_shared` inteira, nesta ordem:

1. `mp-webhook-worker` e `mp-reconcile` (precisam rotear `ind-<id>` antes da primeira indenização);
2. `mp-estornar-pagamento`;
3. `acordos-executar` (`--no-verify-jwt`);
4. `dossie-gerar`;
5. `mp-criar-pagamento-indenizacao`, por último, porque cria pagamentos.

**Merge** (o site é publicado pelo merge).

**Agendamentos**, no SQL Editor, depois das funções (`pg_cron`, `pg_net` e o segredo `mp_worker_internal_secret` no Vault já existem):

- o bloco comentado no fim de `20261226_jobs_protecao.sql`: `reclamacao-confirmar-recebimentos`, `reclamacao-concluir-devolucoes`, `reclamacao-validar-devolucoes`, `reclamacao-expirar-propostas` (a cada 15 min), `reclamacao-lembrar-prazos` (de hora em hora) e `guarda-apagar-registros` (dia 1 de cada mês);
- o bloco de `supabase/functions/README.md` (seção "Entrega 3 — reclamação"): `acordos-executar-estornos` (a cada 10 min) e `acordos-executar-vencidos` (a cada 30 min).

Conferir em `cron.job` (8 linhas novas) e, depois da primeira execução, em `cron.job_run_details` (jobs SQL) e `net._http_response` (status 200 das chamadas a `acordos-executar`).

**Depois de publicar**

- [ ] Um aluguel novo nasce com contrato `v3` e os Termos pedem o aceite da `v3`.
- [ ] Os aluguéis com contrato `v1`, `v2` ou sem contrato continuam sem reclamação pelo app.
- [ ] O Admin, na aba Aluguéis, mostra as listas de reclamações e de estornos automáticos.
- [ ] Os alertas do Mercado Pago no Admin mostram o tipo novo `estorno_indefinido` (warning; `detalhes` com `tipo`, `id`, `valor_centavos`, `indefinido_desde`, `motivo` e `acao`).

### 15.7 Riscos conhecidos

- **Taxa do AlugApp no estorno parcial:** depende do item 1 da lista de sandbox. Se o Mercado Pago não devolver ao locador a parte da taxa, o locador perde essa parte no estorno do acordo. Fica registrado como limitação conhecida.
- **Indenização paga com o saldo da conta Mercado Pago:** o checkout de Pix também aceita o saldo, cuja tarifa pode ser maior que a cobrada de quem paga. O locador recebe o valor pago menos a tarifa real; quando isso fica abaixo do acordado, o acordo continua cumprido e o Admin recebe o alerta `indenizacao_liquido_menor` (info), com o meio, a tarifa e a diferença. Nada é cobrado de novo de ninguém.
- **Pagamento em dobro:** se quem paga informa um pagamento por fora e, antes da resposta de quem recebe, o valor também sai pelo Mercado Pago (o locatário paga um checkout de indenização criado antes; ou o estorno do acordo ou um estorno automático, como o da desistência, sai pelo acordos-executar ou pelo reembolso no Mercado Pago), o acordo ou o estorno fica cumprido pelo Mercado Pago. As duas partes recebem o aviso `acordo_possivel_pagamento_em_dobro` e o Admin, o alerta `indenizacao_possivel_pagamento_em_dobro` (indenização) ou `estorno_possivel_pagamento_em_dobro` (estorno); a devolução, se houver, é combinada entre as partes (o app não move esse dinheiro).
- **Locador que revoga o acesso do AlugApp ao Mercado Pago e deve um estorno** (do acordo ou automático): para marcar o estorno vencido como descumprido, `acordos-executar` precisa ler o pagamento no Mercado Pago. Sem o token do locador, tenta com o token do AlugApp; se esse token não enxergar o pagamento (item 6 da lista de sandbox, seção 15.6), a consulta não responde (`sem_consulta`), nada é marcado e o locador pode nunca ser restrito. O estorno continua em aberto no Chat, sem restrição automática.
- **Estorno manual no painel do Mercado Pago ao mesmo tempo que o app:** `acordos-executar` consulta o pagamento (o total reembolsado e a lista `refunds`) e, logo depois, pede o estorno. Se o locador estornar à mão no painel nos poucos segundos entre a consulta e o pedido, os dois estornos podem sair no estorno parcial do acordo (no estorno total, o Mercado Pago não devolve mais que o valor do pagamento). O que passar do acordado é combinado entre as partes; o app não move esse dinheiro. Limitação conhecida, sem correção no código.
- **Estorno com resultado indefinido:** sem resposta, 408, 409, 429 ou 5xx do Mercado Pago, estorno ainda em processamento lá ou leitura que falhou não contam tentativa nem mudam a chave de idempotência (tratar como falha poderia pagar em dobro). Não há prazo para isso acabar: depois de 24 h seguidas, o Admin recebe um alerta `estorno_indefinido` (um por período; o próximo resultado definido limpa o período e resolve o alerta) e confere o pagamento no painel do Mercado Pago. O Admin não estorna pelo app. No prazo vencido, o estorno em processamento faz o app esperar, sem alerta.
- **Webhook preso na fila:** um job de `mp_webhook_queue` em `processando` há mais de 2 h (contadas de `proxima_tentativa_em`) deixa de segurar a marcação de descumprimento, que ainda consulta o Mercado Pago antes de marcar. Na indenização, só segura a notificação de pagamento ainda desconhecido da conta do locador (a notificação não traz a referência `ind-<id>`): uma notificação desconhecida da mesma conta, de outro assunto, ainda pode atrasar a marcação até ser processada.
- **Desistência com a conta do locador desconectada em contrato anterior à v3:** o estorno automático não é registrado (o Admin vê o alerta `estorno_falhou_recebedor`) e a resposta diz que o estorno sai quando o locador reconectar; nada pede o estorno sozinho depois da reconexão: a parte pede o cancelamento de novo.
- **Pagamento por fora informado de novo depois do recebimento negado:** o locador pode informar outra vez, e o locatário recebe um novo aviso a cada vez. Enquanto o locatário não responde, o estorno fica `falhou` com o por fora informado: nada vence nem restringe, e o aluguel continua parado pela desistência. O recebimento negado conta como acordo em aberto (o registro e o `cpf_hash` ficam) só por 5 anos a partir da negativa; depois, segue a guarda normal.
- **Receita líquida:** conta a indenização paga pelo Mercado Pago, não a paga por fora; pelo valor recebido (pago menos a tarifa real) quando a tarifa está gravada; sem ela, pelo acordado. A regra é a mesma nos relatórios (`insights.v_receita_aluguel`) e no painel do app (`indenizacaoRecebidaCentavos`, AUT-250). Depois de 5 anos, a guarda apaga `reclamacao_pagamento`, e a indenização some da receita líquida desses aluguéis antigos.
- **Views de insights:** `v_fato_solicitacoes` parte da versão de `20261125_mercadopago_pagamentos.sql` (a que a `20261201` tomou como vigente): `aguardando_pagamento` conta como pendente, não como aceito.

## 16. Proteção dos aluguéis — Entrega 4 (Reputação e denúncia)

### 16.1 Objetivo

Mostrar no perfil público e no cartão do pedido só **fatos registrados no AlugApp** (aluguéis realizados, acordos não cumpridos no prazo e quitados depois, CPF informado), sem nota calculada e sem bloqueio automático; e deixar qualquer pessoa logada **denunciar uma avaliação**, com o Admin decidindo remover ou manter, sempre com motivo e auditoria.

Desenho: seções 5.4, 9 e 10 de `docs/superpowers/specs/2026-12-07-protecao-alugueis-design.md`. Plano: `docs/superpowers/plans/2026-12-08-entrega-4-reputacao.md`, com os ajustes de `docs/superpowers/plans/PROGRESSO.md` (migrations `20261230`, `20261231` e `20270101`; testes Jest AUT-233 a AUT-242; sem marca de rascunho). Textos para o usuário: Termos `2026-12-v4` (seções 9, "Reputação", e 10, "Avaliações e denúncias") e Política de Privacidade (item 3.2 e tabelas dos itens 2.1, 3.1 e 6).

### 16.2 Banco

| Migration | O que cria ou muda |
|---|---|
| `20261230_reputacao_factual.sql` | `reputacao_factual(p_idusuario)` (security definer, só `authenticated`): devolve `{ alugueis_realizados, acordos_descumpridos, acordos_quitados_depois, cpf_informado }`, ou nulo para conta inexistente ou anonimizada. Aluguel realizado = `concluido`, fora da moderação e com `recebido_em` ou sem nenhuma reclamação (aluguéis anteriores à Entrega 3). Acordo não cumprido = reclamação em `acordo_descumprido` em que a pessoa é quem paga; continua contando depois de quitado. Estorno automático descumprido não entra. `cpf_informado` = `cpf_hash` preenchido. Depende da Entrega 3 e para com erro sem ela |
| `20261231_denuncia_avaliacao.sql` | **Já em produção desde 09/12/2026** (publicada com a Entrega 2). Tabela `avaliacao_denuncia` (seção 3.1), `denunciar_avaliacao`, `admin_decidir_denuncia_avaliacao` e o gatilho `trg_avaliacao_fecha_denuncias` (avaliação apagada por outro caminho encerra as denúncias abertas dela como `removida`) |
| `20270101_termos_v4.sql` | `termos_versao_vigente()` = `'2026-12-v4'` (mesma assinatura e grants da v3). Para com erro sem a `20261230` ou com os Termos ainda em `v1`/`v2`; só troca se a vigente é a `v3` ou a `v4` |

Cada migration tem o rollback em `supabase/rollback/<mesmo nome>_rollback.sql` (desfazer na ordem inversa: `20270101` antes de `20261230`).

A limpeza das denúncias decididas há mais de 5 anos está no job `job_apagar_registros_vencidos()` da `20261226` (Entrega 3), com `to_regclass`, e roda no agendamento mensal `guarda-apagar-registros`. As denúncias abertas não são apagadas.

### 16.3 Edge Functions

Nenhuma Edge Function nova nem alterada nesta entrega.

### 16.4 No app e testes

- **Selo:** `src/components/SeloReputacao.tsx` e `src/lib/reputacao.ts` (frases fixas e o rodapé "Fatos registrados no AlugApp. O AlugApp confere só os dígitos do CPF e não garante nenhum usuário."). Aparece no `PerfilPublico` e, para o locador, no cartão do pedido pendente no Chat ("Sobre <primeiro nome>"). Sem os dados (conta anonimizada, erro ou função ausente), o selo não aparece.
- **Denúncia:** botão "Denunciar" nas avaliações (`AvaliacoesUsuario`) e `ModalDenunciarAvaliacao` (`src/lib/avaliacoes.ts`); no Admin, filtro "Só denunciadas" e a decisão com motivo (`src/lib/admin.ts`, seção 6.16).
- **Termos `2026-12-v4`** (`VERSAO_TERMOS` em `src/lib/termos.ts`): todos aceitam de novo ao entrar.
- Testes Jest da entrega: `[AUT-233]` a `[AUT-242]` (AUT-242 confere a versão `2026-12-v4`) e `[AUT-244]` (denúncias que não carregam no Admin).
- Script SQL: `supabase/testes/teste_reputacao.sql`. A **seção 1** é a da reputação (roda depois da Entrega 3 e da `20261230`). A **seção 2**, da denúncia, já rodou em produção em 09/12/2026 (33 linhas OK) e pode rodar de novo. **Resultado esperado:** todas as linhas OK e "Seção N executada até o fim" com `ok`.
- Casos manuais no QASE: CT-065 (locador vê os fatos do locatário no pedido), CT-066 (usuário denuncia e Admin remove) e CT-067 (Admin mantém a avaliação denunciada).

Depois da `20270101`, a seção 1 de `teste_provas.sql` e a seção 1 de `teste_base_legal.sql` continuam mostrando outra versão dos Termos (esperado, como nas entregas anteriores). A linha dos Termos de `teste_reclamacao.sql` aceita a `v3` ou a `v4`.

### 16.5 Roteiro de publicação

Só existe o banco de produção. A publicação é **só pela Vercel** (merge na main): o app Android não é prioridade e não é pré-requisito.

**Antes de publicar (checklist)**

- [ ] A Entrega 3 está aplicada (`20261223` a `20261229`): a `20261230` depende de `reclamacao` e de `solicitacao_aluguel.recebido_em`, e a `20270101` exige os Termos `v3`.
- [ ] **Textos:** Termos `2026-12-v4` e Política publicados sem revisão de advogado e sem marca de rascunho, por decisão do dono (como nas entregas anteriores). Trocar a data de "Última atualização" dos Termos e da Política para o dia da publicação, se mudar.

**Aplicar, nesta ordem** (cada arquivo inteiro, um por vez; um erro desfaz só aquele arquivo: parar e avisar):

1. `supabase/migrations/20261230_reputacao_factual.sql`
2. `supabase/migrations/20270101_termos_v4.sql`

A `20261231_denuncia_avaliacao.sql` já está em produção: não aplicar de novo.

**Testar:** `supabase/testes/teste_reputacao.sql` (seção 1; a seção 2 também pode rodar) e o bloco de conferência no fim da `20270101` (`termos_versao_vigente()` = `2026-12-v4`). Falha é corrigida antes de seguir.

**Merge** logo depois do SQL (o site é publicado pela Vercel no merge). Assim que a `20270101` entra, o banco exige o aceite da `v4`, e o site antigo ainda tenta registrar a `v3` ("Versão dos Termos desatualizada. Recarregue a página."). Deixar a janela entre o SQL e o site o mais curta possível.

**Depois de publicar**

- [ ] Ao entrar, o app pede o aceite dos Termos `2026-12-v4`; depois do aceite, não pede de novo.
- [ ] O perfil público mostra o selo de fatos, sem nota.
- [ ] No pedido pendente, o locador vê "Sobre <nome>" com os fatos do locatário.
- [ ] Denunciar e decidir uma avaliação de teste (CT-066 e CT-067).

### 16.6 Riscos conhecidos

- **"CPF não informado" quase não aparece:** `users.cpf` é obrigatório e o gatilho de `users` sempre preenche `cpf_hash`; a frase fica para contas antigas ou casos fora do cadastro normal (testada no Jest, AUT-234).
- **Aluguéis anteriores à Entrega 3** contam como realizados quando concluídos sem reclamação, mesmo sem `recebido_em`.
- **Denúncias decididas** só são apagadas depois de 5 anos se o agendamento `guarda-apagar-registros` (Entrega 3) estiver ativo.
