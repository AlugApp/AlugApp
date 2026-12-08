# Supabase Edge Functions — Mercado Pago Marketplace Split (V1)

## Funções

| Função | JWT Usuário | Descrição |
| :--- | :---: | :--- |
| `mp-oauth-iniciar` | Sim | Gera `state` assinado HMAC-SHA256 e devolve a URL oficial OAuth do Mercado Pago para o locador vincular sua conta antes de fechar aluguéis. |
| `mp-oauth-callback` | Não (`--no-verify-jwt`) | Valida `state`, troca `code` em `POST /oauth/token`, cifra tokens com Vault em `privado.contas_recebedor` e redireciona (`303 See Other`) para URL limpa. |
| `mp-criar-pagamento` | Sim | Recebe `{ idsolicitacao, metodo_escolhido, origem }`, recalcula o total no servidor (valor do anúncio + tarifa do meio; a taxa de 10% do AlugApp vai no `marketplace_fee` e sai do valor do locador), trava `payment_methods` + parcelas do anúncio e cria Checkout Pro (`/checkout/preferences`) com `marketplace_fee` usando o token do locador. |
| `mp-retorno-checkout` | Não (`--no-verify-jwt`) | Bounce `303 See Other` descartando parâmetros do checkout para `APP_PUBLIC_URL` ou `/retorno-pagamento.html` (app Android). |
| `mp-webhook-ingest` | Não (`--no-verify-jwt`) | **Zona 1 (< 500ms):** valida `x-signature` (HMAC SHA-256), replay (5 min), `live_mode` e enfileira eventos `payment`/`order` em `mp_webhook_queue`. |
| `mp-webhook-worker` | Interno (`x-internal-secret`) | **Zona 2:** confirma na API do MP (token do locador via `payload.user_id` ou legado `MP_ACCESS_TOKEN`), extrai `fee_details` e executa `mp_processar_pagamento_server`. |
| `mp-reconcile` | Interno (`x-internal-secret`) | Reconcilia cobranças pendentes (Split `/v1/payments/search` + fallback legado `/v1/orders`) e executa `mp_expirar_pagamentos_pendentes()`. |
| `mp-estornar-pagamento` | Sim | Estorna pagamento pré-entrega usando token do locador; se falhar (saldo insuficiente/OAuth revogado), trava o cancelamento e abre alerta crítico `estorno_falhou_recebedor` para o Admin. |
| `mp-sync-tarifas` | Admin ou Interno | Rotina diária (1x/dia via cron ou botão no Admin) que consulta `/v1/payment_methods` + `/installments`, audita `fee_details` recentes e alerta divergências em `mp_alertas`. |

## Secrets obrigatórios

```bash
npx supabase secrets set \
  MP_ENV=sandbox \
  MP_ACCESS_TOKEN="APP_USR-..." \
  MP_CLIENT_ID="..." \
  MP_CLIENT_SECRET="..." \
  MP_OAUTH_STATE_SECRET="..." \
  MP_WEBHOOK_SECRET="..." \
  MP_WEBHOOK_MAX_AGE_SECONDS=300 \
  MP_WORKER_INTERNAL_SECRET="..." \
  APP_PUBLIC_URL="https://alugapp.vercel.app"
```

## Deploy

```bash
npx supabase functions deploy mp-oauth-iniciar
npx supabase functions deploy mp-oauth-callback --no-verify-jwt
npx supabase functions deploy mp-criar-pagamento
npx supabase functions deploy mp-retorno-checkout --no-verify-jwt
npx supabase functions deploy mp-webhook-ingest --no-verify-jwt
npx supabase functions deploy mp-webhook-worker --no-verify-jwt
npx supabase functions deploy mp-reconcile --no-verify-jwt
npx supabase functions deploy mp-estornar-pagamento
npx supabase functions deploy mp-sync-tarifas --no-verify-jwt
```

## Checklist no Painel do Mercado Pago

1. Em **Suas integrações → Configuração do app / Redirect URI OAuth**: cadastrar `https://qpoecvsparsmarnraskz.supabase.co/functions/v1/mp-oauth-callback`.
2. Em **Suas integrações → Webhooks**: cadastrar `https://qpoecvsparsmarnraskz.supabase.co/functions/v1/mp-webhook-ingest` e marcar **`Pagamentos` (`payment`)** (além de `order` para legado).
3. Configurar cron diário (pg_cron / GitHub Action) chamando `mp-sync-tarifas` com `x-internal-secret`.
