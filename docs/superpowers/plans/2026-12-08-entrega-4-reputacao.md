# Entrega 4 — Reputação factual e denúncia de avaliação Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mostrar no perfil público e no cartão do pedido só fatos registrados pelo AlugApp (aluguéis realizados, acordos não cumpridos no prazo, CPF informado), sem nota nem bloqueio automático; e permitir que qualquer pessoa logada denuncie uma avaliação, com o Admin decidindo remover ou manter, auditado.

**Architecture:** Uma RPC security definer devolve só números (`reputacao_factual`); um componente `SeloReputacao` transforma os números em frases fixas. Denúncia em tabela própria com cópia da avaliação, escrita só por RPC; decisão do Admin por RPC que reaproveita a auditoria existente (`registrar_audit_log_admin`).

**Tech Stack:** Supabase (Postgres, RLS, RPC), React + TypeScript, Jest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-07-protecao-alugueis-design.md` (seções 5.4, 9 e 10)

**Depende de:** Entrega 3 aplicada (`reclamacao`, `solicitacao_aluguel.recebido_em`) e Entrega 1 (`users.anonimizado_em`, `cpf_hash`).

## Global Constraints

- Migrations `20261228_reputacao_factual.sql`, `20261229_denuncia_avaliacao.sql`, `20261230_termos_v4.sql`, cada uma com rollback em `supabase/rollback/`. Testes SQL em `supabase/testes/teste_reputacao.sql` (formato de `teste_rls.sql`).
- Só fatos: nada de "reclamações recebidas", "concluídos sem reclamação", nota calculada pelo AlugApp ou bloqueio por reputação.
- Aluguel realizado = `status = 'concluido'`, `eh_moderacao = false` e (`recebido_em is not null` ou sem nenhuma `reclamacao` no aluguel — aluguéis anteriores à Entrega 3 passaram por `em_andamento` e não têm `recebido_em`).
- Acordo não cumprido = `reclamacao.status = 'acordo_descumprido'` em que a pessoa é quem paga (locatário se `aberta_por = 'locador'`; locador se `aberta_por = 'locatario'`); continua contando depois de quitado (fato histórico), com a quitação mostrada ao lado. Estorno automático descumprido não entra (não é acordo aceito).
- Frases exatas do selo: `'Nenhum aluguel realizado ainda'`, `'1 aluguel realizado'`, `'<n> aluguéis realizados'`; `'Nenhum acordo descumprido'` (só quando há aluguel realizado); `'1 acordo não cumprido no prazo'`, `'1 acordo não cumprido no prazo (quitado depois)'`, `'<n> acordos não cumpridos no prazo'`, `'<n> acordos não cumpridos no prazo (<q> quitado depois)'` / `'(<q> quitados depois)'`; `'CPF informado'` / `'CPF não informado'`; rodapé `'Fatos registrados no AlugApp. O AlugApp confere só os dígitos do CPF e não garante nenhum usuário.'`
- Motivos de denúncia: `ofensiva` ("Ofensiva ou discriminatória"), `falsa` ("Fala de algo que não aconteceu"), `dados_pessoais` ("Expõe dados pessoais"), `outro` ("Outro motivo", detalhe obrigatório). Detalhe até 500 caracteres. Uma denúncia por pessoa por avaliação; no máximo 10 denúncias por pessoa por dia.
- Termos `'2026-12-v4'` (seções "Reputação" e "Avaliações e denúncias"), com a marca de rascunho jurídico da Entrega 1 no topo dos Termos e da Política até a revisão do advogado. Se as Entregas 3 e 4 forem publicadas juntas, juntar v3 e v4 numa versão só (`'2026-12-v3'`) para não pedir dois aceites seguidos.
- Jest `[AUT-220]` a `[AUT-229]`; RF054 (reputação factual), RF055 (denúncia de avaliação). Commits na branch `feat/protecao-alugueis`, sem push, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Execução

- Só existe o banco de produção (sem ambiente de teste), e o MCP do Supabase é somente leitura. Quem implementa **não** aplica migrations nem roda SQL: escreve a migration, o rollback e o script de teste, e deixa o passo "rodar o script" para a pausa.
- **Pausa ao fim da entrega:** Lucas aplica `20261228` → `20261230` no SQL Editor, roda `supabase/testes/teste_reputacao.sql` e devolve o resultado.
- Os scripts de teste rodam em produção: só criam e alteram linhas próprias, dentro de sub-blocos desfeitos com `errcode = 'P0001'`; nunca alteram linhas que já existem.

## Review Focus

- **Aluguel encerrado por reclamação do locatário** (`nao_entregue`/`nao_funciona`, sem `recebido_em`): não conta como realizado para ninguém; aluguel antigo concluído sem reclamação conta (script SQL, Task 1).
- **Solicitação de moderação** (`eh_moderacao = true`) concluída: não conta (script SQL, Task 1).
- **Conta anonimizada ou inexistente**: `reputacao_factual` devolve `null` e o selo não aparece, sem erro na tela (script SQL, Task 1; Jest, Task 2).
- **Denúncia repetida, da própria avaliação ou acima do limite diário**: mensagens `'Você já denunciou esta avaliação.'`, `'Você não pode denunciar a própria avaliação.'`, `'Você atingiu o limite de denúncias por hoje.'` (script SQL, Task 3; Jest, Task 4).
- **Avaliação com várias denúncias removida**: todas as denúncias abertas dela viram `removida`, a cópia da avaliação fica, nenhuma fica `aberta` apontando para nada (script SQL, Task 3).

---

### Task 1: Reputação factual no banco

**Files:**
- Create: `supabase/migrations/20261228_reputacao_factual.sql`, `supabase/rollback/20261228_reputacao_factual_rollback.sql`, `supabase/testes/teste_reputacao.sql` (seção 1)

**Interfaces:**
- Produces: `public.reputacao_factual(p_idusuario bigint) returns jsonb` — security definer, `set search_path = public`, grant só para `authenticated`; `null` se o usuário não existe ou tem `anonimizado_em`; senão `{ "alugueis_realizados": int, "acordos_descumpridos": int, "acordos_quitados_depois": int, "cpf_informado": boolean }` com as regras das Global Constraints (`cpf_informado` = `cpf_hash is not null`).

- [ ] **Step 1: Write seção 1 do script (falha antes)**

Casos: locador e locatário de aluguel `concluido` com `recebido_em` → 1 para cada; concluído antigo sem `recebido_em` e sem reclamação → conta; concluído com reclamação `nao_entregue` e sem `recebido_em` → não conta; `eh_moderacao` → não conta; `cancelado` → não conta; reclamação aberta pelo locador em `acordo_descumprido` → conta para o locatário, não para o locador; com `quitado_em` → `acordos_quitados_depois = 1`; usuário com `anonimizado_em` → `null`; `anon` não executa a função.

- [ ] **Step 2: Write migration + rollback; rodar o script (Lucas) e conferir OK; commit**

```bash
git add supabase/migrations/20261228_reputacao_factual.sql supabase/rollback/20261228_reputacao_factual_rollback.sql supabase/testes/teste_reputacao.sql
git commit -m "feat: reputação factual no banco (aluguéis realizados, acordos, CPF)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Selo de reputação no perfil público e no pedido

**Files:**
- Create: `src/lib/reputacao.ts`, `src/lib/__tests__/reputacao.test.ts`, `src/components/SeloReputacao.tsx`, `src/components/__tests__/SeloReputacao.test.tsx`
- Modify: `src/components/PerfilPublico.tsx:117-125` (logo abaixo de "membro desde"), `src/components/__tests__/PerfilPublico.test.tsx`, `src/pages/Chat.tsx` (cartão do pedido `pendente`, visto pelo locador)

**Interfaces:**
- Consumes: `reputacao_factual` (Task 1).
- Produces:
  - `interface ReputacaoFactual { alugueisRealizados: number; acordosDescumpridos: number; acordosQuitadosDepois: number; cpfInformado: boolean }`
  - `buscarReputacao(idusuario: number): Promise<ReputacaoFactual | null>` (erro da RPC ou `null` → `null`)
  - `linhasReputacao(r: ReputacaoFactual): string[]` (ordem: aluguéis, acordos, CPF)
  - `RODAPE_REPUTACAO` (texto das Global Constraints)
  - `<SeloReputacao idUsuario={number} />` — carrega com `buscarReputacao`; enquanto carrega ou com `null`, não renderiza nada; `aria-label="Fatos do AlugApp"`.

- [ ] **Step 1: Write the failing tests**

- `reputacao.test.ts` — `[AUT-220] buscarReputacao chama reputacao_factual e converte os campos` (`rpc('reputacao_factual', { p_idusuario: 5 })`; jsonb → camelCase; erro → `null`; `data: null` → `null`).
- `reputacao.test.ts` — `[AUT-221] frases fixas do selo` — `{0,0,0,false}` → `['Nenhum aluguel realizado ainda', 'CPF não informado']`; `{1,0,0,true}` → `['1 aluguel realizado', 'Nenhum acordo descumprido', 'CPF informado']`; `{4,1,1,true}` → `['4 aluguéis realizados', '1 acordo não cumprido no prazo (quitado depois)', 'CPF informado']`; `{6,3,1,true}` → linha `'3 acordos não cumpridos no prazo (1 quitado depois)'`; `{6,3,2,true}` → `'3 acordos não cumpridos no prazo (2 quitados depois)'`; `{6,2,0,true}` → `'2 acordos não cumpridos no prazo'`.
- `SeloReputacao.test.tsx` — `[AUT-222] mostra as frases e o rodapé; com null não mostra nada` (mock de `buscarReputacao`).
- `PerfilPublico.test.tsx` — `[AUT-223] perfil público mostra o selo de reputação do usuário` (mock do módulo `../SeloReputacao` registrando o `idUsuario` recebido).

- [ ] **Step 2: Run to verify they fail**

Run: `CI=true npx react-scripts test --watchAll=false reputacao SeloReputacao PerfilPublico`
Expected: FAIL

- [ ] **Step 3: Implement `reputacao.ts`, `SeloReputacao` e as duas integrações**

Visual discreto (texto cinza, ícones `lucide-react` `CheckCircle2`/`AlertCircle`), sem cor de "nota". No Chat, o selo aparece no cartão do pedido `pendente` para o locador, com o título "Sobre <primeiro nome do locatário>".

- [ ] **Step 4: Run tests, type check, commit**

Run: `CI=true npx react-scripts test --watchAll=false reputacao SeloReputacao PerfilPublico && npx tsc --noEmit` → PASS

```bash
git add src/lib/reputacao.ts src/lib/__tests__/reputacao.test.ts src/components/SeloReputacao.tsx src/components/__tests__/SeloReputacao.test.tsx src/components/PerfilPublico.tsx src/components/__tests__/PerfilPublico.test.tsx src/pages/Chat.tsx
git commit -m "feat: selo de reputação factual no perfil público e no pedido

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Denúncia de avaliação no banco

**Files:**
- Create: `supabase/migrations/20261229_denuncia_avaliacao.sql` + rollback
- Modify: `supabase/testes/teste_reputacao.sql` (seção 2)

**Interfaces:**
- Produces (SQL):
  - `public.avaliacao_denuncia (id bigserial primary key, idavaliacao integer references avaliacao(idavaliacao) on delete set null, iddenunciante bigint references users(id) on delete set null, motivo text not null check (motivo in ('ofensiva','falsa','dados_pessoais','outro')), detalhe text check (detalhe is null or char_length(detalhe) <= 500), check (motivo <> 'outro' or nullif(btrim(detalhe), '') is not null), nota_copia smallint not null, comentario_copia text, idavaliador bigint, idavaliado bigint, status text not null default 'aberta' check (status in ('aberta','removida','mantida')), decidida_em timestamptz, decisao_motivo text, criada_em timestamptz not null default now(), unique (idavaliacao, iddenunciante))`. RLS ligada; select só para `is_admin()`; sem escrita direta.
  - `public.denunciar_avaliacao(p_idavaliacao integer, p_motivo text, p_detalhe text default null) returns bigint` — security definer, `authenticated`; recusa conta banida; mensagens: `'Avaliação não encontrada.'`, `'Você não pode denunciar a própria avaliação.'`, `'Você já denunciou esta avaliação.'`, `'Você atingiu o limite de denúncias por hoje.'` (10 em 24 h), `'Descreva o motivo da denúncia.'` (`outro` sem detalhe), `'O detalhe pode ter até 500 caracteres.'`; grava a cópia (`nota`, `comentario`, `idavaliador`, `idavaliado`).
  - `public.admin_decidir_denuncia_avaliacao(p_iddenuncia bigint, p_decisao text, p_motivo text) returns void` — `is_admin()`; `p_decisao` ∈ `('remover','manter')`; motivo obrigatório (`'Informe o motivo.'`); `remover`: marca todas as denúncias abertas da mesma avaliação como `removida` (com `decidida_em`, `decisao_motivo`) **antes** de apagar a avaliação e registra `registrar_audit_log_admin('delete_review', 'Avaliação #<id>', 'Denúncia #<iddenuncia>: <motivo>')`; `manter`: marca todas as abertas da avaliação como `mantida` e registra `'keep_review'`. Denúncia já decidida → `'Esta denúncia já foi analisada.'`.
  - `job_apagar_registros_vencidos()` (Entrega 3) redefinida para também apagar `avaliacao_denuncia` decididas há mais de 5 anos (`iddenunciante` vira `null` se a conta for excluída de vez, para não travar `admin_delete_user`).

- [ ] **Step 1: Write seção 2 do script (falha antes)**

Casos: denúncia válida cria a linha com a cópia; repetida, da própria avaliação, `outro` sem detalhe, detalhe de 501 caracteres, 11ª no dia → mensagens exatas; cliente não lê nem escreve a tabela direto; Admin remove com duas denúncias abertas → as duas `removida`, `idavaliacao` nulo depois do delete, cópia preservada, uma linha nova em `admin_audit_logs`; Admin mantém → `mantida`; não admin chamando a decisão → erro de acesso; conta sem contrato com denúncia feita é excluída por `admin_delete_user` sem erro; denúncia decidida há 5 anos e 1 dia some no job.

- [ ] **Step 2: Write migration + rollback; commit**

```bash
git add supabase/migrations/20261229_denuncia_avaliacao.sql supabase/rollback/20261229_denuncia_avaliacao_rollback.sql supabase/testes/teste_reputacao.sql
git commit -m "feat: denúncia de avaliação com decisão auditada do Admin

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Denúncia na tela e revisão no Admin

**Files:**
- Create: `src/lib/avaliacoes.ts`, `src/lib/__tests__/avaliacoes.test.ts`, `src/components/ModalDenunciarAvaliacao.tsx`, `src/components/__tests__/ModalDenunciarAvaliacao.test.tsx`
- Modify: `src/components/AvaliacoesUsuario.tsx`, `src/components/__tests__/AvaliacoesUsuario.test.tsx`, `src/lib/admin.ts` (junto de `deleteAvaliacao`, ~linha 371), `src/lib/__tests__/admin.test.ts`, `src/pages/Admin.tsx` (aba `reviews`, ~linha 1379; carga em ~325)

**Interfaces:**
- Consumes: RPCs da Task 3; `useAuth()` (`src/contexts/AuthContext.tsx`, `profile.id`).
- Produces:
  - `avaliacoes.ts`: `type MotivoDenuncia = 'ofensiva' | 'falsa' | 'dados_pessoais' | 'outro'`; `MOTIVOS_DENUNCIA: { id: MotivoDenuncia; rotulo: string }[]` (rótulos das Global Constraints); `denunciarAvaliacao(idavaliacao: number, motivo: MotivoDenuncia, detalhe?: string): Promise<{ ok: boolean; mensagem: string }>` (sucesso: `'Denúncia enviada. A equipe do AlugApp vai analisar.'`; erro: mensagem do banco).
  - `<ModalDenunciarAvaliacao idavaliacao aberto onFechar />`.
  - `admin.ts`: `interface DenunciaAvaliacao { id: number; idavaliacao: number | null; motivo: MotivoDenuncia; detalhe: string | null; criada_em: string }`; `listarDenunciasAbertas(): Promise<DenunciaAvaliacao[]>`; `agruparDenunciasPorAvaliacao(lista: DenunciaAvaliacao[]): Map<number, { total: number; motivos: MotivoDenuncia[]; ids: number[] }>`; `decidirDenunciaAvaliacao(iddenuncia: number, decisao: 'remover' | 'manter', motivo: string): Promise<{ success: boolean; message: string }>`.

- [ ] **Step 1: Write the failing tests**

- `avaliacoes.test.ts` — `[AUT-224] denunciarAvaliacao chama a RPC e devolve a mensagem do banco` (`rpc('denunciar_avaliacao', { p_idavaliacao: 8, p_motivo: 'ofensiva', p_detalhe: null })`; erro `'Você já denunciou esta avaliação.'` repassado).
- `ModalDenunciarAvaliacao.test.tsx` — `[AUT-225] "Outro motivo" exige detalhe e o detalhe para em 500 caracteres` (botão "Enviar denúncia" desabilitado com `outro` e detalhe vazio; `maxLength=500`).
- `AvaliacoesUsuario.test.tsx` — `[AUT-226] "Denunciar" aparece para pessoa logada que não é a autora` (sem perfil → não aparece; `profile.id` igual a `idavaliador` → não aparece; outro id → aparece e abre o modal).
- `admin.test.ts` — `[AUT-227] decidirDenunciaAvaliacao exige motivo e chama a RPC` (vazio → `{ success: false, message: 'Informe o motivo.' }` sem RPC; `('remover', 'ofensiva')` → `rpc('admin_decidir_denuncia_avaliacao', { p_iddenuncia: 4, p_decisao: 'remover', p_motivo: 'ofensiva' })`).
- `admin.test.ts` — `[AUT-228] agruparDenunciasPorAvaliacao soma por avaliação e ignora as sem avaliação` (três denúncias, duas da avaliação 8 com motivos diferentes, uma com `idavaliacao` nulo → `Map { 8 => { total: 2, motivos: ['ofensiva','falsa'], ids: [1,2] } }`).

- [ ] **Step 2: Run to verify they fail**

Run: `CI=true npx react-scripts test --watchAll=false avaliacoes ModalDenunciarAvaliacao AvaliacoesUsuario admin`
Expected: FAIL

- [ ] **Step 3: Implement lib, modal, botão e Admin**

`AvaliacoesUsuario`: link discreto "Denunciar" em cada avaliação listada. `Admin.tsx` aba `reviews`: filtro "Só denunciadas (<n>)"; em cada avaliação denunciada, total e motivos; botões "Remover" (passa a usar `decidirDenunciaAvaliacao(..., 'remover', motivo)` quando há denúncia; sem denúncia continua `deleteAvaliacao`) e "Manter", os dois pedindo motivo.

- [ ] **Step 4: Run tests, type check, commit**

Run: `CI=true npx react-scripts test --watchAll=false avaliacoes ModalDenunciarAvaliacao AvaliacoesUsuario admin && npx tsc --noEmit` → PASS

```bash
git add src/lib/avaliacoes.ts src/lib/__tests__/avaliacoes.test.ts src/components/ModalDenunciarAvaliacao.tsx src/components/__tests__/ModalDenunciarAvaliacao.test.tsx src/components/AvaliacoesUsuario.tsx src/components/__tests__/AvaliacoesUsuario.test.tsx src/lib/admin.ts src/lib/__tests__/admin.test.ts src/pages/Admin.tsx
git commit -m "feat: botão de denunciar avaliação e revisão das denúncias no Admin

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Termos v4, Política e documentação

**Files:**
- Create: `supabase/migrations/20261230_termos_v4.sql` + rollback (`termos_versao_vigente()` → `'2026-12-v4'`)
- Modify: `src/lib/termos.ts`, `src/lib/__tests__/termos.test.ts`, `public/termos-de-uso.html`, `public/politica-privacidade.html`, `DOCUMENTACAO.md`, `qase/casos.json`

- [ ] **Step 1: Write the failing test**

`termos.test.ts` — `[AUT-229] VERSAO_TERMOS é '2026-12-v4'`.

- [ ] **Step 2: Run (FAIL), implement, run (PASS)**

Run: `CI=true npx react-scripts test --watchAll=false termos`

- [ ] **Step 3: Textos**

- Termos `2026-12-v4`: seção "Reputação" (o que aparece, de onde vem, que o AlugApp não avalia nem garante ninguém, que o CPF só tem os dígitos conferidos) e "Avaliações e denúncias" (avaliações são conteúdo de quem escreveu; qualquer pessoa pode denunciar; o AlugApp remove o que violar os Termos; o resto fica).
- Política: dados usados na reputação e na denúncia (quem denunciou é visto só pelo Admin; cópia da avaliação guardada com a denúncia por 5 anos).
- `DOCUMENTACAO.md`, seção "Entrega 4 — Reputação": ordem das migrations `20261228` → `20261230`, sem Edge Function nova, nova versão do app Android.
- `qase/casos.json`: AUT-220 a AUT-229 + manuais "Locador vê os fatos do locatário no pedido", "Usuário denuncia avaliação e Admin remove", "Admin mantém avaliação denunciada".

- [ ] **Step 4: Full check e commit**

Run: `CI=true npx react-scripts test --watchAll=false && npx tsc --noEmit` → PASS

```bash
git add supabase/migrations/20261230_termos_v4.sql supabase/rollback/20261230_termos_v4_rollback.sql src/lib/termos.ts src/lib/__tests__/termos.test.ts public/termos-de-uso.html public/politica-privacidade.html DOCUMENTACAO.md qase/casos.json
git commit -m "docs: Termos v4 com reputação e denúncia; documentação da Entrega 4

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
