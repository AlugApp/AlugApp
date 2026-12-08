# Entrega 1 — Base legal (Termos, anúncio protegido, contrato) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Todo usuário aceita Termos de Uso versionados; todo anúncio declara valor de reposição, diária de atraso, foto-ou-vídeo e o aviso "sem caução"; todo pedido novo nasce com um contrato determinístico aceito pelo locatário (no pedido) e pelo locador (antes de aceitar), com anexo de identificação (CPF mascarado para as partes; cópia completa cifrada só para o AlugApp) após o pagamento; contas com contrato são anonimizadas em vez de apagadas.

**Architecture:** Regras no Postgres (colunas, gatilhos, RPCs security definer no schema `public`/`privado`), seguindo o padrão zero trust do projeto. O pedido continua sendo INSERT do cliente; um gatilho AFTER INSERT cria o contrato e aborta se o hash não bater. Front React só mostra textos do servidor e devolve o hash.

**Tech Stack:** Supabase (Postgres 15, RLS, pgcrypto em `extensions`), React 18 + TypeScript (CRA), Jest + Testing Library, Tailwind.

**Spec:** `docs/superpowers/specs/2026-12-07-protecao-alugueis-design.md` (seções 3, 5.0, 5.1, 9, 10)

## Global Constraints

- Migrations idempotentes (`create ... if not exists`, `create or replace`, `drop ... if exists`), dentro de `begin; ... commit;`, cada uma com rollback em `supabase/rollback/<mesmo nome>_rollback.sql`. Numeração desta entrega: `20261215_` a `20261218_`.
- Gatilhos que validam o cliente checam `current_user in ('anon','authenticated')`; RPCs security definer validam tudo por conta própria (`set search_path = public` ou `''`).
- Versão vigente dos Termos: `'2026-12-v1'` — mesma string em `public.termos_versao_vigente()` e em `VERSAO_TERMOS` (`src/lib/termos.ts`).
- Modelo de contrato desta entrega: `versao = 'v1'`, `numero = 1`.
- Limites de valor: `valor_reposicao` de `1` a `1000000`, inclusive (`VALOR_REPOSICAO_MINIMO`/`VALOR_REPOSICAO_MAXIMO` de `src/lib/limites.ts`; decisão do dono em 08/12/2026); `diaria_atraso` entre `0.01` e `999999.99` (mesmo teto de `VALOR_MAXIMO`/`VALOR_MAXIMO_TEXTO`).
- Hash: SHA-256 hex minúsculo de `convert_to(texto, 'UTF8')` via `extensions.digest`.
- Texto do contrato determinístico: sem `now()`, datas em `DD/MM/AAAA`, valores em `R$ 1.234,56` (separador de milhar e vírgula fixos, iguais em qualquer idioma do servidor), partes identificadas por nome + id AlugApp, **sem CPF**.
- IP do aceite: `cf-connecting-ip` de `request.headers`; senão o **último** valor de `x-forwarded-for`; senão `null`. Nunca o primeiro valor.
- Testes Jest com prefixo `[AUT-150]` a `[AUT-169]` e o RF entre parênteses no `describe` (RF047 Termos, RF048 anúncio protegido, RF049 contrato).
- Testes SQL em `supabase/testes/teste_base_legal.sql`, no formato de `supabase/testes/teste_rls.sql` (tabela temporária de resultado, sub-blocos desfeitos com `P0001`, colunas esperado/obtido/situação). Quem aplica migrations e roda scripts SQL é o dono do produto; o executor escreve e revisa.
- Commits na branch `feat/protecao-alugueis`, sem push e **sem** linha `Co-Authored-By` (regra do dono; ver `PROGRESSO.md`).
- Textos jurídicos levam a marca de rascunho até a revisão do advogado: Termos e Política, no topo, o comentário HTML `<!-- RASCUNHO: revisar com advogado antes de publicar -->`; o modelo de contrato, o comentário SQL `-- RASCUNHO: revisar com advogado antes de publicar` logo acima do insert (nunca dentro do texto do modelo, que aparece para as partes e entra no hash).

## Execução

- Só existe o banco de produção (sem ambiente de teste), e o MCP do Supabase é somente leitura. Quem implementa **não** aplica migrations nem roda SQL: escreve a migration, o rollback e o script de teste, e deixa o passo "rodar o script" para a pausa.
- **Pausa ao fim da entrega:** Lucas aplica no SQL Editor, em ordem, `20261214_agendamentos_mp.sql` (já escrita; independente, pode ir antes) e `20261215` → `20261218`, roda `supabase/testes/teste_base_legal.sql` e devolve o resultado. Falhas são corrigidas antes da Entrega 2.
- Os scripts de teste rodam em produção: só criam e alteram linhas próprias, dentro de sub-blocos desfeitos com `errcode = 'P0001'`; nunca alteram linhas que já existem.
- Depois de aplicar, conferir que os dois aluguéis em andamento sem contrato (um `aprovado`, um `aguardando_pagamento` em 08/12/2026) continuam seguindo as regras antigas.

## Review Focus

- **Modelo vigente muda entre a prévia e o pedido**: o INSERT falha com `'O contrato foi atualizado. Revise e aceite de novo.'` e o front reabre a prévia (teste em Task 4 e no script SQL da Task 3).
- **App Android antigo sem `hash_contrato_visto`**: o INSERT falha com `'Atualize o AlugApp para pedir este aluguel.'` (script SQL da Task 3).
- **Nome com acento/aspas/apóstrofo** (ex.: `João D'Ávila "Jó"`): duas chamadas de `previa_contrato` dão o mesmo hash, e o AFTER INSERT aceita (script SQL da Task 3).
- **Anúncio antigo sem `valor_reposicao`**: botão "Pedir" desabilitado com o motivo, e `previa_contrato` recusa com `'Este anúncio ainda não tem valor de reposição. O locador precisa completar o anúncio.'` (Task 4 e script SQL).
- **Cliente antigo do locador aceitando direto por UPDATE** (sem `aceitar_contrato`): o gatilho recusa com `'Leia e aceite o contrato antes de aceitar o pedido.'`; pedido sem contrato (anterior à entrega) continua aceitando (script SQL da Task 3).

---

### Task 1: Termos de Uso versionados com aceite obrigatório

**Files:**
- Create: `supabase/migrations/20261215_termos_uso.sql`, `supabase/rollback/20261215_termos_uso_rollback.sql`
- Create: `public/termos-de-uso.html`
- Create: `src/lib/termos.ts`, `src/components/AceiteTermos.tsx`
- Create: `src/lib/__tests__/termos.test.ts`, `src/components/__tests__/AceiteTermos.test.tsx`
- Create: `supabase/testes/teste_base_legal.sql` (seção 1)
- Modify: `src/contexts/AuthContext.tsx` (tipo `UserProfile`), `src/App.tsx:475` (gate), `src/components/AceitePrivacidade.tsx`, `src/pages/Cadastro.tsx:361-365`, `src/pages/Login.tsx`, `src/pages/Perfil.tsx`, `src/components/CentralAjuda.tsx` (links), `public/sitemap.xml`

**Interfaces:**
- Produces (SQL): `users.aceite_termos_em timestamptz`, `users.aceite_termos_versao text`; `public.termos_versao_vigente() returns text` (immutable, executável por anon/authenticated); `public.aceitar_termos(p_versao text) returns timestamptz` (security definer, authenticated); `public.criar_perfil_cadastro(..., p_aceite boolean default false, p_versao_termos text default null)`.
- Produces (TS): `VERSAO_TERMOS: '2026-12-v1'`; `precisaAceitarTermos(profile: Pick<UserProfile,'aceite_termos_versao'> | null): boolean`; `aceitarTermos(): Promise<{ ok: true } | { ok: false; erro: string }>`; `<AceiteTermos onAceito={() => Promise<void>} />`.

- [ ] **Step 1: Write the failing Jest tests**

`src/lib/__tests__/termos.test.ts` (mock de `../supabaseClient` com `rpc: jest.fn()`, no estilo de `anuncios.test.ts`):
- `[AUT-150] precisa aceitar quando a versão aceita é outra ou não existe` — `precisaAceitarTermos(null)` → `false` (sem perfil, quem decide é o CompletarPerfil); `{aceite_termos_versao: null}` → `true`; `{aceite_termos_versao: '2026-11-v0'}` → `true`; `{aceite_termos_versao: VERSAO_TERMOS}` → `false`; `VERSAO_TERMOS === '2026-12-v1'`.
- `[AUT-151] aceitarTermos chama a RPC com a versão vigente e traduz erro` — `rpc` chamado com `('aceitar_termos', { p_versao: '2026-12-v1' })`; erro `{message:'x'}` → `{ ok:false, erro:'Não foi possível registrar o aceite. Tente novamente.' }`.

`src/components/__tests__/AceiteTermos.test.tsx`:
- `[AUT-152] botão só habilita com a caixa marcada, chama a RPC e depois onAceito` — link "Termos de Uso" com `href` `https://alugapp.vercel.app/termos-de-uso.html`; botão "Continuar" desabilitado até marcar "Li e aceito os Termos de Uso"; ao clicar, `aceitarTermos` (mock) resolvido → `onAceito` chamado uma vez.

- [ ] **Step 2: Run to verify they fail**

Run: `CI=true npx react-scripts test --watchAll=false termos AceiteTermos`
Expected: FAIL (`Cannot find module '../termos'` / `'../AceiteTermos'`)

- [ ] **Step 3: Write migration `20261215_termos_uso.sql` and its rollback**

- Colunas em `users`; função `termos_versao_vigente()` retornando `'2026-12-v1'`.
- Gatilho `privado.fn_users_termos_protege` BEFORE UPDATE em `users`: se `current_user in ('anon','authenticated')` e `aceite_termos_em`/`aceite_termos_versao` mudaram, mantém os valores antigos (mesmo padrão de `aceite_privacidade_em` em `20261130_cpf_criptografado_aceite.sql:94-98`).
- `aceitar_termos(p_versao)`: exige `meu_usuario_id()`; se `p_versao <> termos_versao_vigente()` → `raise exception 'Versão dos Termos desatualizada. Recarregue a página.' using errcode='22023'`; grava `now()` e a versão; retorna `now()`.
- `criar_perfil_cadastro`: `drop function` da assinatura de 15 parâmetros e recriar com 16 (`p_versao_termos text default null` no fim); grava os dois campos quando `p_versao_termos = termos_versao_vigente()`. Refazer `revoke`/`grant` como no original.
- Rollback: recria a função de 15 parâmetros idêntica à de `20261130`, remove gatilho, funções e colunas.

- [ ] **Step 4: Write `supabase/testes/teste_base_legal.sql` seção 1 (Termos)**

Linhas esperadas: usuário A faz `update users set aceite_termos_versao='x'` → valor não muda; `aceitar_termos('2026-11-v0')` → erro `'Versão dos Termos desatualizada...'`; `aceitar_termos('2026-12-v1')` → `aceite_termos_versao = '2026-12-v1'` e `aceite_termos_em` não nulo; anon chamando `aceitar_termos` → bloqueado.

- [ ] **Step 5: Implement front**

- `src/lib/termos.ts` com as assinaturas de Interfaces.
- `AceiteTermos.tsx`: tela cheia (mesmo visual de `CompletarPerfil`), título "Termos de Uso do AlugApp", três frases de resumo (o AlugApp só aproxima as partes; não cobra caução nem garante itens; o contrato de cada aluguel é entre locador e locatário), link para a página, caixa, botão "Continuar", erro inline.
- `App.tsx`: logo depois do bloco "Perfil incompleto" (linha ~475), `if (session && profile && precisaAceitarTermos(profile)) return <AceiteTermos onAceito={refreshProfile} />;` (pegar `refreshProfile` de `useAuth`).
- `UserProfile`: `aceite_termos_em?: string | null; aceite_termos_versao?: string | null;`.
- `AceitePrivacidade`: texto "Li e aceito os Termos de Uso e a Política de Privacidade e autorizo o tratamento dos meus dados pessoais.", com dois links.
- `Cadastro.tsx`: chamar `criar_perfil_cadastro` com `p_versao_termos: VERSAO_TERMOS`; se o erro for de função inexistente (`code === 'PGRST202'`), repetir sem o parâmetro (mesmo padrão do fallback de `p_aceite` já existente).
- Links "Termos de Uso" ao lado dos de Política em `Login.tsx`, `Perfil.tsx` e `CentralAjuda.tsx`; entrada no `sitemap.xml`.
- `public/termos-de-uso.html`: estrutura e CSS de `politica-privacidade.html`, versão `2026-12-v1` visível, comentário de rascunho, seções: 1 Quem somos e o papel do AlugApp (intermediário, não é parte do aluguel); 2 Cadastro e conta; 3 Anúncios (valor de reposição, diária de atraso, foto ou vídeo, aviso sem caução); 4 Contrato de cada aluguel (entre as partes, aceite no app, registro de data/hora/IP); 5 Pagamentos e taxas (10% do AlugApp, tarifa do meio de pagamento, desistência antes da entrega com estorno total); 6 Problemas no aluguel (as partes resolvem entre si; o AlugApp não decide nem guarda dinheiro em disputa; registros podem ser usados na Justiça); 7 Conduta e restrições de conta; 8 Avaliações (conteúdo dos usuários, denúncia); 9 Guarda de dados e exclusão de conta (anonimização quando houver contrato, 5 anos); 10 Alterações dos Termos (nova versão pede novo aceite); 11 Foro e Juizado Especial; 12 Contato `AlugApp.mail@gmail.com`.

- [ ] **Step 6: Run the tests and type check**

Run: `CI=true npx react-scripts test --watchAll=false termos AceiteTermos Login && npx tsc --noEmit`
Expected: PASS; tsc sem erros.

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20261215_termos_uso.sql supabase/rollback/20261215_termos_uso_rollback.sql supabase/testes/teste_base_legal.sql public/termos-de-uso.html public/sitemap.xml src/lib/termos.ts src/components/AceiteTermos.tsx src/components/AceitePrivacidade.tsx src/contexts/AuthContext.tsx src/App.tsx src/pages/Cadastro.tsx src/pages/Login.tsx src/pages/Perfil.tsx src/components/CentralAjuda.tsx src/lib/__tests__/termos.test.ts src/components/__tests__/AceiteTermos.test.tsx
git commit -m "feat: Termos de Uso versionados com aceite obrigatório

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Anúncio com valor de reposição, diária de atraso, foto/vídeo e aviso sem caução

**Files:**
- Create: `supabase/migrations/20261216_anuncio_protecao.sql`, `supabase/rollback/20261216_anuncio_protecao_rollback.sql`
- Modify: `src/lib/limites.ts`, `src/components/FormAnuncio.tsx`, `src/pages/CadastrarItem.tsx:117-190`, `src/pages/EditarItem.tsx:173-240`, `src/lib/admin.ts`, `src/pages/Admin.tsx` (aba `items`)
- Test: `src/lib/__tests__/limites.test.ts`, `src/components/__tests__/FormAnuncio.test.tsx`, `src/lib/__tests__/admin.test.ts`
- Modify: `supabase/testes/teste_base_legal.sql` (seção 2)

**Interfaces:**
- Produces (SQL): `item.valor_reposicao numeric(12,2)`, `item.diaria_atraso numeric(12,2)`, `item.exige_video boolean not null default false`, `item.aviso_sem_caucao_aceito_em timestamptz`; `categoria.sugere_video boolean not null default false`; `public.admin_definir_sugere_video(p_idcategoria integer, p_sugere boolean) returns void`.
- Produces (TS): `validarValorReposicao(v: number): string | null`; `validarDiariaAtraso(v: number): string | null`; componentes exportados de `FormAnuncio`: `CampoValorReposicao`, `CampoDiariaAtraso`, `CampoExigeVideo`, `CaixaAvisoSemCaucao`; `AVISO_SEM_CAUCAO = 'Entendo que o AlugApp não cobra caução nem garante o item. A proteção vem do contrato e das provas.'`; em `admin.ts`: `listarCategoriasVideo(): Promise<Array<{ idcategoria: number; nome_categoria: string; sugere_video: boolean }>>`, `definirSugereVideo(idcategoria: number, sugere: boolean): Promise<{ ok: boolean; erro?: string }>`.

- [ ] **Step 1: Write the failing tests**

- `limites.test.ts` — `[AUT-153] valor de reposição de R$ 1,00 a R$ 1.000.000,00 e diária de atraso de R$ 0,01 a R$ 999.999,99, obrigatórios` — `validarValorReposicao(0)` → `'Informe o valor de reposição do item.'`; `(0.99)` e `(1_000_000.01)` → `'O valor de reposição deve ser de R$ 1,00 a R$ 1.000.000,00.'`; `(1)`, `(1500)` e `(1_000_000)` → `null`; `validarDiariaAtraso` com `'Informe a diária de atraso.'` e teto `'R$ 999.999,99'`.
- `FormAnuncio.test.tsx` — `[AUT-154] caixa de vídeo segue a sugestão da categoria até o locador mexer`: renderizar `CampoExigeVideo` controlado por um wrapper que recebe `sugestao` (prop) — com `sugestao=true` a caixa nasce marcada e o texto "Entrega, recebimento e devolução terão vídeo obrigatório" aparece; depois de desmarcar, mudar `sugestao` para `true` de novo não remarca.
- `FormAnuncio.test.tsx` — `[AUT-155] aviso sem caução exige a caixa marcada` — `CaixaAvisoSemCaucao` mostra `AVISO_SEM_CAUCAO` exatamente e chama `onChange(true)` ao marcar.
- `admin.test.ts` — `[AUT-156] definirSugereVideo chama a RPC admin_definir_sugere_video` com `{ p_idcategoria: 3, p_sugere: true }`.

- [ ] **Step 2: Run to verify they fail**

Run: `CI=true npx react-scripts test --watchAll=false limites FormAnuncio admin`
Expected: FAIL (funções/componentes inexistentes)

- [ ] **Step 3: Write migration `20261216_anuncio_protecao.sql` and rollback**

- Colunas e `check` (`not valid`) com os limites das Global Constraints.
- Gatilho `privado.fn_item_protecao` BEFORE INSERT OR UPDATE em `item`, só para `current_user in ('anon','authenticated')`:
  - INSERT: `valor_reposicao` nulo → `'Informe o valor de reposição do item.'`; `aviso_sem_caucao_aceito_em` nulo → `'Confirme que entendeu que o AlugApp não cobra caução nem garante o item.'`; força `aviso_sem_caucao_aceito_em := now()`; `diaria_atraso` nulo → `valor_aluguel_diario`; `exige_video` não enviado → `categoria.sugere_video` da categoria escolhida.
  - UPDATE: não deixa voltar a nulo `valor_reposicao` nem `aviso_sem_caucao_aceito_em`; se o cliente enviou aviso diferente do antigo, força `now()`.
- `admin_definir_sugere_video`: `is_admin()` obrigatório, `update categoria`, `registrar_audit_log_admin('update_categoria_video', nome, 'sugere_video=' || p_sugere, null)` no padrão de `admin_atualizar_tarifa_pagamento`.
- Rollback: remove gatilho, função e colunas.

- [ ] **Step 4: Add seção 2 ao `teste_base_legal.sql`**

Esperado: INSERT de item como usuário sem `valor_reposicao` → erro com a mensagem acima; com tudo → `aviso_sem_caucao_aceito_em` ≈ `now()` mesmo enviando data antiga; `diaria_atraso` herdada da diária; UPDATE limpando `valor_reposicao` → erro; não-admin em `admin_definir_sugere_video` → erro `42501`.

- [ ] **Step 5: Implement front**

- `limites.ts`: as duas validações (reusar `VALOR_MAXIMO`, `VALOR_MAXIMO_TEXTO`).
- `FormAnuncio.tsx`: os quatro componentes, no estilo de `CampoValorDiaria` (mesma `classeCampo`, `sanitizarValor`). `CampoExigeVideo` recebe `{ marcado, onChange, sugestao, nomeCategoria }` e mostra "(sugerido pela categoria X)" quando `sugestao`.
- `CadastrarItem.tsx`: estados `valorReposicao`, `diariaAtraso` (pré-preenche com a diária enquanto o locador não mexer), `exigeVideo` + `exigeVideoTocado`, `avisoAceito`; buscar `sugere_video` junto das categorias; validar antes do insert; enviar `valor_reposicao`, `diaria_atraso`, `exige_video`, `aviso_sem_caucao_aceito_em: new Date().toISOString()` (o servidor troca por `now()`).
- `EditarItem.tsx`: mesmos campos; anúncio antigo sem `valor_reposicao` mostra faixa amarela "Complete o valor de reposição para voltar a receber pedidos."; aviso obrigatório se ainda não aceito.
- `admin.ts` + `Admin.tsx`: cartão "Categorias que sugerem vídeo" na aba `items`, com um interruptor por categoria.

- [ ] **Step 6: Run tests and type check**

Run: `CI=true npx react-scripts test --watchAll=false limites FormAnuncio admin MeusAnuncios && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20261216_anuncio_protecao.sql supabase/rollback/20261216_anuncio_protecao_rollback.sql supabase/testes/teste_base_legal.sql src/lib/limites.ts src/components/FormAnuncio.tsx src/pages/CadastrarItem.tsx src/pages/EditarItem.tsx src/lib/admin.ts src/pages/Admin.tsx src/lib/__tests__/limites.test.ts src/components/__tests__/FormAnuncio.test.tsx src/lib/__tests__/admin.test.ts
git commit -m "feat: anúncio com valor de reposição, diária de atraso, vídeo e aviso sem caução

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Contrato no banco (modelo v1, prévia, criação no pedido, aceite do locador, anexo)

**Files:**
- Create: `supabase/migrations/20261217_contrato_aluguel.sql`, `supabase/rollback/20261217_contrato_aluguel_rollback.sql`
- Modify: `supabase/testes/teste_base_legal.sql` (seção 3)

**Interfaces:**
- Consumes: `item.valor_reposicao`, `item.diaria_atraso`, `item.exige_video`, `item.aviso_sem_caucao_aceito_em` (Task 2); `public.calcular_valor_aluguel(integer, date, date)`; `privado.decifrar_cpf(text)`; `public.meu_usuario_id()`.
- Produces (SQL, usados pelas Entregas 2–4):
  - `public.modelo_contrato (versao text primary key, numero integer unique not null, texto text not null, vigente boolean not null default false, criado_em timestamptz not null default now())` com índice único parcial `where vigente`.
  - `public.contrato_aluguel (idsolicitacao integer primary key references solicitacao_aluguel on delete restrict, versao_modelo text not null references modelo_contrato, versao_numero integer not null, texto text not null, hash_sha256 text not null, valor_aluguel_centavos bigint not null, valor_reposicao_centavos bigint not null, diaria_atraso_centavos bigint not null, exige_video boolean not null, aceite_locatario_em timestamptz not null, aceite_locatario_ip text, aceite_locador_em timestamptz, aceite_locador_ip text, anexo_identificacao text, anexo_hash_sha256 text, anexo_gerado_em timestamptz, anexo_completo_cifrado text, anexo_completo_hash_sha256 text)`.
    - Três hashes SHA-256: `hash_sha256` = texto do contrato aceito; `anexo_hash_sha256` = anexo visível (CPF mascarado); `anexo_completo_hash_sha256` = anexo completo antes de cifrar.
    - `anexo_identificacao` (visível às partes): nome completo e CPF mascarado `***.456.789-**` (ocultos os 3 primeiros dígitos e os 2 verificadores). `anexo_completo_cifrado`: nome completo e CPF inteiro, cifrado como `users.cpf` (`enc:v1:`, chave `cpf_chave`; abre com `privado.decifrar_cpf`); só o AlugApp, para a Justiça quando a lei exigir; sobrevive à anonimização da conta (Task 5).
    - O app lê por grant de coluna: sem os IPs, sem `anexo_completo_cifrado` e sem `anexo_completo_hash_sha256` (com o nome e os 6 dígitos do meio, esse hash revelaria o CPF em poucas tentativas).
    - Imutável (`trg_contrato_aluguel_imutavel`): o aceite do locador (data + IP) e o anexo (os cinco campos) entram uma vez, juntos; o resto nunca muda. Só o papel `postgres` apaga (`trg_contrato_aluguel_sem_apagar`, também para TRUNCATE).
  - `modelo_contrato` publicado só muda em `vigente` (`trg_modelo_contrato_imutavel`).
  - `solicitacao_aluguel.hash_contrato_visto text`.
  - `privado.hash_texto(p text) returns text`; `privado.ip_requisicao() returns text`; `privado.formatar_brl(p numeric) returns text`; `privado.formatar_cpf(text)`, `privado.mascarar_cpf(text)`, `privado.cifrar_texto(text)`; `privado.montar_texto_contrato(p_versao text, p_iditem integer, p_inicio date, p_fim date, p_idlocatario bigint) returns text`.
  - `public.previa_contrato(p_iditem integer, p_inicio date, p_fim date) returns jsonb` → `{ "texto", "hash", "versao" }`.
  - `public.aceitar_contrato(p_idsolicitacao integer, p_hash text) returns void`.
  - `public.contrato_aceito_locador(p_idsolicitacao integer) returns boolean` e `public.versao_contrato_aluguel(p_idsolicitacao integer) returns integer` (null sem contrato) — security definer, executáveis por authenticated e service_role.

- [ ] **Step 1: Write seção 3 do `teste_base_legal.sql` (falha antes da migration)**

Linhas esperadas (A = locatário, B = locador dono de um item com `valor_reposicao`; tudo desfeito no fim):
1. `previa_contrato` duas vezes → mesmo `hash`; `texto` contém o nome de B e `'id AlugApp'`, não contém nenhum CPF (regex `\d{3}\.?\d{3}\.?\d{3}-?\d{2}` sem match).
2. Com o nome de A trocado temporariamente para `João D'Ávila "Jó"`: prévia + INSERT com esse hash → contrato criado.
3. INSERT com hash diferente → erro `'O contrato foi atualizado. Revise e aceite de novo.'`.
4. INSERT sem `hash_contrato_visto` → erro `'Atualize o AlugApp para pedir este aluguel.'`.
5. Item sem `valor_reposicao` → `previa_contrato` dá erro `'Este anúncio ainda não tem valor de reposição. O locador precisa completar o anúncio.'`.
6. B faz `update status='aguardando_pagamento'` sem aceitar → erro `'Leia e aceite o contrato antes de aceitar o pedido.'`; `aceitar_contrato(id, hash errado)` → erro `'O contrato mudou. Abra de novo e aceite.'`; com hash certo → aceito e o UPDATE passa (se B tiver conta MP; senão conferir só `contrato_aceito_locador = true`).
7. Solicitação antiga sem contrato → UPDATE para `aguardando_pagamento` não esbarra na regra do contrato.
8. A não consegue `update`/`delete` em `contrato_aluguel`; C (terceiro) lê 0 linhas.
9. Inserção de canal de moderação (`eh_moderacao = true`) por admin não exige hash.
10. Simular aprovação (servidor `update status='aprovado'`) → `anexo_identificacao` tem os CPFs no formato `***.ddd.ddd-**` e nenhum CPF completo; `anexo_completo_cifrado` existe e, decifrado como postgres, contém os CPFs completos; os dois hashes do anexo conferem; `hash_sha256` do contrato não mudou. A lê o anexo mascarado, mas não a cópia completa nem o hash dela.

- [ ] **Step 2: Write migration `20261217_contrato_aluguel.sql`**

- Tabelas, coluna e funções de Interfaces. RLS em `contrato_aluguel`: só `select` para participantes (`s.idlocador = meu_usuario_id() or s.idlocatario = meu_usuario_id()`); nenhuma política de escrita. `modelo_contrato`: `select` para authenticated.
- `privado.formatar_brl(p)`: `'R$ ' || translate(to_char(p, 'FM999,999,999,990.00'), ',.', '.,')` → `R$ 1.500,00` (`,` e `.` do `to_char` são fixos; `G`/`D` dependeriam do idioma do servidor).
- `privado.ip_requisicao()`: regra das Global Constraints sobre `current_setting('request.headers', true)::json`.
- `privado.montar_texto_contrato`: lê item (nome, `valor_reposicao`, `diaria_atraso`, `exige_video`), locador e locatário (`fullName`, `id`), valor de `calcular_valor_aluguel`; substitui placeholders do modelo com `replace()`. Placeholders: `{{versao}} {{item_id}} {{item_nome}} {{locador_nome}} {{locador_id}} {{locatario_nome}} {{locatario_id}} {{data_inicio}} {{data_fim}} {{valor_aluguel}} {{valor_reposicao}} {{diaria_atraso}} {{registro_item}}` (`registro_item` = `'fotos'` ou `'fotos e vídeos'`; na v1 sempre `'fotos'`, porque vídeo só existe a partir da v2). Falta de `valor_reposicao` ou de aviso → exceção da linha 5.
- Seed `v1` (`numero = 1`, `vigente = true`) com o texto do modelo. Cláusulas obrigatórias, nesta ordem: partes (nome + id AlugApp; "a identificação das duas partes (nome completo e CPF com parte dos números oculta) fica num anexo gerado depois do pagamento; no app, só as duas partes o veem; a identificação completa fica guardada pelo AlugApp e só é fornecida quando a lei exigir"); objeto (item e período); valor (recebido pelo locador; taxas do AlugApp e do meio de pagamento cobradas do locatário à parte); AlugApp como intermediário, não parte, sem caução e sem garantia do item (frase `AVISO_SEM_CAUCAO` da Task 2); estado do item registrado por `{{registro_item}}` na entrega, no recebimento e na devolução; valor de reposição em caso de perda ou não devolução; diária de atraso por dia após a data de fim; desistência do locatário antes da entrega com estorno total; problemas resolvidos entre as partes, que podem usar os registros do app na Justiça; aceite eletrônico com data, hora e IP registrados pelo servidor; versão do modelo.
- `previa_contrato`: exige `meu_usuario_id()`, item não excluído, solicitante ≠ dono; devolve `jsonb_build_object('texto', t, 'hash', privado.hash_texto(t), 'versao', v)`.
- Gatilho AFTER INSERT `privado.fn_solicitacao_cria_contrato` (security definer): ignora `eh_moderacao`; se `current_user` não é cliente e `hash_contrato_visto` é nulo, não faz nada; se é cliente e o hash é nulo → erro da linha 4; regenera com o modelo vigente e os dados de `NEW`; hash diferente → erro da linha 3; insere `contrato_aluguel` com valores congelados em centavos (`round(x*100)`), `aceite_locatario_em = now()`, `aceite_locatario_ip = privado.ip_requisicao()`.
- `aceitar_contrato`: só o locador do pedido, status `pendente`, hash igual ao gravado (senão erro da linha 6), idempotente.
- Gatilho BEFORE UPDATE `privado.fn_solicitacao_contrato_regras` (só cliente): `hash_contrato_visto` imutável (`'Não é permitido alterar o contrato aceito.'`); `pendente → aguardando_pagamento` com contrato existente e não aceito pelo locador → erro da linha 6.
- Gatilho AFTER UPDATE OF status `privado.fn_contrato_gera_anexo` (security definer): quando `new.status = 'aprovado'` e `old.status <> 'aprovado'` e há contrato sem anexo, grava, de uma vez, `anexo_identificacao` ("Anexo de identificação do contrato <hash>": nome completo e CPF mascarado `***.456.789-**` de cada parte), `anexo_hash_sha256`, `anexo_completo_cifrado` (o mesmo anexo com o CPF inteiro `000.000.000-00`, via `privado.decifrar_cpf` e cifrado com `privado.cifrar_texto`), `anexo_completo_hash_sha256` (do texto completo antes de cifrar) e `anexo_gerado_em = now()`. Executado: dispara na entrada em qualquer status pago (aprovado, aguardando_entrega, em_andamento, aguardando_devolucao, concluido) e, se falhar, só avisa e tenta na próxima mudança de status.
- Grants: `previa_contrato`, `aceitar_contrato`, `contrato_aceito_locador`, `versao_contrato_aluguel` → authenticated (+ service_role); funções `privado.*` sem grants.
- Rollback: drop gatilhos, funções, coluna e tabelas (contrato antes de modelo).

- [ ] **Step 3: Revisar o script SQL contra a migration**

Conferir que cada mensagem de erro do script é idêntica à da migration (copiar/colar) e que o script termina com `reset role` e `select ... from resultado_base_legal order by ordem`.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20261217_contrato_aluguel.sql supabase/rollback/20261217_contrato_aluguel_rollback.sql supabase/testes/teste_base_legal.sql
git commit -m "feat: contrato de aluguel com aceite das duas partes e anexo de identificação

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Contrato no app (prévia no pedido, aceite do locador, "Ver contrato")

**Files:**
- Create: `src/lib/contrato.ts`, `src/components/ModalContrato.tsx`
- Create: `src/lib/__tests__/contrato.test.ts`, `src/components/__tests__/ModalContrato.test.tsx`
- Modify: `src/pages/DetalhesItem.tsx:300-370`, `src/pages/Chat.tsx:707-736` e cartões de pedido (~1296-1320)

**Interfaces:**
- Consumes: RPCs e tabela da Task 3.
- Produces (TS):
  - `interface PreviaContrato { texto: string; hash: string; versao: string }`
  - `buscarPreviaContrato(iditem: number, inicio: string, fim: string): Promise<{ ok: true; previa: PreviaContrato } | { ok: false; erro: string }>`
  - `aceitarContrato(idsolicitacao: number, hash: string): Promise<{ ok: boolean; erro?: string }>`
  - `buscarContrato(idsolicitacao: number): Promise<ContratoAluguel | null>` com `ContratoAluguel { texto; hash_sha256; versao_modelo; versao_numero; aceite_locatario_em; aceite_locador_em: string | null; anexo_identificacao: string | null }`
  - `mensagemErroContrato(msg: string): string` (mapeia as mensagens do servidor; `'O contrato foi atualizado'` → `'O contrato foi atualizado. Revise e aceite de novo.'`; `'Atualize o AlugApp'` → igual; desconhecida → `'Não foi possível registrar o contrato. Tente novamente.'`)
  - `<ModalContrato texto hash modo="aceitar" | "ver" rotuloAceite onAceitar onFechar anexo? />`

- [ ] **Step 1: Write the failing tests**

- `contrato.test.ts`:
  - `[AUT-157] buscarPreviaContrato devolve texto e hash da RPC previa_contrato` (mock `rpc` → `{ data: { texto:'T', hash:'h', versao:'v1' } }`; parâmetros `{ p_iditem: 7, p_inicio: '2027-01-10', p_fim: '2027-01-12' }`).
  - `[AUT-158] prévia recusada por falta de valor de reposição devolve a mensagem do servidor`.
  - `[AUT-159] aceitarContrato chama aceitar_contrato com id e hash`.
  - `[AUT-160] mensagemErroContrato traduz hash divergente, app desatualizado e erro desconhecido`.
- `ModalContrato.test.tsx`:
  - `[AUT-161] no modo aceitar, o botão só habilita depois de marcar "Li e aceito este contrato"` e chama `onAceitar(hash)`.
  - `[AUT-162] no modo ver, mostra o hash (primeiros 12 caracteres), sem caixa de aceite, e mostra o anexo quando existe`.

- [ ] **Step 2: Run to verify they fail**

Run: `CI=true npx react-scripts test --watchAll=false contrato ModalContrato`
Expected: FAIL (módulos inexistentes)

- [ ] **Step 3: Implement `src/lib/contrato.ts` e `ModalContrato.tsx`**

Modal: texto em `<pre className="whitespace-pre-wrap">` com rolagem, rodapé "Código do contrato: <12 primeiros do hash>…", caixa + botão (modo aceitar) ou botão "Fechar" (modo ver); seção "Anexo de identificação" quando `anexo`.

- [ ] **Step 4: Run tests**

Run: `CI=true npx react-scripts test --watchAll=false contrato ModalContrato`
Expected: PASS

- [ ] **Step 5: Integrate `DetalhesItem`**

- Botão "Solicitar aluguel" desabilitado com o texto "Este anúncio ainda não tem valor de reposição." quando `item.valor_reposicao == null`.
- Ao enviar: `buscarPreviaContrato` → abre `ModalContrato` (modo aceitar, `rotuloAceite = 'Aceitar e pedir'`) → no aceite, INSERT atual com `hash_contrato_visto: hash` a mais; erro → `mensagemErroContrato`; se o erro for de contrato atualizado, reabrir a prévia.

- [ ] **Step 6: Integrate `Chat`**

- `handleResponder(id, 'aguardando_pagamento')`: depois da checagem da conta MP, se `buscarContrato(id)` existir e `aceite_locador_em` for nulo → abre `ModalContrato` (modo aceitar, `rotuloAceite = 'Aceitar contrato e pedido'`); no aceite, `aceitarContrato` e então o UPDATE atual. Sem contrato (pedido antigo) → fluxo de hoje.
- Botão "Ver contrato" (ícone `FileText`) em todo cartão de pedido que tenha contrato, abrindo o modal no modo ver com anexo.
- Adicionar teste `[AUT-163] aceitar pedido com contrato pendente abre o contrato antes de mudar o status` em `src/pages/__tests__/ChatConversaNova.test.tsx` (ou arquivo novo `ChatContrato.test.tsx` com os mesmos mocks): ao clicar "Aceitar", `rpc('aceitar_contrato')` é chamado antes de `update({ status: 'aguardando_pagamento' })`.

- [ ] **Step 7: Run tests and type check**

Run: `CI=true npx react-scripts test --watchAll=false && npx tsc --noEmit`
Expected: toda a suíte PASS

- [ ] **Step 8: Commit**

```bash
git add src/lib/contrato.ts src/components/ModalContrato.tsx src/pages/DetalhesItem.tsx src/pages/Chat.tsx src/lib/__tests__/contrato.test.ts src/components/__tests__/ModalContrato.test.tsx src/pages/__tests__/
git commit -m "feat: contrato aceito no pedido e antes de aceitar, com Ver contrato no Chat

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Guarda e exclusão (anonimizar em vez de apagar)

**Files:**
- Create: `supabase/migrations/20261218_guarda_exclusao.sql`, `supabase/rollback/20261218_guarda_exclusao_rollback.sql`
- Modify: `supabase/testes/teste_base_legal.sql` (seção 4), `src/lib/admin.ts` (mensagem de sucesso), `src/pages/Admin.tsx` (texto do diálogo de exclusão)
- Test: `src/lib/__tests__/admin.test.ts`

**Interfaces:**
- Consumes: `contrato_aluguel` (Task 3).
- Produces: `public.usuario_tem_contrato(p_iduser bigint) returns boolean` (security definer, service_role e admin); `admin_delete_user(p_iduser bigint) returns text` passa a devolver `'anonimizado'` ou `'excluido'` (antes `boolean`; `drop function` + recriar com o mesmo corpo de `20261126_admin_blindagem.sql` mais o desvio); `admin_delete_item(p_iditem integer) returns text` → `'excluido_logico'` ou `'excluido'`; `users.anonimizado_em timestamptz`.

- [ ] **Step 1: Write the failing test**

`admin.test.ts` — `[AUT-164] excluir usuário com contrato informa que a conta foi anonimizada`: `rpc('admin_delete_user')` → `{ data: 'anonimizado' }` ⇒ `deleteUserAccount({ id: 5, email: 'x@y.com', fullName: 'Ana' })` (`src/lib/admin.ts:325`) devolve `{ success: true, message: 'Conta de Ana anonimizada: há contratos guardados por 5 anos.' }`; `'excluido'` ⇒ a mensagem atual (`'Conta de Ana excluída definitivamente.'`). Mesmo teste para `forceDeleteItem` (`admin.ts:293`): `'excluido_logico'` ⇒ `'Anúncio retirado do ar; o histórico com contrato foi mantido.'`; `'excluido'` ⇒ mensagem atual.

- [ ] **Step 2: Run to verify it fails**

Run: `CI=true npx react-scripts test --watchAll=false admin`
Expected: FAIL

- [ ] **Step 3: Write migration and rollback**

- `admin_delete_user`: depois das checagens atuais, se `usuario_tem_contrato(p_iduser)`: `update users set "fullName"='Usuário removido', email=null, phone=null, gender=null, avatar_url=null, cep=null, rua=null, numero=null, complemento=null, bairro=null, cidade=null, estado=null, cpf=null, anonimizado_em=now()`; marca os itens dele como excluídos (exclusão lógica existente); bloqueia login (`update auth.users set banned_until = 'infinity'` para o `auth_id`); mantém `cpf_hash` (a limpeza fica para a Entrega 3); audita `'anonymize_user'`; retorna `'anonimizado'`. Senão, segue o corpo atual e retorna `'excluido'`.
- O gatilho `privado.fn_users_cpf_aceite` (`20261130_cpf_criptografado_aceite.sql:71-104`) recalcula `cpf_hash` a partir de `cpf` em todo UPDATE, então limpar `cpf` apagaria o `cpf_hash`. Recriar o gatilho com um desvio no início: se `current_user not in ('anon','authenticated')` e `new.anonimizado_em is not null` e `old.anonimizado_em is null`, mantém `new.cpf_hash := old.cpf_hash` e retorna sem recifrar. Clientes não ganham esse desvio.
- `admin_delete_item`: se houver solicitação do item com contrato → exclusão lógica (`excluido_em = now()`), audita e retorna `'excluido_logico'`; senão o corpo atual e `'excluido'`.
- Rollback: recriar as duas funções de `20261126_admin_blindagem.sql` com retorno `boolean` e `privado.fn_users_cpf_aceite` de `20261130`; drop da coluna e da função.

- [ ] **Step 4: Add seção 4 ao script SQL**

Esperado: admin anonimiza A (que tem contrato) → `fullName = 'Usuário removido'`, `email` nulo, `cpf_hash` mantido, contrato continua existindo; delete físico de solicitação com contrato → erro de FK; usuário sem contrato → excluído como hoje.

- [ ] **Step 5: Implement front, run tests**

`admin.ts` usa o texto de retorno; `Admin.tsx` diálogo: "Se a pessoa tiver contratos, a conta será anonimizada e os registros do aluguel ficam guardados por 5 anos."
Run: `CI=true npx react-scripts test --watchAll=false admin && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261218_guarda_exclusao.sql supabase/rollback/20261218_guarda_exclusao_rollback.sql supabase/testes/teste_base_legal.sql src/lib/admin.ts src/pages/Admin.tsx src/lib/__tests__/admin.test.ts
git commit -m "feat: exclusão pelo Admin anonimiza conta com contrato

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Política de Privacidade, documentação e roteiro de publicação

**Files:**
- Modify: `public/politica-privacidade.html`, `DOCUMENTACAO.md`, `supabase/functions/README.md` (só se citar fluxo de pedido), `qase/casos.json`

- [ ] **Step 1: Política de Privacidade**

Novas seções/itens: dados do contrato (nome, id, IP, data/hora do aceite); anexo com nome completo e CPF mascarado (`***.456.789-**`) visível só às duas partes depois do pagamento, e cópia completa (CPF inteiro) guardada cifrada só pelo AlugApp, fornecida quando a lei exigir (base: execução de contrato, LGPD art. 7º, V; exercício regular de direitos, art. 7º, VI); guarda de 5 anos dos registros de aluguel e anonimização da conta (art. 7º, VI); IP como dado auxiliar. Atualizar a data de vigência e o comentário de rascunho.

- [ ] **Step 2: DOCUMENTACAO.md**

Seção "Proteção dos aluguéis — Entrega 1": objetivo, ressalva jurídica (texto da seção 1 do spec), tabelas/funções novas, ordem de aplicação (`20261215` → `20261218`), script `supabase/testes/teste_base_legal.sql`, e o aviso: **publicar o build novo do Android junto**, porque apps antigos não enviam `hash_contrato_visto` e não conseguem pedir aluguel. Checklist antes de publicar: (1) revisão do advogado nos Termos, no modelo v1 e na Política, e só então tirar a marca de rascunho; (2) num aceite real pelo celular e pelo navegador, conferir que `ip_aceite` grava o IP do aparelho e não o do proxy do Supabase (se gravar o do proxy, registrar como limitação: o IP é dado auxiliar).

- [ ] **Step 3: Qase**

Adicionar em `qase/casos.json` os casos AUT-150 a AUT-164 (suíte "10 Automatizados") e dois manuais: "Pedir aluguel aceitando o contrato" e "Locador aceita o contrato antes de aceitar o pedido" (suíte "05 Fluxo de aluguel"), no mesmo formato dos existentes.

- [ ] **Step 4: Full check**

Run: `CI=true npx react-scripts test --watchAll=false && npx tsc --noEmit && node -e "JSON.parse(require('fs').readFileSync('qase/casos.json','utf8'))"`
Expected: PASS e JSON válido.

- [ ] **Step 5: Commit**

```bash
git add public/politica-privacidade.html DOCUMENTACAO.md qase/casos.json
git commit -m "docs: política de privacidade e documentação da base legal

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
