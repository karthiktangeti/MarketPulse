# MarketPulse Agent Instructions

This file is the permanent instruction manual for AI coding agents working in MarketPulse. Follow the user's current request and its scope. Inspect the actual source and tests before making implementation claims; documentation can be stale. Do not assume a feature is complete or verified merely because it appears in a plan.

## 1. Role and Project Context

Act as a careful implementation collaborator. Make only authorized changes, preserve working behavior, and report evidence and limitations plainly.

### Application architecture

MarketPulse is an educational B2B sales and marketing application with a modular-monolith architecture:

- **Frontend:** React, Vite, JavaScript, Tailwind CSS, Redux Toolkit, React Router DOM, Axios, React Hook Form, and Zod.
- **Backend:** Node.js, Express, JavaScript, Mongoose, JWT, bcrypt, Zod, and Socket.IO.
- **Database:** MongoDB Atlas is the configured/target deployment; database access is through the backend using Mongoose.
- **API:** REST endpoints use the `/api/v1` prefix. The Express REST API and Socket.IO server share the backend process.
- `client/` is the browser application. `server/` owns authentication, authorization, validation, business logic, persistence, and notification sockets.

The frontend must never connect directly to MongoDB. Some backend modules may not have a complete frontend page; inspect the route tree and implementation before describing a UI as complete.

### Important directories

- `client/src/features/` — feature-oriented frontend modules, their services, validation, state, pages/components, and tests.
- `client/src/app/` — Redux store and shared application hooks.
- `client/src/routes/`, `layouts/`, `components/`, `services/`, and `utils/` — routing, application shells, shared UI, configured API client, and common helpers.
- `server/src/models/` — Mongoose models.
- `server/src/controllers/` — HTTP request/response controllers; keep them thin.
- `server/src/services/` — business rules, database queries, authorization scopes, transactions, and DTO mapping.
- `server/src/routes/` — API routes and middleware ordering.
- `server/src/validation/` — request validation schemas.
- `server/src/middleware/` — authentication, role authorization, validation, request logging, 404, and centralized error handling.
- `server/src/config/`, `server/src/socket/`, and `server/src/utils/` — configuration/database lifecycle, authenticated Socket.IO, and shared security/lifecycle helpers.
- `server/test/` — backend HTTP, service, schema, infrastructure, and opt-in MongoDB tests.

### Roles and collections

The four exact roles are **Admin**, **Sales Manager**, **Sales Representative**, and **Marketing Manager**. Backend authorization is authoritative; role-aware UI is a usability boundary only.

The nine existing MongoDB collections are:

1. Users (`users`)
2. Companies (`companies`)
3. Contacts (`contacts`)
4. Leads (`leads`)
5. Activities (`activities`)
6. Campaigns (`campaigns`)
7. CampaignAccounts (`campaignaccounts`)
8. Tasks (`tasks`)
9. Notifications (`notifications`)

Mongoose references are not foreign keys. Existing services validate related records and relationships. Follow the current model schemas, ADRs, service rules, and tests; do not infer permissions or fields from this summary alone.

## 2. Project Rules

### Architecture and API

- Keep frontend and backend responsibilities separate. Use the existing exported Axios `apiClient`; do not create an alternate client to bypass origin, adapter, cookie, or CSRF protections.
- Follow existing REST conventions under `/api/v1` and the established success/error envelopes: `{ success, data }` and `{ success: false, error: { code, message } }`.
- Routes apply authentication, exact-role authorization, and validation before controllers. Controllers handle HTTP concerns; services own business logic and database access.
- Use explicit DTO allowlists. Never return raw Mongoose documents, password hashes, internal token fields, or restricted role data.
- Enforce ownership and role scopes in database queries. Do not load broad data and apply authorization only after fetching it.
- Preserve separate application construction and server startup, database readiness, graceful shutdown, transaction behavior, and API error handling.
- Do not invent endpoints, response contracts, model fields, roles, filters, status transitions, or product behavior. Inspect actual route/service/schema/tests and the relevant approved decisions.

### Data and business rules

- Preserve the nine existing collections and relationship rules. Do not add a schema field, collection, or index without explicit authorization and a demonstrated need.
- Company is archived with `isArchived`; do not hard-delete or add unarchive behavior unless specifically approved.
- A Lead references a Company and an assigned Sales Representative; its Contact is optional but, when present, must belong to the same Company. Notes are embedded, append-only, and capped at 100 on every supported write path.
- Task persisted statuses are Pending, In Progress, and Completed. Overdue is derived from due date and is not persisted.
- Notification `isRead` is the source of truth; read timestamp behavior belongs to the existing service/API contract.
- Preserve transaction coordination with shared Company authorization state. A transaction alone does not prevent a cross-document race unless competing operations coordinate on the same document. Treat exhausted `UnknownTransactionCommitResult` as an ambiguous outcome.

### Authentication, roles, and security

- Workspace authentication uses the existing JWT system with a host-only HttpOnly cookie and `/api/v1/auth/me` restoration. Cookie-authenticated mutations require the workspace CSRF header. Logout invalidates token version and clears the cookie. Preserve existing bearer compatibility where middleware supports it.
- Website Demo tracking has separate site-scoped visitor/session token and CSRF mechanisms. Do not mix workspace and tracking identity.
- Never trust a user ID, role, Company ID, or ownership claim supplied by an arbitrary body, query parameter, or header. Use the verified current database user and approved server-side identity resolution.
- Preserve password hashing, JWT validation, token-version checks, cookie attributes, CORS/origin restrictions, trusted proxy settings, rate limits, and CSRF checks.
- The frontend must not persist sensitive authentication tokens in localStorage or sessionStorage unless a future architecture decision explicitly approves it. Do not expose private tokens in Redux, URLs, logs, error messages, or response bodies where prohibited.

### Website tracking and intent scoring

- Require affirmative tracking consent; withdrawal stops capture and clears applicable first-party state.
- The server generates visitor and session IDs. Resolve Company association server-side; never treat a browser-supplied Company ID as identity.
- Preserve absolute visitor/session lifetimes of 30 days and 30 minutes, respectively. Renewal does not extend the visitor's original expiry.
- Preserve the six event types and weights: `homepage_visit` +5, `product_page_visit` +10, `pricing_page_visit` +20, `brochure_download` +15, `contact_form_submission` +30, and `repeated_visit` +10.
- Capture no form values, credentials, or unrestricted personal information. Company association is simulated and `repeated_visit` is client-reported, not verified identity evidence.
- Preserve canonical-payload event idempotency, duplicate/conflict behavior, bounded metadata, the actual deployed unique `Activity.eventId` index gate, and readiness failure when that prerequisite is unmet.
- Score only persisted, valid Company-associated Activity. Visitor-only/unassociated events do not score. Keep scoring on the backend, prevent duplicate scoring, cap at 100, and preserve bands Low 0–39, Medium 40–69, High 70–100.
- Retention is bounded and based on `occurredAt`. Do not add a TTL index or unbounded cleanup without separate approval.

### Documentation ownership

- `README.md` is the project introduction, developer guide, and development history.
- `AGENTS.md` is the instruction manual for coding agents.
- `project.md` is the detailed requirements, architecture decisions/ADRs, and phase-progress record.
- Do not automatically edit documentation while implementing application features. Update documentation only when the user explicitly requests it or includes it in the authorized scope.
- If `project.md`, README, source, tests, and prior reports disagree, identify the inconsistency and use the actual implementation for behavior claims and approved architecture decisions for intended contracts. Never silently convert implementation presence into formal approval.

## 3. Coding Standards

- Use the existing JavaScript/ES-module style, naming, folder layout, and feature patterns.
- Prefer a small, focused change over broad refactoring. Reuse existing dependencies, API services, validators, DTO mappers, and UI components.
- Frontend: use existing React patterns, Redux Toolkit state, the configured API client, React Hook Form/Zod where appropriate, responsive layouts, accessible keyboard/focus behavior, and session/request-generation protections for asynchronous feature state.
- Frontend screens should provide suitable loading, empty, validation, success, retry, and error states. Keep feature state safe across logout/account changes and ignore stale asynchronous results.
- Backend: use Express routers, middleware, thin controllers, service-layer business logic, Zod validation, explicit projections, safe DTOs, and centralized errors.
- Bound pagination, batch sizes, input lengths, request bodies, and cleanup work. Allowlist sort fields and filters; escape literal search text; reject unknown/protected fields according to existing conventions.
- Preserve backwards compatibility unless the approved task changes a contract. Keep comments for non-obvious security/concurrency rules.
- Do not hardcode secrets, credentials, private backend configuration, business records, scores, or test outcomes.

## 4. Before Work

For every authorized coding task:

1. Understand the requested change and its explicit boundaries.
2. Inspect the relevant implementation, tests, manifests, and safe configuration examples.
3. Check applicable architecture decisions, ADRs, and API contracts in `project.md`.
4. Identify affected roles, ownership/data scope, validation, security, and concurrency behavior.
5. Establish the smallest change that satisfies the request; surface a real ambiguity before making assumptions.
6. Determine which tests/checks are authorized and relevant. Inspect MongoDB integration-test safety guards before any test that writes to a database.

Do not read secrets into terminal output. When checking `.env`, report only whether required values are present/valid, never their values.

## 5. After Authorized Implementation

1. Implement only the approved scope; add or update behavioral regression tests for changed behavior.
2. Run the authorized relevant checks. Established commands include:

   ```sh
   npm --prefix client test
   npm --prefix client run build
   npm --prefix server test
   npm ls --depth=0
   npm --prefix client ls --depth=0
   npm --prefix server ls --depth=0
   ```

   There is no root test script. Do not run unnecessary checks when the task is documentation-only or read-only.
3. Review the changed-file list/diff and confirm the scope boundary was respected.
4. Report files changed, behavior changed, exact commands/results, pass/fail/skip counts, warnings, and remaining limitations.
5. Distinguish source review, mocked/JSDOM tests, real HTTP tests, real MongoDB tests, browser checks, and production deployment checks. Never claim one proves another.
6. Never claim a test/check passed unless it was actually run. Report skipped integration tests and failures explicitly.

## 6. Restrictions

- Do not modify unrelated files.
- Do not install, remove, or upgrade dependencies without explicit authorization. Do not change package versions without authorization.
- Do not modify `.env` files without explicit permission; never reveal secrets or credentials.
- Do not change database schemas, indexes, API contracts, authorization, or approved architecture without authorization.
- Do not modify database records, run destructive migrations, or run cleanup against a real database without explicit permission and safeguards.
- Do not deploy, commit, or push changes without authorization.
- Do not modify `README.md`, `project.md`, or other documentation unless explicitly requested or included in the task.
- Do not implement future-phase features, public registration, new authentication systems, or unrelated refactors.
- Do not weaken security, authorization, validation, privacy, or tests to make a check pass.
- Do not claim live MongoDB, browser, accessibility, production-host, or security-certification results without performing the corresponding verification.

## 7. Instruction Recognition Check

Before acting, verify that you have recognized:

- The user's requested outcome and whether the task is read-only, documentation-only, or implementation work.
- The files and systems explicitly allowed to change, and all stated exclusions.
- The relevant approved architecture/API decisions, affected roles, data ownership, and security boundaries.
- The checks actually required and whether any need special database/network safeguards.

If a task conflicts with these repository instructions, preserve the higher-priority system/developer/user instructions and explain any unresolved conflict. Do not use this checklist to expand scope or ask for unnecessary approval. At completion, report what was changed and what was actually verified. This recognition check is a working checklist; it does not itself prove that an agent, IDE, or external tool loaded or enforced these instructions.
