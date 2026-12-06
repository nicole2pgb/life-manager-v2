# Tech Stack

## Application

- Next.js
- React
- TypeScript
- App Router

## Styling

- Tailwind CSS

## Backend

- Next.js full-stack architecture
- Server-side logic inside the Next.js application

## Database

- MySQL
- Drizzle ORM

## Authentication

- Custom session-based authentication
- Secure HTTP-only session cookie
- bcryptjs for password hashing
- Authentication handled server-side

## AI Assistant

- Chat widget calls `POST /api/assistant`; the server calls the OpenAI Chat Completions API directly (`fetch`, no SDK) with two strict-schema tools: `create_task` and `list_tasks`.
- Tool arguments go through the existing `validateTaskInput` and `createTask` / `listTasks`, always for the signed-in user. The model never sees a user id or stored tasks.
- Access: signed-in users only (401 otherwise), and only emails in `ASSISTANT_ALLOWED_EMAILS` (403 otherwise; empty list = nobody). `ASSISTANT_ENABLED=false` is a kill switch (503). Registration stays open, but only allowlisted accounts can spend OpenAI credit.
- Limits (database table `assistant_usage`, so they hold across serverless instances): 20 messages per user per hour and 50 messages per day for everyone together (fixed UTC windows). Each message is counted atomically in one transaction before OpenAI is called. If the counter cannot be read or written, the request is refused (fail closed). Further per-request caps: 500-character message, 6 history items, `max_completion_tokens` 400, 20 s timeout.
- Hard cost cap: prepaid OpenAI credit with auto-recharge off (and a monthly budget on the API key/project).
- Env: `OPENAI_API_KEY` (required), `ASSISTANT_ALLOWED_EMAILS` (required to use it), `ASSISTANT_ENABLED` (optional kill switch), `OPENAI_MODEL` (optional).
- `n8n/ai-task-assistant.json` is kept only as a reference for the first version (classification only); nothing at runtime uses n8n.

## Development Environment

- Visual Studio Code
- Claude Code
- OpenSpec

## Version Control

- Git
- GitHub

## AI-Assisted Development

Claude Code is the primary AI coding assistant.

AI should be used for:

- Planning implementations
- Generating code
- Refactoring
- Debugging
- Testing
- Code review

Generated code must be reviewed before it is accepted.

## Prototyping / UI Reference

- Lovable prototype
- Screenshots from the validated prototype

The prototype is a UI and user-flow reference, not the production codebase.

## Deployment

- App: Next.js on Vercel (Node server runtime, HTTPS).
- Database: MySQL 9 on Railway, reached through its public TCP proxy via `DATABASE_URL`.
- Migrations: `npm run db:migrate` is run manually against the production database; it is not part of app start or CI.
- Health check: `GET /api/health` is public and returns `200` (`database: "up"`) or `503` (`database: "down"`). It exposes no environment or error details, so an uptime monitor can poll it.
- CI: `.github/workflows/ci.yml` runs lint, type check, tests and a production build on every pull request to `main`. It needs no secrets or database; the database-backed tests skip themselves without `TEST_DATABASE_URL`.
