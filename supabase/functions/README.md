# Supabase Edge Functions — Mercado Pago Marketplace Split (V1)

## Funções

| Função | JWT Usuário | Descrição |
| :--- | :---: | :--- |
| `mp-oauth-iniciar` | Sim | Gera `state` assinado HMAC-SHA256 e devolve a URL oficial OAuth do Mercado Pago para o locador vincular sua conta antes de fechar aluguéis. |
| `mp-oauth-callback` | Não (`--no-verify-jwt`) | Valida `state`, troca `code` em `POST /oauth/token`, cifra tokens com Vault em `privado.contas_recebedor` e redireciona (`303 See Other`) para URL limpa. |
| `mp-criar-pagamento` | Sim | Recebe `{ idsolicitacao, metodo_escolhido, origem }`, recalcula o total no servidor (valor do anúncio + tarifa do meio; a taxa de 10% do AlugApp vai no `marketplace_fee` e sai do valor do locador), trava `payment_methods` + parcelas do anúncio e cria Checkout Pro (`/checkout/preferences`) com `marketplace_fee` usando o token do locador. |
| `mp-retorno-checkout` | Não (`--no-verify-jwt`) | Bounce `303 See Other` descartando parâmetros do checkout para `APP_PUBLIC_URL` ou `/retorno-pagamento.html` (app Android). |
| `mp-webhook-ingest` | Não (`--no-verify-jwt`) | **Zona 1 (< 500ms):** valida `x-signature` (HMAC SHA-256), replay (5 min), `live_mode` e enfileira eventos `payment`/`order` em `mp_webhook_queue`. |
| `mp-webhook-worker` | Interno (`x-internal-secret`) | **Zona 2:** confirma na API do MP (token do locador via `payload.user_id` ou legado `MP_ACCESS_TOKEN`), extrai `fee_details` e executa `mp_processar_pagamento_server`; pagamento com `external_reference` `ind-<idreclamacao>` (indenização de acordo) vai para `mp_processar_indenizacao_server` (`processPaymentViaRpc`, `_shared/mp.ts`), com o meio pago (`payment_method_id`, `payment_type_id`) e a tarifa real (`fee_details`). |
| `mp-reconcile` | Interno (`x-internal-secret`) | Reconcilia cobranças pendentes (Split `/v1/payments/search` + fallback legado `/v1/orders`), executa `mp_expirar_pagamentos_pendentes()` e depois reconcilia as indenizações de acordo ainda não pagas que já têm checkout e nenhum pagamento aprovado registrado (busca `ind-<id>` com o token do locador; no máximo 20 por execução, as de checkout mais recente). |
| `mp-estornar-pagamento` | Sim | Desistência antes da entrega: estorno total com o token do locador, pedido só pelas partes do aluguel (em `aguardando_entrega`, só pelo locador). **O Admin não estorna.** Se falhar (saldo insuficiente/OAuth revogado), trava o cancelamento, abre o alerta `estorno_falhou_recebedor` (o Admin só vê) e chama `registrar_falha_estorno_server(..., 'desistencia', ...)`: o locador é avisado e tem 72 h para tentar de novo ou pagar por fora. Quando o estorno automático não é registrado (contrato anterior à v3, por exemplo), `409` com “Tente de novo mais tarde”; se o motivo é a conta do locador desconectada (revogada ou sem Mercado Pago), o texto é “A conta do Mercado Pago do locador está desconectada. O estorno só pode ser feito depois que ele reconectar. O pedido não foi cancelado.”. Pagamento que já tem estorno automático → `409 { codigo: 'estorno_ja_registrado' }`, sem pedir outro estorno (nova tentativa só pelo "Tentar de novo" do Chat). Estorno que sai: um estorno automático do mesmo pagamento ainda em aberto fica feito. Resposta 408, 409, 429 ou 5xx do Mercado Pago, ou erro ao ler a conta do locador no banco → `503`, sem registrar falha. |
| `mp-criar-pagamento-indenizacao` | Sim | Recebe `{ idreclamacao, metodo_escolhido?, origem? }` (meio: `pix`, padrão, ou `cartao_credito` à vista). Só o locatário de reclamação aberta pelo locador, em `aguardando_pagamento` ou `acordo_descumprido` sem quitação (restrito consegue pagar; banido não). Valor = acordado no banco + tarifa do meio (`calcularSplitServerCentavos(valor, 0, ...)`), `marketplace_fee: 0`, token do locador, `external_reference` `ind-<id>`, vence no `prazo_pagamento_em` (a quitação não vence). Grava `reclamacao_pagamento` (`indenizacao`, `valor_centavos` = total cobrado) e devolve `{ checkout_url }`. Conta MP do locador ausente/revogada → `liberar_por_fora_server` e `409 { codigo: 'por_fora' }`; erro ao ler a conta no banco (`erro_leitura`) ou ao renovar o token → `503`, sem liberar. |
| `acordos-executar` | Interno (`x-internal-secret`) | `{ acao: 'estornos' }`: estorno parcial do acordo (`amount`), quitação por estorno e estorno total automático (desistência, pagamento após cancelamento, pagamento duplicado), com o token do locador, `X-Idempotency-Key` `<tipo>-<id>-<tentativas>` e resultado em `registrar_resultado_estorno_server`. `{ acao: 'vencidos' }`: prazo vencido → consulta o MP (busca `ind-<id>` ou `GET /v1/payments/{id}`) (só prazo vencido há mais de 1 h e sem webhook do pagamento na fila `mp_webhook_queue`) e só marca `marcar_descumprido_server` se o pagamento/estorno não existe lá; estorno automático já descumprido só é conferido para quitar. É a única peça que marca descumprimento. Resposta 408, 409, 429 ou 5xx do Mercado Pago e `erro_leitura` (conta do locador não lida no banco) são indefinidos: não contam tentativa nem mudam a chave; `registrar_estorno_indefinido_server` grava desde quando a linha está indefinida (`estorno_indefinido_desde` na reclamação, `indefinido_desde` no estorno automático; cada resultado definido limpa) e, com 24 h seguidas, um alerta `estorno_indefinido` (warning) para o Admin conferir no Mercado Pago. Estorno do pagamento ainda em processamento no MP (`refunds` de `GET /v1/payments/{id}` com status que não é `approved`, `rejected` nem `cancelled`, ou sem a lista) também é indefinido: sem novo pedido nem tentativa, e o vencido espera. Resposta 2xx do pedido de estorno: `approved` = feito, `rejected`/`cancelled` = recusa, outro status = indefinido (confere depois). As duas listas reservam cada linha entregue (`processando_ate`, 15 min; 6 h o estorno já descumprido, com `for update skip locked`) e começam pelas não entregues há mais tempo: linha que não se resolve não trava o limite de 20. |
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
npx supabase functions deploy mp-criar-pagamento-indenizacao
npx supabase functions deploy acordos-executar --no-verify-jwt
```

### Entrega 3 — reclamação (dinheiro do acordo)

Há pagamentos reais: antes de publicar, a lista de sandbox do Mercado Pago (Task 10 do
plano da Entrega 3) e, no painel, conferir que o código em produção de cada função é o
da main. Pelo painel (sem CLI), cada função sobe com a pasta `_shared` inteira
(`mp.ts`, `split.ts`, `acordo_regras.ts`, `auth.ts` e os demais módulos): `mp.ts` agora
importa `acordo_regras.ts`, então qualquer função que importa `mp.ts` precisa dele.

Ordem, depois de aplicadas as migrations da Entrega 3 (as RPCs `mp_processar_indenizacao_server`,
`registrar_falha_estorno_server`, `acordos_para_executar_server`, `registrar_resultado_estorno_server`,
`liberar_por_fora_server`, `acordos_vencidos_server` e `marcar_descumprido_server` precisam existir):

1. `mp-webhook-worker` e `mp-reconcile` (redeploy: mudou `processPaymentViaRpc` em `_shared/mp.ts`;
   precisam rotear `ind-<id>` antes de existir a primeira indenização).
2. `mp-estornar-pagamento` (redeploy: Admin sem estorno; falha da desistência vira estorno automático).
3. `acordos-executar` (nova, `--no-verify-jwt`).
4. `mp-criar-pagamento-indenizacao` (nova, com JWT): por último, porque cria pagamentos.
5. Agendamentos abaixo, no SQL Editor.

Agendamentos (`pg_cron` + `pg_net`, mesmo padrão de
`supabase/migrations/20261214_agendamentos_mp.sql`: URL do projeto no comando e o segredo
lido do Vault, `mp_worker_internal_secret`, nunca escrito no comando). Os estornos rodam a
cada 10 min em minutos defasados (5, 15, 25…) para não coincidirem com os vencidos (a cada
30 min, nos minutos 0 e 30). Rodar só depois do deploy de `acordos-executar`:

```sql
-- select cron.unschedule(jobid)
-- from cron.job
-- where jobname in ('acordos-executar-estornos', 'acordos-executar-vencidos');
--
-- select cron.schedule(
--   'acordos-executar-estornos',
--   '5-59/10 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://qpoecvsparsmarnraskz.supabase.co/functions/v1/acordos-executar',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mp_worker_internal_secret')
--     ),
--     body := '{"acao": "estornos"}'::jsonb,
--     timeout_milliseconds := 150000
--   );
--   $$
-- );
--
-- select cron.schedule(
--   'acordos-executar-vencidos',
--   '*/30 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://qpoecvsparsmarnraskz.supabase.co/functions/v1/acordos-executar',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mp_worker_internal_secret')
--     ),
--     body := '{"acao": "vencidos"}'::jsonb,
--     timeout_milliseconds := 150000
--   );
--   $$
-- );
--
-- Conferência:
--   select jobname, schedule, active from cron.job order by jobname;
--   select status_code, created, left(coalesce(content::text, error_msg, ''), 160)
--   from net._http_response order by created desc limit 5;
```

## Checklist no Painel do Mercado Pago

1. Em **Suas integrações → Configuração do app / Redirect URI OAuth**: cadastrar `https://qpoecvsparsmarnraskz.supabase.co/functions/v1/mp-oauth-callback`.
2. Em **Suas integrações → Webhooks**: cadastrar `https://qpoecvsparsmarnraskz.supabase.co/functions/v1/mp-webhook-ingest` e marcar **`Pagamentos` (`payment`)** (além de `order` para legado).
3. Configurar cron diário (pg_cron / GitHub Action) chamando `mp-sync-tarifas` com `x-internal-secret`.

# Provas do aluguel (Entrega 2)

Foto e vídeo de entrega, recebimento, devolução e provas extras, em aluguéis com contrato `v2` ou maior. Os arquivos ficam no bucket **privado** `evidencias` (nenhuma política de storage para clientes: o app envia por URL assinada de upload e lê por URL assinada de leitura). As linhas ficam na tabela `evidencia`, escrita só pelo servidor. As regras de participante, papel, etapa, versão do contrato e prazo de 15 min ficam no banco (RPCs `_server` da migration `20261221_evidencias`); as funções só falam com o Storage e com a TSA.

## Funções

| Função | JWT Usuário | Quem chama | Descrição |
| :--- | :---: | :--- | :--- |
| `evidencia-iniciar` | Sim | App | `{ idsolicitacao, momento, tipo: 'foto'\|'video', extensao?: 'jpg'\|'webm'\|'mp4' }` → `evidencia_iniciar_server` cria a prova (com o código de 4 dígitos, no vídeo) → `200 { id, codigo, path, token }` (`createSignedUploadUrl` do caminho, **sem upsert**). Recusa do banco → `409 { error }` com a mensagem do banco. |
| `evidencia-registrar` | Sim | App | `{ id }` → baixa o arquivo, confere tipo e tamanho (foto JPEG até 5 MB; vídeo WebM ou MP4 até 10 MB) e a assinatura dos bytes (JPEG `FF D8 FF`, WebM `1A 45 DF A3`, MP4 `ftyp`), calcula o SHA-256 e chama `evidencia_registrar_server` (horário do servidor) → `200 { sha256, registrado_em, carimbo }`. Depois pede o carimbo RFC 3161; se a TSA falhar, a prova vale assim mesmo (`carimbo: false`). Prova de outra pessoa ou inexistente → `404`; arquivo que não chegou (objeto não encontrado no Storage) → `404` (pode enviar de novo); arquivo inválido ("Formato de arquivo não aceito." quando os bytes não são do formato), prazo de 15 min vencido ou recusa do registro (errcode `22023`/`P0002`) → apaga o arquivo e responde `422 { error }`. Prova já registrada → `200` com o registro (pedido repetido). |
| `evidencia-url` | Sim | App | `{ id }` → `evidencia_caminho_para_leitura` → `200 { url }` (URL assinada de leitura, 300 s) ou `403` (não é parte do aluguel, prova não registrada ou arquivo já apagado); objeto ausente no Storage → `404`. |
| `evidencias-manutencao` | Interno (`x-internal-secret`) | pg_cron | `{ acao }` → `200 { processados }`. `tsa`: carimbo das provas registradas sem carimbo (até 50 por vez). `apagar`: `evidencias_para_apagar(100)`, apaga os arquivos do Storage e marca `arquivo_apagado_em` (as linhas ficam). `limpar_pendentes`: provas iniciadas e nunca registradas há mais de 1 dia (até 100 por vez): apaga o arquivo, se existir, e a linha. |

Respostas de erro: `401` sem sessão; `403` conta bloqueada ("Sua conta está bloqueada. Fale com o suporte do AlugApp."); `400` corpo inválido; `500` falha interna, inclusive erro do Storage que não é "objeto não encontrado" e erro do banco fora das recusas de regra (o arquivo enviado fica, e a pessoa pode tentar de novo dentro dos 15 min).

O envio não aceita upsert: um segundo envio para o mesmo caminho é recusado pelo Storage ("already exists"). Se isso acontecer depois de um envio que caiu, o arquivo já chegou: seguir para `evidencia-registrar`.

## Arquivos `_shared` usados

- As quatro: `_shared/mp.ts` (que importa `_shared/split.ts`), `_shared/evidencia_regras.ts` e `_shared/evidencia_servidor.ts`.
- `evidencia-iniciar`, `evidencia-registrar` e `evidencia-url` também usam `_shared/auth.ts`.

Publicar com a pasta `_shared` inteira. Nenhuma delas muda `mp.ts` nem `split.ts`.

## Secrets

- `TSA_URL` (opcional): ausente ou vazia usa `https://freetsa.org/tsr`. Pedido `application/timestamp-query`, prazo de 5 s.
- `MP_WORKER_INTERNAL_SECRET` (já existe): reaproveitado por `evidencias-manutencao`.
- `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` vêm do próprio Supabase.

```bash
# Só se for usar outra TSA:
npx supabase secrets set TSA_URL="https://..."
```

## Deploy

Depois de aplicar `20261221_evidencias` e `20261222_evidencias_maquina_estados`:

```bash
npx supabase functions deploy evidencia-iniciar
npx supabase functions deploy evidencia-registrar
npx supabase functions deploy evidencia-url
npx supabase functions deploy evidencias-manutencao --no-verify-jwt
```

## Agendamentos

Rodar no SQL Editor **depois** de publicar `evidencias-manutencao`. Mesmo padrão de `supabase/migrations/20261214_agendamentos_mp.sql`: URL do projeto no comando e segredo lido do Vault (`mp_worker_internal_secret`), nunca escrito no comando. O pg_cron usa UTC (03:00 UTC = 00:00 em Brasília). `timeout_milliseconds` passa o limite padrão do `pg_net` (5 s) para 60 s, porque cada pedido à TSA pode levar até 5 s.

```sql
-- =============================================================================
-- Agendamentos das provas (Entrega 2) — rodar depois do deploy de evidencias-manutencao
-- =============================================================================
--   evidencias-tsa              (a cada hora)     carimbo de tempo pendente
--   evidencias-apagar           (1x/dia, 03:00)   arquivos fora do prazo de guarda
--   evidencias-limpar-pendentes (1x/dia, 03:30)   provas iniciadas e nunca registradas
--
-- Idempotente: tira os três antes de criar de novo.
-- select cron.unschedule(jobid)
-- from cron.job
-- where jobname in ('evidencias-tsa', 'evidencias-apagar', 'evidencias-limpar-pendentes');
--
-- select cron.schedule(
--   'evidencias-tsa',
--   '0 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://qpoecvsparsmarnraskz.supabase.co/functions/v1/evidencias-manutencao',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mp_worker_internal_secret')
--     ),
--     body := '{"acao":"tsa"}'::jsonb,
--     timeout_milliseconds := 60000
--   );
--   $$
-- );
--
-- select cron.schedule(
--   'evidencias-apagar',
--   '0 3 * * *',
--   $$
--   select net.http_post(
--     url := 'https://qpoecvsparsmarnraskz.supabase.co/functions/v1/evidencias-manutencao',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mp_worker_internal_secret')
--     ),
--     body := '{"acao":"apagar"}'::jsonb,
--     timeout_milliseconds := 60000
--   );
--   $$
-- );
--
-- select cron.schedule(
--   'evidencias-limpar-pendentes',
--   '30 3 * * *',
--   $$
--   select net.http_post(
--     url := 'https://qpoecvsparsmarnraskz.supabase.co/functions/v1/evidencias-manutencao',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mp_worker_internal_secret')
--     ),
--     body := '{"acao":"limpar_pendentes"}'::jsonb,
--     timeout_milliseconds := 60000
--   );
--   $$
-- );
--
-- Conferência (rodar depois):
--   select jobname, schedule, active from cron.job order by jobname;
--   -- depois da primeira execução, a resposta deve ter status 200 e {"processados": n}:
--   select status_code, created, left(coalesce(content::text, error_msg, ''), 120)
--   from net._http_response order by created desc limit 5;
--   select jobname, status, return_message, start_time
--   from cron.job_run_details d join cron.job j using (jobid)
--   order by start_time desc limit 10;
--
-- Desfazer:
--   select cron.unschedule(jobid) from cron.job
--   where jobname in ('evidencias-tsa', 'evidencias-apagar', 'evidencias-limpar-pendentes');
```

## Dossiê da reclamação (Entrega 3)

| Função | JWT Usuário | Descrição |
| :--- | :---: | :--- |
| `dossie-gerar` | Sim | Recebe `{ idreclamacao }` de uma das partes do aluguel (reclamação `sem_acordo` ou `acordo_descumprido`), lê os dados em `dados_dossie_server` (anexo de identificação com o CPF mascarado, contrato, linha do tempo, provas, propostas e mensagens do Chat), monta o PDF com `pdf-lib` (`https://esm.sh/pdf-lib@1.17.1`), grava o SHA-256 do PDF em `dossie_gerado` (`registrar_dossie_server`) e só então devolve `application/pdf` (`Content-Disposition: attachment; filename="dossie-reclamacao-<id>.pdf"`, cabeçalho `X-Dossie-Sha256` com o hash). Erros em JSON `{ error }`: 400 (id inválido), 401, 403 (não é parte ou conta bloqueada), 404 (reclamação não existe), 409 (reclamação ainda não terminou sem acordo), 429 (mais de 10 dossiês da mesma reclamação pela mesma pessoa na última hora), 500. |

O texto do PDF sai de `_shared/dossie_secoes.ts` (sem imports, testado no Jest: `src/lib/__tests__/dossieSecoes.test.ts`). O texto "o que as provas provam" é cópia do de `src/lib/evidencias.ts` (`src/lib/__tests__/dossieTextoProvas.test.ts` trava os dois iguais).

Antes do deploy: aplicar `20261228_dossie.sql` (depois das migrations da Entrega 3). Sem segredo novo. Publicar com a pasta `_shared` inteira (`mp.ts`, `split.ts`, `auth.ts`, `dossie_secoes.ts`):

```bash
npx supabase functions deploy dossie-gerar
```
