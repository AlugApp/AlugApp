# Supabase Edge Functions — Mercado Pago / API de Orders (M12)

## Funções

| Função | JWT Usuário | Descrição |
| :--- | :---: | :--- |
| `mp-criar-pagamento` | Sim | Cria ordem do **Checkout Pro** via `POST /v1/orders` (`type: "online"`, `processing_mode: "manual"`) usando valores lidos exclusivamente do PostgreSQL (`Zero Trust`). |
| `mp-webhook-ingest` | Não (`--no-verify-jwt`) | **Zona 1 (< 500ms):** valida `x-signature` (HMAC SHA-256 em tempo constante, convertendo `data.id` alfanumérico `ORD...` para lowercase no manifest), janela de replay (5 min), formato Webhooks (`order` / `payment`), `live_mode` e persiste na `mp_webhook_queue`. |
| `mp-webhook-worker` | Interno (`x-internal-secret`) | **Zona 2:** reserva lote com `FOR UPDATE SKIP LOCKED`, confirma via `GET /v1/orders/{id}` (ou `/v1/payments/{id}` por compatibilidade, timeout 5s, `404` -> DLQ após 2 tentativas curtas, backoff exponencial em `5xx`) e chama `mp_processar_pagamento_server`. |
| `mp-reconcile` | Interno (`x-internal-secret`) | **Etapa 8:** reconcilia pedidos em `aguardando_pagamento` via `GET /v1/orders?external_reference=...&begin_date=...&end_date=...` e executa `mp_expirar_pagamentos_pendentes()`. |
| `mp-estornar-pagamento` | Sim | Dispara estorno oficial na API de Orders (`POST /v1/orders/{id}/refund`) para cancelamentos pré-entrega. |

## Secrets obrigatórios (configurar separados para Sandbox e Produção)

> Na **API de Orders**, o Access Token de Sandbox do painel também usa o prefixo `APP_USR-...` (diferencie do ambiente de Produção pela aba **Teste** vs **Produção**). Nunca use `REACT_APP_` para nenhum secret do Mercado Pago.

```bash
npx supabase secrets set \
  MP_ENV=sandbox \
  MP_ACCESS_TOKEN="APP_USR-..." \
  MP_WEBHOOK_SECRET="..." \
  MP_WEBHOOK_MAX_AGE_SECONDS=300 \
  MP_WORKER_INTERNAL_SECRET="..." \
  APP_PUBLIC_URL="http://localhost:3000"
```

## Deploy

```bash
npx supabase functions deploy mp-criar-pagamento
npx supabase functions deploy mp-webhook-ingest --no-verify-jwt
npx supabase functions deploy mp-webhook-worker --no-verify-jwt
npx supabase functions deploy mp-reconcile --no-verify-jwt
npx supabase functions deploy mp-estornar-pagamento
```

## Checklist no Painel do Mercado Pago (API de Orders)

1. Em **Suas integrações → Configuração de webhooks**: cadastrar URL HTTPS `https://qpoecvsparsmarnraskz.supabase.co/functions/v1/mp-webhook-ingest` e marcar o evento **`Orders` / `Pedidos`** (`type: "order"`).
2. Copiar a **Assinatura Secreta** da tela de Webhooks para `MP_WEBHOOK_SECRET` (diferente do `Access Token` e do `Client Secret`).
3. Testar no Sandbox se retries de webhook renovam `ts` ou mantêm o `ts` original; mesmo se mantiverem o original, a função `mp-reconcile` (a cada 30 min) recupera qualquer evento perdido.
