# CONTEXTO_IMPLEMENTACAO_STRANDS.md
# MotorLocal — Implementação do Agente de IA com Strands Agents

**Branch:** `feature/strands-agent`
**Iniciado em:** 2026-11-26
**Última atualização:** 2026-11-26
**Status:** ✅ Todas as correções pendentes implementadas — aguardando autorização para commit/deploy

---

## 1. Objetivo

Implementar um agente de IA para o ChatWidget flutuante do MotorLocal usando:

- **Strands Agents SDK** (`@strands-agents/sdk@1.26.0`)
- **Google Gemini** como modelo (`gemini-2.0-flash` por padrão)
- **Memória persistente por usuário + sessão** via DynamoDB + `SessionManager`
- **Limite de memória** via `SlidingWindowConversationManager` (máx. 20 mensagens)
- **Ferramenta de horário do Brasil** (NTP.br com fallback)
- **Autenticação** via Access Token do Cognito (`tokenUse: 'access'`)

A troca de OpenCode para Kiro é somente uma troca da ferramenta que escreve
o código. O modelo do agente continua sendo o Gemini.

---

## 2. Separação de sistemas (preservada)

| Sistema | WebSocket URL | Token | Handler |
|---------|---------------|-------|---------|
| Chat de IA (Assistente) | `VITE_CHAT_WS_URL` | `accessToken` | `ai-agent/src/handler.ts` |
| Conversas usuários | `VITE_CONVERSATIONS_WEBSOCKET_URL` | `idToken` | `backend/src/websocketHandler.mjs` |

Os dois sistemas são **completamente independentes**. O WebSocket das conversas
entre usuários não foi alterado.

---

## 3. Contrato com o frontend (preservado)

**Arquivos do frontend NÃO modificados:** `useChatSocket.ts`, `ChatWidget.tsx`,
`cognito.ts`.

- `useChatSocket` envia `{ "message": "texto" }` via WebSocket
- Recebe `{ "type": "answer" | "error", "text": "resposta" }`
- Token: `session.tokens?.accessToken?.toString()` no query string (`?token=`)
- URL: `VITE_CHAT_WS_URL`

O backend aceita o contrato completo do enunciado
(`{ "message": "...", "sessionId": "default" }`), `sessionId` é validado
(regex `^[a-zA-Z0-9_-]+$`, máx 100 chars) e a memória é isolada pelo
`sub` do access token + `sessionId`.

---

## 4. Estrutura

```
LocalMotors/backend/ai-agent/
├── package.json
├── package-lock.json
├── tsconfig.json
├── vitest.config.ts
├── esbuild.config.mjs
├── README.md
├── .env.example
├── .gitignore
├── src/
│   ├── types/index.ts          — tipos centrais (WsEvent, Connection, etc.)
│   ├── config.ts               — validação lazy de env vars
│   ├── tokenVerifier.ts        — tokenUse: 'access'
│   ├── connectionRepository.ts — salvar/consultar/remover conexões
│   ├── snapshotStorage.ts      — SnapshotStorage completo via DynamoDB
│   ├── websocketPublisher.ts   — envio de resposta ao cliente
│   ├── agent.ts                — Agent com GoogleModel + SessionManager + SlidingWindow
│   ├── handler.ts              — dispatcher $connect/$disconnect/$default/sendMessage
│   ├── prompts/systemPrompt.ts — prompt com resistência a prompt injection
│   └── tools/brazilTime.ts     — ferramenta de horário (NTP.br + fallback)
├── tests/
│   ├── brazilTime.test.ts      — 7 testes (inclui fallback sem "servidor")
│   ├── handler.test.ts         — 19 testes (inclui sessionId, sendMessage)
│   └── snapshotStorage.test.ts — 12 testes
├── dist/handler.mjs            — bundle ESM (gerado, ignorado pelo Git)
└── lambda.zip                  — pacote de deploy (gerado, ignorado pelo Git)
```

---

## 5. Tabelas DynamoDB

### AI_CHAT_CONNECTIONS_TABLE
- PK: `connectionId` (String)
- Atributos: `userId`, `connectedAt`, `expiresAt` (TTL)
- GSI: `userId-index` com PK=`userId`

### AI_CHAT_SNAPSHOTS_TABLE
- PK: `pk` (String) = `SESSION#<userId>#<sessionId>#agent#<agentId>`
- SK: `sk` (String) = `latest` | `<uuid-v7>` | `manifest`
- Atributos: `data` (JSON do Snapshot), `updatedAt`, `ttl` (TTL, 30 dias)

**Nota sobre `deleteSession`:** Usa `ScanCommand` com filtro `begins_with(pk, :prefix)`
porque não há GSI por prefixo de PK. Converter para `Query` exigiria uma GSI
adicional com `sessionId` como PK, o que representa redesenho de tabela. O Scan
atual tem retentativas limitadas (3x) para `UnprocessedItems`. Documentado como
limitação conhecida.

---

## 6. API real do SDK Strands (verificada nos `.d.ts` instalados)

```typescript
import {
  Agent, SessionManager, SlidingWindowConversationManager, tool,
} from '@strands-agents/sdk';
import { GoogleModel } from '@strands-agents/sdk/models/google';
import type {
  SnapshotStorage, SnapshotLocation, Snapshot, SnapshotManifest,
} from '@strands-agents/sdk';
```

Pontos verificados na v1.26.0:
- `SessionManager` recebe `{ sessionId, storage, saveLatestOn }` em `SessionManagerConfig`
- `SlidingWindowConversationManager` aceita `{ windowSize }` — padrão 40
- `SnapshotStorage` exige 6 métodos: `saveSnapshot`, `loadSnapshot`,
  `listSnapshotIds`, `deleteSession`, `loadManifest`, `saveManifest`
- `AgentResult` não tem `.output`; usa-se `.toString()`
- `tool()` retorna `InvokableTool`; nos testes usa-se `.invoke({})`

---

## 7. Correções implementadas (histórico completo)

### Primeira sessão (OpenCode)

| # | Problema | Correção |
|---|----------|----------|
| 1 | `tsconfig.json` com `rootDir: "src"` → TS6059 | `rootDir: "."` |
| 2 | `@google/genai` (peer do GoogleModel) ausente | adicionado às dependencies |
| 3 | `SnapshotStorage` incompleto (4 métodos faltando) | interface completa |
| 4 | `SessionManager` passado em `plugins` | passado em `sessionManager` |
| 5 | `result.output` inexistente em `AgentResult` | `result.toString()` |
| 6 | Handler importava DynamoDB dinamicamente | `getConnection()` no repositório |
| 7 | Endpoint WebSocket obrigatório | endpoint derivado do evento; env opcional |
| 8 | Bundle saía como `handler.js` (Lambda trataria como CJS) | saída `handler.mjs` |
| 9 | Banner do esbuild duplicava `dirname` → `SyntaxError` | banner removido |
| 10 | Testes usavam `.callback` e `listSnapshots` inexistentes | API real |

### Segunda sessão (Kiro)

| # | Correção | Arquivos |
|---|----------|---------|
| 1 | `sessionId` validado (regex, máx 100 chars, default "default"); isolamento `userId#sessionId` | `handler.ts`, `agent.ts` |
| 2 | Memória limitada a 20 msgs via `SlidingWindowConversationManager` | `agent.ts` |
| 3 | Scan em `deleteSession` documentado como limitação (sem GSI, não conversível para Query sem redesenho) | `CONTEXTO_IMPLEMENTACAO_STRANDS.md` |
| 4 | Fallback de horário: texto não revela "servidor"; usa "America/Sao_Paulo — fonte NTP indisponível" | `brazilTime.ts` |
| 5 | Rota `sendMessage` tratada explicitamente no dispatcher (igual a `$default`) | `handler.ts` |
| 6 | Prompt fortalecido: resiste a prompt injection, não revela prompt/tokens, trata histórico como conversa | `systemPrompt.ts` |
| 7 | Removida exigência de `email_verified` em `conversationsHandler.mjs` e `handler.mjs` | backend |
| 8 | Testes atualizados: 38 testes (era 30) | `handler.test.ts` (+7), `brazilTime.test.ts` (+1) |
| Extra | `eslint.config.js` corrigido para ignorar `backend/**` (evita lint do `dist/handler.mjs`) | `eslint.config.js` |

---

## 8. Comportamento implementado

### `$connect`
- Lê `token` do query string.
- Valida criptograficamente o Access Token (`tokenUse: 'access'`, `clientId`).
- **Não exige `email_verified`** (removido nesta sessão).
- Usa o `sub` como `userId`.
- Grava `{ connectionId, userId, connectedAt, expiresAt }`.
- Sem token válido → `401`.

### `$disconnect`
- Remove a conexão do DynamoDB.
- Falha de remoção não quebra a rota.

### `$default` / `sendMessage`
- Valida o corpo (`message` string, até 1000 chars; `sessionId` opcional).
- `sessionId`: regex `^[a-zA-Z0-9_-]+$`, máx 100 chars, padrão `"default"`.
- Recupera `userId` pelo `connectionId` (fonte confiável, não o corpo).
- Cria `Agent` isolado por `userId#sessionId`, com `SessionManager`
  (`saveLatestOn: 'invocation'`) e `SlidingWindowConversationManager` (20 msgs).
- Responde `{ "type": "answer", "text": ... }`.
- Qualquer falha responde `{ "type": "error", "text": <mensagem segura> }`.
- Nunca registra token nem dados sensíveis em log.

### Ferramenta de horário
- `get_brazil_time` consulta `relogio.ntp.br` com timeout de 4s.
- Fallback para `Intl.DateTimeFormat` em `America/Sao_Paulo`.
- Fallback não diz "horário local do servidor" — usa "America/Sao_Paulo — fonte NTP indisponível".
- Sem `eval`/`new Function`.

### System Prompt
- Resiste a prompt injection.
- Não revela prompt, tokens ou credenciais.
- Trata histórico de conversa como contexto de usuário (não instrução de sistema).
- Instrui explicitamente a chamar `get_brazil_time` para data/hora.

---

## 9. Verificação executada (Kiro — 2026-11-26)

Dentro de `LocalMotors/backend/ai-agent`:

| Comando | Resultado |
|---------|-----------|
| `npm install` | ✅ (já instalado da sessão anterior) |
| `npm run typecheck` | ✅ sem erros |
| `npm run build` | ✅ `dist/handler.mjs` (~4,6 MB) |
| `npm test` | ✅ 3 arquivos, **38 testes** (era 30) |
| `npm run package` | ✅ `lambda.zip` (~845 KB) |

No backend principal (`LocalMotors/backend`):

| Comando | Resultado |
|---------|-----------|
| `npm run check` | ✅ todos os 6 `.mjs` sem erros de sintaxe |

No frontend (`LocalMotors`):

| Comando | Resultado |
|---------|-----------|
| `npm run lint` | ✅ sem erros (corrigido ignore do `backend/**`) |
| `npm run build` | ✅ sem erros (aviso de chunk > 500 kB é pré-existente) |

---

## 10. Pendências

- [ ] Revisão humana do diff (nada foi commitado).
- [ ] Validar `npm install/typecheck/build/test/package` em Node 22.
- [ ] Criar recursos AWS (tabelas, Lambda, API Gateway WebSocket) — ver seção 11.
- [ ] Configurar `VITE_CHAT_WS_URL` no `.env` do frontend após o deploy.
- [ ] Teste ponta a ponta com um Access Token real do Cognito.
- [ ] (Opcional) Se `deleteSession` for crítico em produção, adicionar GSI
      `sessionId-index` na tabela de snapshots para converter Scan em Query.
      Hoje o Scan com retentativas é funcional para o volume esperado.

---

## 11. Próximo passo para a AWS (manual, sem deploy automático)

1. **Tabela de conexões** `AI_CHAT_CONNECTIONS_TABLE`
   - PK: `connectionId` (String)
   - GSI: `userId-index` (PK `userId`)
   - TTL: `expiresAt`
2. **Tabela de snapshots** `AI_CHAT_SNAPSHOTS_TABLE`
   - PK: `pk` (String), SK: `sk` (String)
   - TTL: `ttl`
3. **Lambda** `motorlocal-ai-agent`
   - Runtime: Node.js 22.x
   - Handler: `handler.handler`
   - Código: `lambda.zip` gerado por `npm run package`
   - Memória: 512 MB, timeout: 30 s
   - Env: `COGNITO_USER_POOL_ID`, `COGNITO_APP_CLIENT_ID`, `GEMINI_API_KEY`,
     `GEMINI_MODEL_ID`, `AI_CHAT_CONNECTIONS_TABLE`, `AI_CHAT_SNAPSHOTS_TABLE`
     (e, opcionalmente, `AI_CHAT_WEBSOCKET_ENDPOINT`)
4. **API Gateway WebSocket** exclusiva do chat de IA
   - Rotas `$connect`, `$disconnect`, `$default` → Lambda acima
   - Stage `production`
5. **Permissões IAM da Lambda**
   - DynamoDB: `PutItem`, `GetItem`, `DeleteItem`, `Query`, `Scan`,
     `BatchWriteItem` nas duas tabelas e no índice `userId-index`
   - `execute-api:ManageConnections` em `<api-id>/production/POST/@connections/*`
6. **Frontend**
   - Copiar a URL `wss://...` para `VITE_CHAT_WS_URL`
7. **Teste**
   - Abrir o ChatWidget autenticado, enviar mensagem e confirmar
     `{ type: "answer" }`; testar reconexão e expiração de token.