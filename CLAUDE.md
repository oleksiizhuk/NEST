# CLAUDE.md — NestJS E-Commerce API

## Project Overview

NestJS REST API with Clean Architecture. MongoDB via Mongoose. JWT authentication. Swagger docs at `/api/docs`.

**Stack:** NestJS 9 · MongoDB (Atlas) · Mongoose · Passport JWT · Swagger · Handlebars (email) · Tesseract.js (OCR) · Anthropic SDK + MCP (IDE bridge) · Vercel (deployment)

---

## Commands

```bash
npm run start:dev     # development with watch
npm run build         # production build
npm run start:prod    # run compiled dist
npm test              # unit tests (Jest)
npm run test:e2e      # e2e tests
npm run test:cov      # coverage report
npm run lint          # eslint --fix
npm run format        # prettier
```

---

## Architecture — Clean Architecture

The project follows Clean Architecture with strict layer boundaries. Dependencies always point **inward** (infrastructure → application → domain).

```
src/
├── domain/                          # No framework dependencies
│   ├── user/
│   │   ├── user.entity.ts           # Pure TS class with toPublicProfile()
│   │   └── user.repository.interface.ts  # IUserRepository + USER_REPOSITORY token
│   ├── product/
│   │   ├── product.entity.ts        # Product class + IPaginationProduct
│   │   └── product.repository.interface.ts
│   └── shopping-cart/
│       ├── shopping-cart.entity.ts  # ShoppingCart: addItem() + calculatePrice()
│       └── shopping-cart.repository.interface.ts
│
├── application/                     # Use cases — one file per operation
│   ├── user/use-cases/              # GetUsers, CreateUser, GetById, GetByEmail, Update, Delete, UpdateShoppingCart
│   ├── auth/                        # IPasswordHasher, ITokenService + use-cases: Login, Register, RefreshToken, GetProfile
│   ├── product/use-cases/           # GetProducts, GetProductById, AddProduct
│   ├── shopping-cart/use-cases/    # CreateCart, AddItem, GetCart, CompleteOrder
│   ├── learn-path/use-cases/        # RegisterLearnPathUser, LoginLearnPathUser, VerifyLearnPathSession, GetLearnPathBoard, SetLearnPathProgress
│   └── mcp/                         # ICodeAssistantService + StartTask / AskClaude / ReportOutcome / ListOpenTasks
│
├── infrastructure/
│   ├── database/
│   │   ├── schemas/                 # Mongoose schemas (UserDocument, ProductDocument, ShoppingCartDocument)
│   │   ├── mappers/                 # DB doc → Domain entity (UserMapper, ProductMapper, ShoppingCartMapper)
│   │   └── repositories/           # MongoUserRepository, MongoProductRepository, MongoShoppingCartRepository
│   ├── anthropic/                   # AnthropicCodeAssistantService (Claude behind /mcp) + code-assistant.prompts.ts
│   ├── mcp/                         # createMcpServer() — start_task, ask_advice, report_outcome, list_open_tasks + protocol instructions
│   └── http/
│       ├── user/                    # Controller + DTO + Module
│       ├── auth/                    # Controller + DTOs + Guards + Strategies + Module
│       ├── product/                 # Controller + Module
│       ├── shopping-cart/          # Controller + Module
│       └── mcp/                     # POST /mcp (MCP Streamable HTTP) + bearer guard + Module
│
└── route/app/app.module.ts          # Root module — imports infrastructure modules
```

### DI Tokens
```typescript
USER_REPOSITORY         // IUserRepository
PRODUCT_REPOSITORY      // IProductRepository
SHOPPING_CART_REPOSITORY // IShoppingCartRepository
CODE_ASSISTANT_SERVICE  // ICodeAssistantService (Anthropic behind /mcp)
```

Binding happens in each module's `providers`:
```typescript
{ provide: USER_REPOSITORY, useClass: MongoUserRepository }
```

---

## Key Conventions

### Adding a new feature
1. **Domain** — add entity + repository interface (no imports from NestJS)
2. **Application** — one use case per operation, inject repository via `@Inject(TOKEN)`
3. **Infrastructure/database** — add Mongoose schema + mapper + repository implementation
4. **Infrastructure/http** — thin controller that calls use case, DTO for validation, module wiring

### Naming
- Domain entities: `User`, `Product`, `ShoppingCart` (plain TS classes)
- Mongoose schemas: `UserDocument`, `ProductDocument`, `ShoppingCartDocument`
- Repositories: `MongoUserRepository`, `MongoProductRepository`
- Use cases: `<Action><Entity>UseCase` → `CreateUserUseCase`, `GetProductByIdUseCase`
- Mappers: `UserMapper.toDomain(doc)` — static methods only

### Controllers are thin
Controllers only handle HTTP concerns (parsing request, calling use case, returning response). No business logic in controllers.

### Business logic in domain
`ShoppingCart.addItem()` and `calculatePrice(items)` live in the entity, not the repository.

---

## Environment Variables

Copy `.env.example` to `.env` and fill in:

```
MONGODB_URI=            # MongoDB connection string (required, the app fails to start without it)
JWT_SECRET=             # JWT signing secret
MAIL_HOST=
MAIL_PORT=
MAIL_USER=
MAIL_PASS=
MAIL_SENDER=
APP_NAME=
B_API_KEY=              # Binance API key
B_API_SECRET=           # Binance API secret
ANTHROPIC_KEY=          # Anthropic API key (Telegram bot + /mcp)
CCDVF_MODEL=            # On-demand CCDV-F question generator, default claude-sonnet-5-5
MCP_TOKEN=              # Bearer token an IDE must send to POST /mcp (unset = closed)
MCP_STATS_TOKEN=        # Owner-only bearer for GET /mcp/stats (openssl rand -hex 32); unset, under 32 chars or equal to MCP_TOKEN = closed
MCP_AI_MODEL=           # Default model for ask_advice: opus|sonnet|fable or raw id, default opus
MCP_AI_EFFORT=          # low|medium|high|xhigh|max, default high; fable is held at medium (EFFORT_CEILING), whatever is set here
MCP_DAILY_LIMIT=        # Daily /mcp budget in cost units per UTC day (sonnet/start_task 1, opus 2, fable 4; Mongo counter); unset = 200, 0 = off
TELEGRAM_WEBHOOK_URL=   # Public webhook URL the prod app registers with Telegram on cold start
CORS_ORIGIN=            # Comma-separated allowed CORS origins; unset = open
TELEGRAM_PM_CHAT_IDS=   # Chats where the bot is project manager ("owner" = TELEGRAM_OWNER_ID); others get the persona
PM_DIGEST_CHAT_ID=      # Chat for the weekday digest; unset = refresh only
PM_AUDIT_CHAT_IDS=      # Where the consistency-audit checklists go ("owner" allowed, "off" = no audit); default PM_DIGEST_CHAT_ID, else the owner
PM_AUDIT_REPOS=         # Repo roles for the audit, e.g. web=repo-a,mobile=repo-b,backend=repo-c (each must be in PM_CODE_REPOS); unset = the model works roles out from map:* docs
PM_RELEASE_DATE=        # YYYY-MM-DD the team is aiming at
PM_FOCUS_PERSON=        # Optional: personal mode from env (a Jira display name); the admin Settings page can set or change it at runtime
PM_PROJECT_BRIEF=       # Team, process, risks — project-specific, never committed
PM_AI_MODEL=            # default claude-opus-5-6; PM_AI_EFFORT / PM_DIGEST_EFFORT default high
PM_JIRA_PROJECTS=       # e.g. ABC,XYZ (uses JIRA_BASE_URL / JIRA_EMAIL / JIRA_API_TOKEN, read-only)
PM_RELEASE_VERSION=     # Release scope for the computed forecast; unset = all open issues. Jira: a fixVersion. Plane: the name of a label, a cycle or a module
PM_TRACKER=             # jira (default) or plane: which tracker fills the issues section. Plane needs PLANE_BASE_URL, PLANE_API_KEY (read-only, a dedicated account), PLANE_WORKSPACE (slug), PM_PLANE_PROJECTS (identifiers)
PM_PLANE_NAMES=         # Plane name → the name team settings use ("Sam=Sam Smith"); PM_PLANE_AREA_LABELS = labels that are product areas (unset = all but "type: …" and the release label)
PLANE_MCP_URL=          # Plane's MCP server (Streamable HTTP) for the bot's ticket tools and the personal feed, read-only with PLANE_API_KEY; unset = <PLANE_BASE_URL>/mcp
PM_JIRA_SPRINT_FIELD=   # Sprint custom field id, default customfield_10020
PM_JIRA_BOARD_ID=       # Jira board for the jira_sprint tool (active sprint); unset = off
PM_STATUS_MAP=          # Status name → stage for the Поток page, e.g. "Ожидает клиента=blocked, Проверка=qa" (todo/dev/review/qa/blocked/done); unset = by name, then Jira category
PM_ADMIN_EMAIL=         # Optional password login to /admin, with PM_ADMIN_PASSWORD_HASH (bcrypt hash, never the password); 5 failures in 15 min lock it
PM_IN_OWNER_GROUPS=     # Default true: every group TELEGRAM_OWNER_ID is in is a PM chat; groups without the owner get a polite pointer, no project data, no model call
PM_ADMIN_URL=           # Origin of the /admin page for login links; default: TELEGRAM_WEBHOOK_URL's origin
PM_DAILY_QUESTION_LIMIT= # Questions to the model per person per UTC day (default 7, 0 = off); owner and PM_UNLIMITED_USERNAMES (usernames, no @) are exempt
PM_ALERT_CHAT_IDS=      # Who gets proactive alerts and the weekly eval report; default "owner" (TELEGRAM_OWNER_ID's DM) only
PM_CONFLUENCE_PAGE_IDS= # Comma-separated page ids re-read on every refresh
PM_CONFLUENCE_SPACES=   # Space keys the bot may search/read on demand; PM_CONFLUENCE_EXCLUDE_PAGE_IDS never readable; PM_CONFLUENCE_ALLOW_PAGE_IDS lifts only the access-title filter for those pages (and as ancestors)
PM_KNOWLEDGE_INLINE_CHARS= # Total knowledge chars inlined in every prompt (default 60000); above it the largest docs go to an index read with read_knowledge. Upload cap 20000 chars per doc, 60000 for ref:* keys
PM_GITHUB_TOKEN=        # Fine-grained, read-only; with PM_GITHUB_ORG, PM_GITHUB_REPOS, PM_GITHUB_COMPARES (repo:base...head)
PM_FIGMA_TOKEN=         # Figma personal token (read: file content, comments, versions) with PM_FIGMA_FILE_KEYS
CRON_SECRET=            # Bearer secret Vercel Cron sends to /cron/pm/*
PM_CODE_REPOS=          # Repos the bot may read code from (defaults to PM_GITHUB_REPOS)
PM_ACTION_USER_IDS=     # Telegram user ids besides the owner who may /confirm staging actions
PM_DM_USERNAMES=        # Telegram usernames (no @) of team members who may DM the bot; their DMs get PM mode, confirming still needs PM_ACTION_USER_IDS
PM_TEAM=                # Team members' display names across Jira/Confluence/Figma; a reply from one of them answers an open question
STAGING_API_BASE_URL=   # Staging admin API; with STAGING_ALLOWED_HOSTS (exact hosts) and STAGING_FORBIDDEN_HOSTS (e.g. the prod domain)
STAGING_ADMIN_EMAIL=    # Dedicated least-privilege staging account for the bot, with STAGING_ADMIN_PASSWORD
DEV_API_BASE_URL=       # Same four settings for the dev environment (DEV_ALLOWED_HOSTS, DEV_ADMIN_EMAIL, DEV_ADMIN_PASSWORD); STAGING_FORBIDDEN_HOSTS applies to both
<P>_CLIENT_EMAIL=       # Per environment (P = DEV / STAGING): client account (falls back to <P>_ADMIN_*); <P>_PLATFORM_ADMIN_EMAIL/PASSWORD = platform admin. Tools take as=client|admin
JOB_WATCH_BOARDS=       # Ashby job-board slugs to watch (jobs.ashbyhq.com/<slug>); unset = off. JOB_WATCH_LOCATIONS (unset = anywhere), JOB_WATCH_KEYWORDS (unset = mobile/React Native/web defaults), JOB_WATCH_CHAT_ID (default TELEGRAM_OWNER_ID)
LEARN_PATH_INVITE=      # Optional invite code /learn-path/auth/register requires (constant-time compare); unset = open. LEARN_PATH_MAX_USERS caps accounts (default 20, 0 = closed)
TECH_WATCH=             # Tech tip, Mon and Fri: "off" disables (default on with ANTHROPIC_KEY and a chat). TECH_WATCH_CHAT_ID (default TELEGRAM_OWNER_ID), TECH_WATCH_FEEDS (name=url,… https only; unset = built-in official feeds), TECH_WATCH_PROFILE (the reader's stack, private), TECH_WATCH_MODEL (default claude-opus-5-5)
ENV=
PORT=3000
```

> ⚠️ The MongoDB URI and JWT secret should always come from env vars, never hardcoded.

---

## Telegram project-manager mode

In chats listed in `TELEGRAM_PM_CHAT_IDS`, chats switched on with `/pm_on`, and (by default, `PM_IN_OWNER_GROUPS`) every group the owner is a member of (checked with getChatMember, cached 10 min), the bot answers as a delivery manager on `claude-opus-5-6`. `/pm_off` is stored and beats the automatic mode. Groups without the owner get a short polite reply and never see project data; the persona remains only in private chats outside PM mode.
- `RefreshProjectSnapshotUseCase` reads Jira, Confluence, GitHub and Figma (pages/frames, recent versions, open comments) through read-only `IProjectSource`s (`src/infrastructure/project-manager/`) into a `ProjectSnapshot` in Mongo. A failed source keeps its previous text, marked stale.
- Tracker (`PM_TRACKER`, `infrastructure/project-manager/tracker.ts`): the `issues` section comes from `JiraIssueReader` or, with `plane`, from `PlaneIssueReader` (`plane-client.ts`: REST v1, GET only, `X-API-Key`, 60 requests/min, one short wait on a 429). Both fill the same `IssueFact`s and builders, so metrics, pages and alerts do not know the tracker. Plane mapping: type from a `type: …` label, areas from the other labels, category from the state group (cancelled is neither open nor done), people by first + last name, release scope = a label, cycle or module named `PM_RELEASE_VERSION`; a ticket imported from Jira takes its original date and reporter from the import footer of its description. Not read from Plane yet (one request per ticket): status history, sprints, "blocked by" — `details.stages` and `details.sprints` are null and time in status is unknown; the section says so in a "Tracker notes" block, which also tells the model that old Jira keys and Plane keys overlap. Under `plane` the Jira ticket tools (`jira_get_issue`, `jira_sprint`), the Jira index reader and Jira comments are off rather than answering with another ticket of the same number, and ticket links point at `<PLANE_BASE_URL>/<workspace>/browse/<key>`.
- Plane over MCP (`plane-mcp.client.ts`, `PLANE_MCP_URL`): the bot is an MCP client of Plane's own server (Streamable HTTP, `Authorization: Bearer <PLANE_API_KEY>` + `X-Workspace-slug`, one connection per batch of reads, always closed). The server's tools take an `action` and most can write, so the model never talks to it: only the tool + action pairs in `READ_ONLY` are ever sent (a write is refused before it leaves the process), and the model gets two tools of ours instead of Jira's — `plane_get_issue` (fields, description, the whole status history with who and when, the latest 15 comments, links) and `plane_search` (by words or an old Jira key), both limited to `PM_PLANE_PROJECTS` (`PlaneIssueDetails`, bound to `ISSUE_DETAILS` by tracker). Relations answer 404 on Community Edition and are not read. `recentComments` is empty under Plane (comments are per ticket), so `find_open_questions` and the client-question alert see no tracker comments.
- Personal feed (`WatchPersonFeedUseCase`, personal mode + Plane only, no model call; Vercel Cron `/cron/pm/feed?slot=1..13`, weekdays 06:30–18:30 UTC, `?dry=1` lists without sending): `PlanePersonFeed` reads through MCP the tickets changed since a cursor (Mongo `pmfeedstate`), oldest change first — status history and comments for the person's tickets (assignee or reporter, 2 calls), comments only for someone else's ticket changed in the last 48 h (1 call, to find an `@[uuid]` mention) — 40 calls per read, up to 3 reads a minute apart in one cron run when behind. It sends ONE message per run when someone else commented on their ticket, mentioned them, or QA returned a ticket assigned to them (`formatFeed`; each event once via `pmalerts` key `feed:<id>`; a failed send gives the events back and keeps the cursor). The first run reads 30 days back to learn the returns and announces none of it (`notifyFrom`); after a long silence only the last 3 days are news.
- QA returns (`qa-returns.ts`): from a ticket's status history, a verdict is a pass (QA/review stage → done) or a return — a status named like "QA Failed" / "Reopened", or any move from a QA stage back to dev/todo by someone else. Each return carries its number for that ticket, when it had gone to QA, what QA wrote (their comment within −1.5 h / +3 h of the move, else the first comment by anyone else within a day) and what followed (open / sent again / passed). Verdicts are rewritten per ticket on every read (Mongo `pmqaverdicts`, 180 days). "QA Failed"-like statuses map to the `dev` stage (`stages.ts`), not to the QA queue. `/fails` (owner, private; also the "🔎 Разобрать возвраты" button `qf` under a feed message with a return) runs the `<qa_returns>` block of the last 30 days through `AnswerProjectQuestionUseCase` with tools (the ticket, the PR, code): cause per return, the fix to make first, repeating causes, changes to the handover; no returns = no model call.
- `AnswerProjectQuestionUseCase` answers from the latest snapshot plus `PM_PROJECT_BRIEF`; crons keep the snapshot fresh, and it is built inline only when none exists (its age is shown to the model). The Jira and GitHub sections start with a "Computed metrics" block counted in code (`application/project-manager/metrics.ts`): scope, 14-day pace, forecast with a verdict hint, unassigned/stale/overdue items, bugs, load per person, PRs waiting for review, red pipelines. Instructions are generic and live in the repo; everything project-specific comes from env and the snapshot, because the repo is public.
- Commands: `/status` (verdict, focus per person, risks), `/refresh` (owner only), `/report` (owner only, private chat; also in personal mode): one button per person with work in the latest snapshot (`rp:<n>`, the name read back from the button label), a press sends that person's report written by `TeamReviewUseCase.personReport` (digest call, no tools, kind `report:<name>` in `pmteamreviews`; the same report again for free until the snapshot or the UTC day changes; counts toward the shared `DAILY_REVIEW_LIMIT`, checked before the call, so parallel presses can pass it by a few; a second press of a name still being written is refused per instance) and logs it with mode `pm`, so follow-up questions see it where the owner's DM is a PM chat (personal mode, or `owner` in `TELEGRAM_PM_CHAT_IDS`). The owner's private chat has a command menu (`OWNER_COMMANDS` in `telegram-webhook.bootstrap.ts`: status, report, fails, refresh, memory, admin), set with a chat-scoped `setMyCommands` on every production cold start next to the webhook and written only when it differs; nobody else is offered these commands. In a group the owner sends `/pm_on` to switch that chat to PM mode and add it to the digest (stored in Mongo `pmchats`), `/pm_off` to switch it back; nobody else can.
- `PostDailyDigestUseCase` runs from Vercel Cron on weekdays and posts to `PM_DIGEST_CHAT_ID`. The people set up on the Сотрудники page (role `pmsettings.teamRoles`, `PUT /pm-admin/team/role`; Telegram `telegramUsernames`) go with the request as a roster (`team-roster.ts`): everyone gets their own Focus line, QA included; that line (any line starting with the person's name) carries their @username, and someone without such a line gets it at their first mention; any other @handle the model writes loses its @ (`tagPeople`).
- Personal mode (`pmsettings.focusPerson`, a Jira display name matched case-insensitively, owner-only on the admin Settings page; or env `PM_FOCUS_PERSON`, which then holds even if the settings store cannot be read; empty = the team bot; a failed settings read keeps the last good settings, retried after 5 s): the bot answers only the owner's private chat and ignores every group and other DM (no reply, no model call); the digest, alerts and nudges go to the owner only, and the audit, golden eval and "Написать в чат" are off. The model sees a personal view of the snapshot (`person-scope.ts`: the person's tickets as assignee or reporter, tickets linked to them both ways, lines naming them or their GitHub login, totals; docs and design keep headings and lines about them; the rest via tools), roughly a tenth of the team prompt; alerts pass only when they name the person or a related ticket, plus release readiness and forecast. Other people's lines are dropped, totals keep their numbers without the keys ("Past due date: 3 …"), and PR lines are matched by keys in branch names too. Other admins' DMs (including /admin links) are ignored while it is on. The morning digest becomes a personal brief (today, blocked and by whom, waiting on them, returned by QA) ending in a ```proposals JSON block: up to 3 unblock proposals (`proposals.interface.ts`, Mongo `pmproposals`, 90 days). The morning is at most two messages: the brief (asked to fit one message, ~2500 chars; it carries the feed's news since the last message as `<new_for_you>` and the `<qa_returns>` block, so the feed cron does not repeat them — committed only after the brief is sent) and ONE message with all proposals, numbered, a row of ✅ Беру / ⏳ Позже / ❌ Не то per proposal (`pp:<id>:<a|s|r>`, owner-only, rated atomically; a press redraws every row from the ids in the message's keyboard). Ratings go back into the next digest as `<past_proposals>`, and the same blocker kind on the same tickets stays quiet for a while (unanswered 2 days, later 3, taken 14, not useful 30).
- A used-up Anthropic spend limit (`application/shared/ai-usage-limit.ts` reads "regain access on <date>" from the API error): the digest tells the owner once per limit date in private (`pmalerts` key `ai-limit:<date>`) and the cron ends without a 500; a PM question from the owner gets the same notice instead of the generic error; other errors still fail as before.
- Every message the bot sends links ticket keys of `PM_JIRA_PROJECTS` to Jira (`telegram-links.ts`: `text_link` entities, with mentions and URLs kept as entities; a refused entity list is resent as plain text).
- The webhook claims each `update_id` in Mongo first, so Telegram's retry of a slow answer is ignored.
- Tools (`PmToolbox`, application layer): `search_code`, `read_file`, `list_dir`, `get_pull_request` over the allowlisted repos (read-only; `.env`/key files refused, secrets masked, output wrapped as `<tool_data>`), `staging_lookup`, and `propose_create_brand`. The loop in `AnthropicProjectManagerService` is bounded (8 iterations, 16 calls, deadline) and forces a final answer with `tool_choice: none`.
- Actions target a test environment (`dev` or `staging`, `AdminTargets` builds one client per configured `DEV_*` / `STAGING_*` prefix) and are never executed by the model: `propose_create_brand` stores a `PendingAction` (Mongo `pmactions`, 10 min) and the reply gets a `/confirm <id>` line. `ConfirmPendingActionUseCase` runs it only for the owner or `PM_ACTION_USER_IDS`, claims it atomically, re-checks for a duplicate, and records the outcome (`done` / `failed` / `unknown`, no automatic retry). `HttpStagingAdmin` fails closed unless the base URL is HTTPS on an allowlisted host.
- `PUT /cron/pm/knowledge/:key` (CRON_SECRET) stores reference text such as codebase maps in Mongo `pmknowledges`. `core:brief` replaces `PM_PROJECT_BRIEF` without a redeploy; `ref:*` keys and the largest docs over `PM_KNOWLEDGE_INLINE_CHARS` are listed in a `<doc_index>` and read with `read_knowledge`; the rest is loaded into the cached prompt with its update date. `GET` lists keys and sizes only.
- Each refresh keeps the computed numbers per section, and the next snapshot shows the change since yesterday and since a week ago. The digest sees its previous digest (stored on the snapshot).
- Proactive alerts (`WatchProjectUseCase`): readers emit signals (blocker, unassigned high-priority release work, release branch red over 2 h, PR waiting for review); the watch adds client questions unanswered over 2 working days (needs `PM_TEAM`), overdue commitments from memory, and a readiness checklist at 5/2/1 working days before `PM_RELEASE_DATE`. Each rule+subject is sent once per chat (`pmalerts`, 30 days); no model call.
- Long-term memory (`pmmemories`): `propose_remember` stores a proposal; after Confirm it is saved with an expiry (decision 90 d, fact 30 d, commitment due + 7 d, person kept). It rides in the brief block as `<memory>`. `/memory` lists, `/forget <id>` removes (authorised only).
- `jira_sprint` (with `PM_JIRA_BOARD_ID`) and `release_checklist` (gates from the snapshot numbers plus `core:dod`).
- Golden eval (`RunGoldenEvalUseCase`): cases from `PUT /cron/pm/golden` run weekly through the answer pipeline (chat 0), checked by mustContain / mustNotContain (`/regex/` allowed) / maxSeconds; the report goes to the alert chats once a week.
- Access: only the owner may have code read or PRs reviewed in depth (`search_code`, `read_file`, `list_dir`, `get_pull_request` refuse for anyone else; the model is told to answer from the snapshot). Everyone else gets `PM_DAILY_QUESTION_LIMIT` questions a day (`pmquota`); commands and buttons do not count.
- Admin page (`admin/`, React + Vite, built on deploy into `public/admin`, served at `/admin/`): the owner sends `/admin` to the bot in private and gets a one-time link (10 min, `pmadminlogins`, only its hash stored); `POST /pm-admin/login` turns it into a 7-day session JWT (`typ: pm-admin`, `sub` = TELEGRAM_OWNER_ID). Alternatively `POST /pm-admin/password-login` with `PM_ADMIN_EMAIL` + a password checked against `PM_ADMIN_PASSWORD_HASH` followed by a Telegram prompt to the owner ("Это вы?" with Confirm / Deny, 2 minutes, `pmadminapprovals`); the page polls `POST /pm-admin/password-login/status` and gets the session once after Confirm. 5 wrong passwords or a Deny lock password login for 15 minutes; if the prompt cannot be sent, login fails closed. The owner can add other people (`pmsettings.adminUsers`, `AdminAccess`, `GET/POST /pm-admin/admins`, owner-only changes): a Telegram username gets /admin links, the first /admin binds its user id, sessions carry that id and stop working when the person is removed; they have the owner's rights except anything that grants access or removes the spend cap (the list, `dailyQuestionLimit`, `unlimitedUsernames` / `dmUsernames` / `actionUserIds` / `alertChatIds` / `pmInOwnerGroups`, PM mode and alerts per chat, "Выйти везде"); list changes are atomic (`addAdmin` / `removeAdmin` / `bindAdmin`) and the owner is told in Telegram when someone binds. "Выйти везде" (`POST /pm-admin/logout-all`) raises a session epoch and ends every session. The page changes the daily limit, unlimited people, DM access, who may confirm, alert recipients and chat effort. Overrides live in `pmsettings` and win over env (`PmRuntimeConfig`, 30 s cache); an empty field resets to env. A "Сотрудники" page shows each Jira assignee's work from the latest snapshot (per-person data kept in the Jira/GitHub sections' `details` at refresh: in progress with days in status and release scope, queue, done in 14 days, open PRs and merged work via a Jira-name → GitHub-login mapping set on the page) with computed direction signals (too much WIP, stale, off-release work while release work waits, higher priority waiting, overdue, blocked, nothing closed, PRs waiting), and "Анализ для митинга" (buttons marked ⚡ open an in-page confirmation; the server caps admin model reviews at 20 per UTC day, `DAILY_REVIEW_LIMIT`): one model call (`TeamReviewUseCase`, digest effort, no tools) writing per-person notes and recommendations, cached for the day in `pmteamreviews`. Each signal carries a rule, the value against its threshold, the ticket/PR keys (linked to Jira and GitHub) and a suggested sentence; thresholds (WIP limit, stale days, review wait) and switched-off rules live in `pmsettings.teamThresholds`, and absences (`teamAway`, set per person) silence a person's signals except release work to hand over. Load: the Jira reader also runs two light 12-week queries (issue type, assignee, dates only; never in the snapshot text) into `details.flow` (`load.ts`: closed per person/week, created per week); each card shows open work vs the team median (overloaded ×1.5, underloaded ×0.5, teams of 3+), pace over the last four full weeks and work left in working days (`runway` below `teamThresholds.runwayDays`, default 2), with unassigned work (release first) offered; the page shows team closed vs arrived per week and warns when more arrives than closes two weeks running. Sprints (`sprints.ts`, with `PM_JIRA_BOARD_ID`): the reader reads the board's active and last 5 closed sprints (agile API) and when each ticket entered each sprint (Sprint-field changelog matched by sprint id; a ticket created during the sprint counts as added); Релиз shows per sprint what was committed at the start (1 h grace), done of that by the end, added later and carried over; cards show done of committed over the last 3 closed sprints. Honest load: tickets whose stage is review or QA (from the status mapping) are "ждёт проверки" (`PersonView.waiting`), not in progress — they do not count toward WIP, stale, load or runway; team signals `qa-queue` (Сегодня, weight 75; watch alert `wait-queue`) list work waiting for QA longer than `teamThresholds.qaWaitDays` (default 5) or for review longer than `reviewWaitDays`, counted only from a real status date (changelog); blocked, overdue and handover still see work in review or QA, and "nothing to do" stays quiet while someone has work in review or QA (it may be their own testing). Contract tests (`__tests__/contract.*.spec.ts` with `fixtures/`) run the whole Jira and GitHub reads on payloads shaped like the real APIs (epoch-ms changelog times, offset dates, comma sprint names, capped agile pages, bots, team requests, promotion PRs) and fail on any unparseable date or NaN. Hanging ("Зависшие", `GET /pm-admin/hanging`, `hanging.ts`): a separate light query of every open ticket ordered by oldest change (≤1000, so a cap drops the freshest), stored with created / updated / status dates; ages are counted when the page opens; the page filters "давно в работе", "никто не трогал", "старый бэклог", "без исполнителя" with a day threshold, person and release-only, and says when the list is stale or capped. Load history: every refresh saves one row per UTC day with each person's in progress / queue / closed in 14 days (`pmteamdays`, 200 days, `team-history.ts`); `GET /pm-admin/team/history` returns 4 weeks, filling missing days once from the stored snapshots (21 days); the Сотрудники page shows it as a people × days heatmap. Quality ("Качество", `GET /pm-admin/areas`, `areas.ts`): by Jira component — bugs created in 14 days vs the 14 before, open bugs, open work, closed in 12 weeks and who closed most of it; an area is a single-owner risk when one person closed over 80% of 5+ tickets and work is open; a warning when most open work has no component. Cards show the bug share of the last 4 weeks, with signals `switching` (open work in 3+ components) and `unplanned` (over 40% bugs of 5+ closed). Areas and team only — no per-person table. Reviews (`reviews.ts`): the GitHub reader also asks GraphQL per repo for open and recently merged PRs with reviews (author, state, time), review requests and size; Поток shows time to the first human review (p50/p85), reviews per reviewer with share and requests waiting on them (a warning when one person does over half), PR size (share over 400 lines), PRs merged without review, 2+ rounds of changes, and open PRs waiting for a first review; cards show reviews given and waiting per linked GitHub login. Actions: "Подготовка к встрече" has tabs Митинг / Стендап / Ретро (retro adds the Поток numbers) and each card a 1:1 agenda (`TeamReviewUseCase.review(force, now, kind)`, kinds cached per day in `pmteamreviews`); a suggested sentence can go to a PM group through the bot ("Написать в чат", `POST /pm-admin/team/nudge`, @-mention from `pmsettings.telegramUsernames`, only groups in PM mode); the watch adds person-overload / person-stuck / person-handover / person-idle (private chats only, never groups) and release-forecast (late or at risk, once per forecast date). Release ("Релиз", `GET /pm-admin/release`, `release.ts`): with `PM_RELEASE_VERSION` the reader keeps every ticket of that fixVersion (any status, ≤500) with when the version was put on it (changelog `fixVersions`); the page shows the verdict and ETA from release pace over 10 working days (range from the best/worst week), a 30-day burn-up, a front-end what-if (drop low priority, team pace %, target date), scope added since a baseline (`pmsettings.releaseBaseline`, `PUT /pm-admin/release/baseline`), what the rest is blocked by, who holds the remaining work (share > 40% or not finishing at their pace), and Jira vs code mismatches by ticket keys in PR titles. Flow ("Поток", `GET /pm-admin/flow`, `stages.ts`): the reader bulk-fetches the status/assignee changelog (`/rest/api/3/changelog/bulkfetch`) of open work and work closed in 30 days; statuses map to stages by `PM_STATUS_MAP`, then name, then Jira category; the page shows median working days per stage, cycle time p50/p85, aging work over p85, backward moves and reopens, handoffs between people with the wait after each, blocked time, and the status → stage table. The changelog also gives the real last status change, so "days in status" and the stale signal count from it. "Сегодня" (the default page, `GET /pm-admin/today`) ranks the top 5 signals across the team (`todayItems` in `team.ts`); "Готово" hides an item for 7 days and "Отложить" for 24 hours (`todayHidden`, written atomically per item), after which it returns if still in the data. It also shows today's questions per person, 👍/👎 stats, and the groups the bot has seen with a PM-mode switch (same as `/pm_on` / `/pm_off`). When Telegram turns a PM group into a supergroup (new chat id), PM mode moves to the new id automatically.
- "Спросить бота" (`AdminTopicsUseCase`, Mongo `pmadmintopics`, `GET/POST /pm-admin/topics`, `GET /pm-admin/topics/:id`, `POST /pm-admin/topics/:id/ask` and `/remove`): each admin's own conversations with the bot by topic, kept 90 days after the last message. A topic opens blank, from a signal ("спросить бота, почему так" on Сегодня / Сотрудники, with its rule, data, keys and tip) or from a page header ("Спросить бота об этом", the page's visible text); that context goes with every question as `<page_context>`, plus the last 10 turns of the topic. Answers use `AnswerProjectQuestionUseCase` with `noActions` (propose_* refuse; the tool specs stay identical so the prompt cache is shared), code deep-dives owner-only, one answer at a time per topic (claim, 305 s), 60 questions per UTC day across admins (`ADMIN_CHAT_DAILY_LIMIT`, reserved atomically in `pmadmintopicdays` before the model call and never given back, so deleting topics or parallel sends cannot lift it); the send button is marked ⚡ and the first question of each topic asks for confirmation. The chat also lives in a window over every page (`admin/src/dock.tsx`): folded to a button, a normal window or half the screen, remembered in localStorage and kept mounted across pages; "Спросить бота об этом" and "спросить бота" on signals open it there instead of leaving the page (the Спросить бота page stays for all topics).
- Consistency audit (`RunConsistencyAuditUseCase`, Mongo `pmaudits`, 120 days): every ~3 days (cadence from the last posted run; a failed run is retried after 20 h) the daily crons `/cron/pm/audit?slot=1..6` (06–11 UTC) each run one phase of the running audit: four comparisons through `AnswerProjectQuestionUseCase` with tools and `noActions` (design↔web, design↔mobile, web↔mobile, clients↔backend; design ones skipped without Figma, repo roles from `PM_AUDIT_REPOS`), then one `digest` call composing ≤20 tech and ≤10 design items (previous items marked as repeats), then posting to `PM_AUDIT_CHAT_IDS`: one message per list with one inline button per item (`ck:<runId>:<t|d><n>`, `sendWithButtons`). A tap in a chat that got the list toggles ⬜/✅ with the tapper's name (atomic in Mongo; handled before the PM-chat gate, checked against the run's posts) and re-renders the buttons in every chat (`setButtons`); ✅ means "seen", not fixed. Nobody is ever @-mentioned (`stripMentions` on everything sent). One run at a time (unique partial index), one step at a time (`claimStep`). Admin "Аудит" page (`GET /pm-admin/audit`; owner-only `POST /pm-admin/audit/start` and `/step`, ⚡) shows the latest run, both lists with who ticked what, and the raw findings.
- Local project copy (`BuildIndexUseCase`, Mongo `pmindex` with a text index): every Jira ticket (any status, description, reporter, assignee, last comments), every page of `PM_CONFLUENCE_SPACES` (access pages and their subtrees skipped), Figma frames and comments, and the newest 300 PRs per repo. Collected by source APIs only — no model tokens — in resumable steps (`pmindexjob`): nightly by Vercel Cron (`/cron/pm/index`, 01:00 and 03:00 UTC) or from the admin page "Данные → Собрать всё". The bot reads it with `search_project` / `read_indexed`; items not seen by a finished run are pruned. Snapshot Jira lines also carry the reporter.
- Plain answers carry 👍/👎 buttons; the vote and the answer's tokens, time and tools are stored on the message log (`GET /cron/pm/feedback`).

---

## Authentication Flow

- `POST /auth/login` → `LoginUseCase` checks the password through `IPasswordHasher` (bcrypt) and returns `{ user, accessToken, refreshToken }`. `user` is always `toPublicProfile()`, never the password. Accounts still holding a plain-text password are rehashed on their first successful login.
- Tokens come from `ITokenService` (`JwtTokenService`): payload `{ sub, email, typ }`, where `sub` is the user id and `typ` is `access` (24h) or `refresh` (100h). A token is honoured only while that user id still owns the email, so deleting an account or changing its email invalidates its tokens. `JWT_SECRET` is required; the app refuses to start without it.
- `JwtAuthGuard` (`JwtStrategy`) accepts only `typ: 'access'` tokens and sets `req.user = { email }`. Read it in controllers with the `@CurrentUserEmail()` decorator.
- `POST /auth/refresh-token` takes the refresh token as `Authorization: Bearer <refreshToken>`, verifies it and returns a new pair.
- A user may `PATCH` / `DELETE` only their own `/user/:id` (403 otherwise). The global `ValidationPipe` rejects body fields the DTO doesn't declare.

---

## API Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/auth/login` | — | Login, returns accessToken + refreshToken |
| POST | `/auth/registration` | — | Register new user |
| GET | `/auth/profile` | JWT | Get current user profile |
| POST | `/auth/refresh-token` | Bearer refresh token | New access + refresh token pair |
| GET | `/user` | JWT | List all users |
| POST | `/user` | — | Create user |
| GET | `/user/:id` | JWT | Get user by ID |
| PATCH | `/user/:id` | JWT, own account | Update user (partial) |
| DELETE | `/user/:id` | JWT, own account | Delete user |
| GET | `/product?page=1&limit=10` | — | Paginated products |
| POST | `/product` | JWT | Add product (`discount` is an amount, ≤ `price`) |
| GET | `/product/:id` | — | Get product by ID (the Mongo `_id`, also used as `itemID` in the cart) |
| POST | `/shoppingCart/createShoppingCart` | JWT | Create cart for user, or return the existing one |
| POST | `/shoppingCart/addItem` | JWT | Add item `{ itemID, count }` (count 1–1000) |
| GET | `/shoppingCart` | JWT | Get user's cart |
| POST | `/shoppingCart/completeOrder` | JWT | Complete order, delete the cart |
| POST | `/email/send`, `/email/sendEmailTemple` | JWT | Email the caller's own address only |
| POST | `/email/convert` | JWT | OCR an uploaded image (`file`, ≤ 5 MB) |
| POST | `/mcp` | Bearer `MCP_TOKEN` | MCP Streamable HTTP endpoint (React Native only): `start_task { goal, context? }`, `ask_advice { task_id?, prompt, context?, model? }`, `report_outcome { task_id, status, details }`, `list_open_tasks` |
| GET | `/mcp/stats?days=7` | Bearer `MCP_STATS_TOKEN` | MCP usage: tasks by status and client, solved share, how often IDEs report back, rounds and NEED_INFO share, today's budget, longest-idle open tasks (days 1–30) |
| GET | `/cron/pm/actions`, `/cron/pm/ask?q=`, `/cron/pm/targets`, `/cron/pm/feedback` | Bearer `CRON_SECRET` | Diagnostics: recent actions with outcome, one question through the PM pipeline, dev/staging sign-in check, 👍/👎 and time/tokens of recent answers |
| GET | `/cron/pm/watch?dry=1`, `/cron/pm/eval`, `/cron/pm/memory`, `/cron/pm/golden` · PUT `/cron/pm/golden` | Bearer `CRON_SECRET` | Alerts (Vercel Cron 08/11/14 UTC weekdays; `dry=1` lists without sending), weekly golden eval (Mon 02:00, 03:00, 04:00 UTC), memory records, golden questions |
| GET | `/cron/pm/refresh`, `/cron/pm/daily` | Bearer `CRON_SECRET` | Rebuild the project snapshot; daily also posts the digest (Vercel Cron, weekdays 05:00 UTC) |
| GET | `/cron/jobs/watch?dry=1` | Bearer `CRON_SECRET` | Job watch (Vercel Cron daily 07:00 UTC): reads the Ashby boards in `JOB_WATCH_BOARDS`, sends each posting whose place and title/team match to Telegram once (Mongo `jobwatchseen`, 365 days), says so when a board cannot be read; no model call. `dry=1` lists matches without sending |
| GET | `/cron/pm/feed?dry=1` | Bearer `CRON_SECRET` | Personal feed (Vercel Cron hourly on weekdays, 06:30–18:30 UTC; personal mode + Plane): one Telegram message when someone wrote on the person's tickets, mentioned them or QA returned a ticket; keeps the QA verdict log; no model call. `dry=1` lists without sending or recording |
| GET | `/cron/tips/post?dry=1` | Bearer `CRON_SECRET` | Tech tip (Vercel Cron Mon and Fri 10:00 UTC): reads the official Expo / React Native / React / Claude feeds, one model call (web search, at most 3 uses) writes one advice in Russian, sent to `TECH_WATCH_CHAT_ID` once. `dry=1` returns the message without sending (it does call the model) |
| POST | `/learn-path/auth/register` | — (invite if `LEARN_PATH_INVITE`) | `{ name, password, invite? }` → `{ token, user: { id, name } }`. 409 name taken (case-insensitive), 403 invite / user cap |
| POST | `/learn-path/auth/login` | — | `{ name, password }` → same; 401 generic, 429 for 15 min after 5 failures in a row |
| GET | `/learn-path/board` | Bearer learn-path token | `{ users: {id,name}[], progress: {key,userId,at}[] }` — everyone's checked entries |
| PUT | `/learn-path/progress` | Bearer learn-path token | `{ key, done }` → `{ ok: true }`; idempotent, first `at` kept, 5000 entries per user |
| GET | `/api/docs` | — | Swagger UI |
| GET | `/ccdvf/questions?domains=agents,security&limit=20` | — | Random published English CCDV-F practice questions |
| POST | `/ccdvf/grade` | — | Exact-match grading for 1–2 selected option ids |
| GET | `/cron/ccdvf/generate` | — (public; capped by the daily slot) | Generate and publish 70 original questions, split by the CCDV-F v1.1 domain weights, in 12 parallel calls (structured outputs; a failed call only loses its own questions). only on demand — the trainer's "Generate 70 questions" button, no Vercel Cron, so no tokens are spent while nobody uses it; at most once per 24 hours (atomic slot in Mongo `ccdvfgenstate`, kept on failure), else 429 with `nextAllowedAt` |

### MCP endpoint (`/mcp`)

Lets an IDE agent (Kiro, Claude Code, Cursor) call Claude through this API instead of a local install. It exists for React Native work only (Expo with CNG, Expo with committed native folders, or bare; iOS and Android). The texts live in `infrastructure/anthropic/code-assistant.prompts.ts`, the shared RN lists (versions, project kinds, logs, native config) in `application/mcp/react-native.ts`: the answer prompt covers CNG vs committed folders (never `prebuild --clean` on committed ones), Expo Go vs development builds, the New Architecture (the only one from RN 0.82), env (EXPO_PUBLIC_* vs react-native-config vs EAS), release-only failures and release runs, OTA vs native fixes, `expo-doctor` and toolchain versions, cache resets, iOS signing and monorepos; NEED_INFO asks for at most 3 items (one matching log); "How to verify" appears only when there is a change and names the one step it takes (cache resets and OTA are general rules, not verify steps); HYPOTHESIS is the very last line of an answer (the parser finds it among the last 6 non-blank lines); both markers stay English whatever the reply language. Context is never kept between rounds, so every footer tells the caller to resend the code with the new items. A planning result under 3 items falls back to the fixed RN list. Stateless Streamable HTTP: one `McpServer` + transport per request, JSON responses, no sessions (Vercel is serverless). GET/DELETE answer 405.

The caller is often a weak model that gets lost in a lot of code, so the bridge runs a task protocol (sent as server `instructions` and repeated as a NEXT STEP line at the end of every reply):
- `start_task { goal, context? }` opens a task (`t-` + 10 hex) and returns a React Native checklist of what to collect (versions, project kind and runtime — Expo Go or a development build, the code involved, for a bug the failing platform and the right log, native config when relevant, how to verify), planned by sonnet at low effort (a fixed RN list if that fails), plus the caller's tasks from the last day still waiting for a report.
- `ask_advice { task_id?, prompt, context?, model? }` is one round. Without a task: a question with under 200 characters of material (context, or code in the prompt after its first line) gets the start_task checklist instead of an answer; with code it opens a task (goal = first line of the prompt) and answers. The model sees `<task>` (goal, checklist, earlier rounds and reports, "last round: no NEED_INFO", "previous answer unverified") and either starts with `NEED_INFO` and a list of what to send, or answers with a "How to verify" section and a `HYPOTHESIS:` line; both are parsed tolerantly (markdown around them, a wrapping fence), stripped and kept on the task as one line. 5 rounds per task (`MAX_TASK_ROUNDS`), claimed atomically with an in-flight mark (`inFlightSince`): a parallel call or a report is told to wait, a round whose function died is taken over after 5 min without counting another, and the reply is recorded only against its own claim. A used-up Anthropic spend limit gives the round back without counting an attempt and says until when, with "do not retry". A failed call, a refusal or an empty budget gives the round back as a failed attempt (3 per task, `MAX_FAILED_ATTEMPTS`). A reply is limited by the 250 s window first and by `MAX_TOKENS` (24576, the cost ceiling of one call) second, and thinking shares both with the answer. A reply cut by either keeps the text that was streamed, with a note; one cut with no text yet (all of it went to thinking) is an empty budget, also counted as an overrun on the task (`overruns`). The effort of a round is the configured one, held under the model's ceiling (`EFFORT_CEILING`: fable at medium, because at high it spent 16k tokens thinking and the window cannot grow past Vercel's 300 s), minus one level per overrun of the task, down to low. The caller does not know about the window, so the replies say how to get under it: after a first overrun the footer says to repeat the same call (it now thinks less), after a second to split the question into smaller ones (one file or one problem each) and ask them one at a time with the same task_id; a second failed call says the same; an answer that was cut off (`cut`) says to apply what is complete and ask for the missing part as a smaller question. The server `instructions` carry the same rule up front; the error names the task_id (`McpToolError`), and bookkeeping write failures never lose a paid answer. Out of rounds or attempts, the task is `escalated` once no round runs and the last answer is reported on; a late `solved` still closes it.
- `report_outcome { task_id, status: solved|not_solved|partial|abandoned, details }` closes a solved or abandoned task (refused while a round runs) or points at the next round; no model call. `list_open_tasks` flags tasks waiting for a report and ones idle over a day; `start_task` reminds of up to 3 unreported tasks, however old.
- Tasks live in Mongo `mcptasks` (30 days after the last call), belong to the `X-MCP-Client` header (name each IDE in its mcp.json; default `default`): every lookup is by id and owner, so a client sees and acts only on its own tasks — grouping between trusted holders of one token, not a security boundary. They keep only the goal, checklist and one-line notes and reports — never the prompt, context or answer — with credentials masked (key=value / =>, quoted values, connection-string passwords, Bearer/Basic/Token, long random runs without slashes — best effort) and `<`/`>` neutralised, since the notes go back into prompts. The daily limit is a budget in cost units so it bounds spend, not just calls: every paid call in a JSON-RPC batch weighs its model (`start_task` 1, `ask_advice` sonnet 1 / opus 2 / fable 4, an unknown tool or model 4; a retried model call can bill twice); `report_outcome` / `list_open_tasks` have their own cap of 10× the budget. A call without `model` is priced at `MCP_AI_MODEL` (a raw id as 4). The weights assume `MCP_AI_EFFORT=high`; a higher effort needs a lower budget. A spend limit on the Anthropic key is the real backstop. Reminders of open tasks without a report (an answer waiting, or anything idle over a day) come with `start_task` and under an answer to a task `ask_advice` opened itself.
- `GET /mcp/stats` (`McpStatsController`, owner-only `MCP_STATS_TOKEN` of 32+ chars — never an IDE's `MCP_TOKEN`; no model call, not counted by the budget): for tasks started in the last `days` (1–30, default 7) — by status, `skippedStartShare` (tasks opened by a bare `ask_advice` instead of `start_task`, stored as `startedVia`), `reportedShare`, outcomes with tasks idle over a day counted as silently dropped against `solvedShare`, rounds and NEED_INFO share, failed attempts and how many of them were overruns (`rounds.overruns`), and the same discipline per client (by the self-declared `X-MCP-Client`, so advisory); for every open task of any age — waiting for a report, idle over a day, the 10 longest idle among those untouched over a day (goal cut to 120 chars); and today's budget split into spent, refused and left (none when the budget is off, since nothing is counted then). `reportedShare` leaves out answers under a day old. Reads skip notes and checklists. `mcp-budget.ts` owns the budget rules and counter keys; the budget is read once into `MCP_DAILY_BUDGET`; the guard and the stats both go through `IMcpUsageRepository`. A refused call gives back what it counted (free calls of a refused batch too); refused paid units and refused free calls each go to their own counter. The MCP is its own project: none of this is shared with the PM bot or its admin.
- A 429/5xx/overload within 30 s is retried once with only the time left; an abort signal holds the whole stream to 250 s. `model` picks the answering model per call: `opus` (default), `sonnet`, `fable`; the short name → model id map lives in `AnthropicCodeAssistantService`. Heavy calls run 1–2 min, so the client timeout must be raised (Vercel allows 300s). Client config:

```json
{ "mcpServers": { "nest-claude": {
  "url": "https://<host>/mcp",
  "headers": { "Authorization": "Bearer <MCP_TOKEN>", "X-MCP-Client": "kiro" }
}}}
```

### Learn path (`/learn-path`)

A tiny shared progress board for a few friends, isolated from the e-commerce users: own collections `lpusers` (name, lowercased `nameKey` unique, bcrypt hash, `failedLogins`, `lockedUntil`) and `lpprogress` (unique `userId + key`). Names: trimmed, 2–32 Unicode letters/digits/space/`_-.`; passwords 6–64 chars, no rules. Tokens: JWT with `JWT_SECRET`, `{ sub, name, typ: 'learn-path' }`, 90 days; `LearnPathGuard` accepts only that typ and only while the user exists, and `JwtStrategy` (`access`) and `PmAdminGuard` (`pm-admin`) refuse it. Keys: ≤120 chars of `A-Za-z0-9:#._-`. Anti-abuse: `LEARN_PATH_INVITE`, `LEARN_PATH_MAX_USERS`, per-account lockout (5 failures → 15 min), 5000 progress entries per user.

### Tech tips (`/cron/tips/post`)

Its own small module (`application/tech-watch`, `infrastructure/tech-watch`, `infrastructure/http/tech-watch`), built like the job watch and shared with nothing else. `PostTechTipUseCase` reads the feeds (`HttpTechFeedReader` + a hand-written RSS/Atom parser, 1.5 MB cap per feed; a failed feed is skipped and named in the result), keeps items from the last 14 days not shown before (at most 4 per feed, 30 in total, summaries cut to 400 chars), and makes one call (`AnthropicTechAdvisor`: `TECH_WATCH_MODEL`, effort high, the server-side `web_search_20260209` tool with `max_uses: 3`, `pause_turn` resumed up to twice; feed text is wrapped as data with angle brackets neutralised) with the reader's `TECH_WATCH_PROFILE` and the last 10 tip titles. The answer is one plain-text message in Russian of at most 1500 chars — one advice with a 15–30 minute step, optionally two "Ещё на радаре" lines — or the marker `NOTHING`, and then nothing is sent. After a successful send the shown items are marked seen (`techwatchseen`, 180 days; also holds a 10-minute run lock) and the tip is stored (`techwatchtips`, 180 days); a failed send, a refusal or `NOTHING` records nothing. A used-up Anthropic spend limit ends the run with `outcome: "limit"`, not a 500. Default feeds live in `tech-watch.config.interface.ts` (`DEFAULT_TECH_FEEDS`).

---

## Testing

Specs live in `__tests__/` folders next to the code they cover. Run with `npm test`; the pre-push hook runs `npm run test:cov`.

Use cases in `src/application/` can be unit-tested without any NestJS or MongoDB setup — just mock the repository interface.

```typescript
// Example: unit test for CreateUserUseCase
const mockRepo: IUserRepository = { create: jest.fn().mockResolvedValue(user), ... };
const useCase = new CreateUserUseCase(mockRepo);
```

---

## AI tooling

Skills, agents and hooks for Claude Code are in `.claude/`; the catalog is `.claude/README.md`. Use `new-feature` to add an endpoint, `quality-gates` before a PR, `commit` / `pr` / `deploy` to ship.

---

## Legacy Code

The old `src/route/` modules have been removed; only `src/route/app/` (the root module) remains. Email now lives in `src/application/email/` and `src/infrastructure/http/email/`.
