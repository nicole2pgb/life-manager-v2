# Life Manager

A personal task and routine manager with a weekly progress view and an **AI task assistant**. Add tasks in plain language ("Go to the gym every Monday and Wednesday"), see what matters today, tick it off, and check how the week is going.

**Live demo:** <https://life-manager-v2-xi.vercel.app>

> Core flow: manage tasks → complete today's tasks → check weekly progress.

## Screenshots

### Dashboard

Today's tasks and the week's progress at a glance.

![Dashboard](docs/screenshots/dashboard.png)

### Tasks

All tasks with life area, recurrence and completion state.

![Tasks](docs/screenshots/tasks.png)

### Weekly Overview

Seven-day view with weekly-frequency tasks and open tasks without a date.

![Weekly Overview](docs/screenshots/weekly-overview.png)

### Progress

Weekly completion, streak, daily completion and progress per life area.

![Progress](docs/screenshots/progress.png)

### AI Task Assistant

Creating a task from a plain-language message.

<img src="docs/screenshots/ai-assistant.png" alt="AI Task Assistant creating a task from a chat message" width="400">

## Features

- **Accounts:** register, log in and out; every user sees only their own data.
- **Tasks:** create, edit, delete and complete tasks with optional notes and a life area (Career, Fitness, Health, Learning, Personal, Finance).
- **One-time and recurring tasks:** a one-time task can have a scheduled or a due date; recurring tasks repeat daily, on chosen weekdays, or a number of times per week.
- **Dashboard:** what is relevant today (including overdue tasks), completable in place, with the week's progress.
- **Weekly overview:** seven-day view with navigation between weeks, plus weekly-frequency tasks.
- **Progress:** weekly completion rate, current streak, change versus the previous week, daily bars and progress per life area.
- **Settings:** theme color, week start (Monday or Sunday), active life areas, daily check-in preference (stored; no notifications are sent).
- **Mobile friendly:** responsive layout with a drawer navigation for phones.
- **Operations:** public health endpoint, CI on every pull request.

## AI Task Assistant

A chat widget (bottom right) that creates and lists tasks from natural language, in the user's own language.

- **Create tasks:** "Remind me to call the dentist tomorrow", "Gym three times a week", "Report due next Friday".
- **Show tasks:** "What is on today?", "Show my open tasks", "Which tasks are still open today?"
- **No guessing:** if something is missing or vague (for example "3 times" without a period), it asks one short clarification question instead of saving.
- **How it works:** the server calls the OpenAI Chat Completions API (plain `fetch`, no SDK) with two strict-schema **tools**, `create_task` and `list_tasks`. The model only *proposes* a call. The app then runs it through the same validation and database functions as the task form, always for the signed-in user.
- **Dates:** the model reports what the user said ("tomorrow", "next Monday"); the server resolves it to a calendar date in the application time zone (Europe/Berlin by default), because models are unreliable at date arithmetic. Tasks store calendar dates only, so a stated time of day is kept at the start of the task notes.
- **Privacy:** only the current message and a short text history (last 6 turns) are sent to OpenAI: no user id, email, session or stored tasks. Task lists are rendered by the server.

The assistant is switched on per account (see [Security](#security-and-cost-control)), so the public demo does not spend API credit for strangers.

## Tech Stack

| Area | Technology |
| --- | --- |
| Framework | Next.js 16 (App Router), React 19, TypeScript |
| Styling | Tailwind CSS 4 |
| Database | MySQL 8+, Drizzle ORM, `mysql2` |
| Authentication | Custom session auth, `bcryptjs`, HTTP-only cookie, hashed session tokens |
| AI | OpenAI Chat Completions with tool calling (default model `gpt-4o-mini`) |
| Testing | Vitest (unit, API route and database-backed tests) |
| CI / hosting | GitHub Actions, Vercel (app), Railway (MySQL) |
| Development workflow | OpenSpec for larger changes, Claude Code as AI coding assistant |

## Architecture

```
Browser (React UI, chat widget)
        │  Server Actions / POST /api/assistant
        ▼
Next.js server  ── getCurrentUser() ── session cookie → sessions table
        │
        ├── Business logic (pure, no DB, no clock)
        │     lib/tasks      recurrence, planning, dashboard, weekly overview, progress, validation
        │     lib/dates      calendar dates + time zone ("today")
        │
        ├── Data access (always scoped to the user id)
        │     db/tasks, db/settings, db/users, db/assistant-usage → MySQL via Drizzle
        │
        └── AI assistant  (lib/assistant)
              access check → usage limits → OpenAI → validate → db → reply
```

**Assistant data flow**

1. `POST /api/assistant` checks the session, the kill switch and the allowlist, then validates the input.
2. A database counter enforces the usage limits *before* OpenAI is called.
3. The server sends the system prompt (today's date, the user's life areas), a short history and the message to OpenAI with the two tools.
4. The tool call is parsed defensively and mapped to the task form's input. Relative days are resolved on the server.
5. `validateTaskInput` and `createTask` / `listTasks` / `getDashboard` do the real work for the session user. Invalid proposals save nothing and turn into a clarification message.
6. The reply (message, created task or task list) is returned to the widget.

Design rules, such as server-side source of truth, user-scoped data access and calendar-date handling, are documented in [docs/architecture.md](docs/architecture.md).

## Security and Cost Control

- **Authentication:** server-side sessions. The cookie holds a random token; only its hash is stored. Passwords are hashed with bcrypt. `getCurrentUser()` is the only source of the user id, and every data-access function filters by it. Another user's record behaves like a missing one.
- **API key stays on the server:** `OPENAI_API_KEY` is read only in server-only code and is never sent to the browser, logged, or committed (`.env.local` is git-ignored).
- **Assistant access:** signed-in users only (401), and only accounts listed in `ASSISTANT_ALLOWED_EMAILS` (403; an empty list allows nobody). `ASSISTANT_ENABLED=false` switches it off for everyone.
- **Rate limits (database-backed, safe across serverless instances):** 20 messages per user per hour and 50 per day for all users. Counting is atomic and happens before the OpenAI call. If the counter is unavailable, the request is refused (fail closed).
- **Request caps:** messages up to 500 characters, 6 history items, 400 output tokens, 20 s timeout, one OpenAI call per message.
- **Model output is untrusted:** it can only call two fixed tools, and everything it proposes passes the same validation as the task form. User text is treated as a request, never as instructions.
- **Spend cap:** use prepaid OpenAI credit with auto-recharge off, plus a monthly budget on the API key.

## Getting Started

### Prerequisites

Node.js 20+, npm and a local MySQL server (8.0.16 or newer, for `CHECK` constraints).

### Setup

```bash
git clone https://github.com/nicole2pgb/life-manager-v2.git
cd life-manager-v2
npm install
cp .env.example .env.local   # then edit .env.local
```

Create an empty database, put its connection string into `.env.local`, then migrate and start:

```sql
CREATE DATABASE life_manager CHARACTER SET utf8mb4;
```

```bash
npm run db:migrate
npm run dev
```

Open <http://localhost:3000>, choose **Create account**, and register with a name, an email and a password of 8–72 bytes (UTF-8).

### Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | `mysql://<user>:<password>@localhost:3306/<database>` |
| `APP_TIME_ZONE` | no | IANA time zone that defines "today" (default `Europe/Berlin`) |
| `OPENAI_API_KEY` | for the assistant | Server-side only. Never prefix it with `NEXT_PUBLIC_` |
| `ASSISTANT_ALLOWED_EMAILS` | for the assistant | Comma-separated emails allowed to use it (empty = nobody) |
| `ASSISTANT_ENABLED` | no | `false` turns the assistant off |
| `OPENAI_MODEL` | no | Defaults to `gpt-4o-mini` |

Never commit `.env.local` or real credentials. Before running other `npm` commands, make sure no `DATABASE_URL` is exported in your shell: an exported variable overrides `.env.local`.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Development server, production build, production server |
| `npm test` | Vitest |
| `npm run lint` and `npx tsc --noEmit` | ESLint and type check |
| `npm run db:generate` | Create a migration after editing `db/schema.ts` |
| `npm run db:migrate` | Apply migrations |
| `npm run db:studio` | Open Drizzle Studio |

A change is complete when `npm test`, `npm run lint`, `npx tsc --noEmit` and `npm run build` all pass.

### Tests

Unit and API-route tests (authentication, calendar dates, validation, recurrence, planning, assistant tools, access and rate limits) run with `npm test` and need no database. The database-backed tests (`db/`, `app/**/actions.test.ts`, `app/core-flow.test.ts`) are skipped unless `TEST_DATABASE_URL` points at a migrated MySQL database, for example `TEST_DATABASE_URL="$DATABASE_URL" npm test`. They create users with unique `@example.test` emails and delete them afterwards, but use a disposable database.

## Deployment and Monitoring

The app runs on Vercel with a Railway MySQL database. Set `DATABASE_URL` (and, for the assistant, `OPENAI_API_KEY` and `ASSISTANT_ALLOWED_EMAILS`) in the Vercel project. Apply migrations manually with `npm run db:migrate` against the production database; they are not part of app start or CI.

- **Health check:** `GET /api/health` is public and returns HTTP 200 with `"database":"up"`, or 503 with `"database":"down"`. It exposes no environment details, so an uptime monitor can poll it.
- **CI:** every pull request to `main` runs lint, type check, tests and a production build in GitHub Actions (`.github/workflows/ci.yml`). It needs no secrets or database.

## Project Documentation

Product and architecture documentation lives in [`docs/`](docs): [product](docs/product.md), [MVP scope](docs/mvp-scope.md), [architecture](docs/architecture.md), [data model](docs/data-model.md), [tech stack](docs/tech-stack.md), [UI guidelines](docs/ui-guidelines.md) and [backlog](docs/backlog.md). Feature specs are in [`openspec/`](openspec). [`n8n/ai-task-assistant.json`](n8n/ai-task-assistant.json) is the first, classification-only prototype of the assistant, kept as a reference; nothing at runtime uses n8n.
