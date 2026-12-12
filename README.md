# MarketPulse

MarketPulse is an educational B2B sales and marketing intelligence application. It brings company accounts, contacts, sales leads, website activity, buying-intent scores, campaigns, analytics, tasks, and notifications into one role-aware workspace. The repository contains a React frontend and an Express/MongoDB backend organized as a modular monolith.

> **Implementation and phase-status note:** This README describes functionality present in the current source tree. The current `project.md` phase record is older than the source: it records Phase 8 as Planning / In Progress with Slice 1 in review, Phases 9–10 as Not Started, and does not record formal statuses for all later modules. Source inspection finds tracking, scoring, campaigns, analytics, tasks, notifications, and Socket.IO implementations. Their implementation presence must not be read as formal phase approval. Reconcile the project status record before relying on approval status for Phases 8–15.

## Contents

- [Project Development Journey](#project-development-journey)
- [Architecture](#architecture)
- [Screenshots](#screenshots)
- [Features](#features)
- [Roles and access](#roles-and-access)
- [Technology](#technology)
- [Project structure](#project-structure)
- [Data model](#data-model)
- [API overview](#api-overview)
- [Security](#security)
- [Run locally](#run-locally)
- [Environment configuration](#environment-configuration)
- [Tests and build](#tests-and-build)
- [Known limitations](#known-limitations)
- [Phase record](#phase-record)

## Project Development Journey

MarketPulse was built through a staged roadmap, from requirements and data modeling to CRM workflows, tracking, scoring, campaigns, analytics, tasks, notifications, and local-readiness work. This history distinguishes current source evidence from formal status in `project.md`. A feature being present in code does not establish that its phase passed architectural approval. Where there is no recorded result or approval, that is stated explicitly.

### Phase summary

| Phase | Topic | Verified outcome/status |
| --- | --- | --- |
| 0 | Requirements and Architecture Planning | Planning and modular architecture are documented; separate formal approval is not recorded. |
| 1 | Project Initialization and Development Environment | Complete; foundational setup is present. Separate approval date is not recorded. |
| 2 | Database Architecture and Mongoose Models | Complete / Approved. |
| 3 | Backend Foundation and API Infrastructure | Complete / Approved. |
| 4 | Authentication and Role-Based Authorization | Complete / Approved (2026-12-08); later security work added cookie-based session restoration. |
| 5 | Frontend Foundation and Application Layout | Complete / Approved (2026-12-08). |
| 6 | Company and Account Management | Complete / Approved (2026-12-09). |
| 7 | Contact and Lead Management | Complete / Approved (2026-12-09). |
| 8 | Website Activity Tracking | Implementation is present in current source; `project.md` still records Planning / In Progress and Slice 1 in review. Full phase approval is not recorded there. |
| 9 | Buying Intent Scoring Engine | Implementation is present; `project.md` lists Not Started. Formal phase approval is not recorded. |
| 10 | Marketing Campaign Management | Implementation is present; `project.md` lists Not Started. Formal phase approval is not recorded. |
| 11 | Analytics Dashboard | Backend/frontend implementation is present; formal phase status is not recorded in `project.md`. |
| 12 | Task Management and Notifications | Backend/frontend implementation is present; formal phase status is not recorded in `project.md`. |
| 13 | Socket.IO Integration | Authenticated notification delivery is implemented; formal phase status is not recorded in `project.md`. |
| 14 | Testing, Security Review, and Optimization | Regression and dependency checks were run; current frontend suite has one failure and opt-in MongoDB suites were skipped. Not production certification. |
| 15 | Deployment, Documentation, and Final Demo Readiness | Local setup and connectivity work was performed; no production deployment or complete browser-to-database demo verification is claimed. Formal status is not recorded. |

### Phase 0 — Requirements and Architecture Planning

**Objective**

Define the educational B2B sales and marketing product, its users, boundaries, and delivery sequence.

**Implemented work**
- Established goals for organizing Companies, Contacts, Leads, Activity, Campaigns, Tasks, and Notifications.
- Identified Admin, Sales Manager, Sales Representative, and Marketing Manager roles.
- Selected React, Express, MongoDB/Mongoose, and a modular-monolith structure.
- Planned nine data models and phased delivery, with security and cross-record integrity owned by backend services.

**Technical highlights**
- Browser code does not access MongoDB.
- Routes, controllers, services, and models have separate responsibilities.
- Mongoose references do not provide foreign-key enforcement; services validate relationships.

**Verification**

Planning only; no automated test result applies. The original `PROJECT DOCUMENTATION.docx` was not present in the inspected workspace, so project documentation, ADRs, and source were the available references.

**Outcome**

The planning decisions are reflected in `project.md` and the implementation. A separate formal Phase 0 approval entry was not found.

### Phase 1 — Project Initialization and Development Environment

**Objective**

Create a runnable repository foundation for the frontend and backend.

**Implemented work**
- Established root, `client/`, and `server/` manifests and lockfiles.
- Added Vite/React and Express entry points, development scripts, environment examples, and the initial health endpoint.
- Configured Vite's default local host binding and API/socket development proxies.

**Technical highlights**
- Dependencies use exact manifest/lockfile versions; Vite and its React plugin are development dependencies.
- Root scripts support combined development and separate client/server startup.

**Verification**

The latest root, client, and server dependency checks passed. Current build and suite results are reported below; these are later regression checks rather than a Phase 1-only run.

**Outcome**

The foundation is implemented and runnable. `project.md` records Phase 1 complete; a separate approval date was not found.

### Phase 2 — Database Architecture and Mongoose Models

**Objective**

Define and validate the persisted data model before adding business APIs.

**Implemented work**
- Added User, Company, Contact, Lead, Activity, Campaign, CampaignAccount, Task, and Notification models.
- Added field validation, defaults/enums, references, timestamps, serialization behavior, and declared indexes.
- Recorded decisions for collection names, Company archival, Lead ownership/optional Contact, the 100-note cap, intent bands, and index verification.

**Technical highlights**
- References do not enforce foreign keys; service logic checks cross-model relationships.
- A schema index declaration does not prove that MongoDB created or enforces the index.

**Verification**

Model tests validate schema behavior and index declarations without connecting to MongoDB. Database-level transaction and index behavior requires an opt-in integration suite and suitable topology.

**Outcome**

Complete / Approved per the project history. No claim is made that every index was verified against a live database.

### Phase 3 — Backend Foundation and API Infrastructure

**Objective**

Build shared server lifecycle and API infrastructure independently of business modules.

**Implemented work**
- Separated Express application construction (`app.js`) from listener startup (`server.js`).
- Added validated configuration, MongoDB connection lifecycle, health/liveness/readiness endpoints, centralized JSON errors and 404 handling, security middleware, request logging, and graceful shutdown.
- Made readiness depend on Mongoose connection state.

**Technical highlights**
- Development can start without MongoDB, but database readiness is HTTP 503 while disconnected.
- Production configuration requires database and strong JWT settings; production errors avoid stacks and sensitive configuration.

**Verification**

Infrastructure checks use local HTTP and injected connection states. Windows process-level SIGINT/SIGTERM verification had a documented limitation, so exhaustive OS-signal behavior is not claimed.

**Outcome**

Complete / Approved according to the project record. Current full-server regression results appear below.

### Phase 4 — Authentication and Role-Based Authorization

**Objective**

Add login and reusable identity/role enforcement without public account registration.

**Implemented work**
- Added asynchronous bcrypt password handling, JWT signing/verification, login/current-user/logout routes, active-user loading, exact-role authorization, and login rate limiting.
- Later authentication work added workspace session restoration using `/api/v1/auth/me`, an HttpOnly workspace cookie, CSRF protection on state-changing cookie-authenticated requests, and logout token-version invalidation.
- Kept workspace authentication and Website Demo tracking identity/CSRF separate.

**Technical highlights**
- The current active user and role are loaded from MongoDB; role claims supplied by a client are not authoritative.
- No public registration, refresh-token flow, or default account is provided.

**Verification**

Authentication and socket checks are included in backend tests; session restoration has frontend coverage. Fake persistence/local HTTP tests do not establish live MongoDB authentication behavior.

**Outcome**

Complete / Approved (2026-12-08). This is not a production security certification.

### Phase 5 — Frontend Foundation and Application Layout

**Objective**

Establish the single-page app shell, routing, state, forms, and API boundary.

**Implemented work**
- Added a responsive workspace shell, public login/demo routes, protected routes, not-found handling, feature-oriented folders, Redux Toolkit store, shared Axios client, and reusable UI primitives.
- Added React Hook Form/Zod conventions and lazy-loaded feature routes.

**Technical highlights**
- Workspace authentication restores from the HttpOnly cookie; credentials are not persisted in browser storage.
- The Axios client enforces a configured-origin boundary through a trusted adapter wrapper and restricts request-level adapter/transform overrides.

**Verification**

The latest frontend production build passed. The current full frontend test run has one failing Company lazy-route test; see exact result below. Browser visual, device, and assistive-technology verification has not been performed.

**Outcome**

Complete / Approved (2026-12-08), with the current regression limitation disclosed below.

### Phase 6 — Company and Account Management

**Objective**

Manage Companies and primary Sales Representative assignment using the approved role rules.

**Implemented work**
- Added Company list, create, detail, edit, assignment, and archive operations with server-side search, filters, sort, and pagination.
- Added an eligible active-representative selector and restricted Marketing Manager responses.
- Used archival rather than hard deletion; no unarchive endpoint exists.

**Technical highlights**
- Sales Representative ownership is scoped in database queries; inaccessible and missing records return the same 404 behavior.
- Company name/website substring search is escaped and literal, but unindexed.

**Verification**

Phase 6 reviews recorded server/client tests, production build, and dependency checks. Current frontend verification includes one failing test whose expected `Northstar` row did not appear. Fake persistence tests do not prove database index enforcement.

**Outcome**

Complete / Approved (2026-12-09). Approval does not imply production deployment or browser/device review.

### Phase 7 — Contact and Lead Management

**Objective**

Connect people and sales opportunities to Companies while enforcing ownership and relationship constraints.

**Implemented work**
- Added Contact list/create/detail/edit APIs and pages; Company association is immutable after creation.
- Added Lead list/create/detail/edit, reassignment, append-only notes, and role-aware UI.
- Enforced optional same-Company Contact relationships and the 100 embedded-note maximum.

**Technical highlights**
- Contact and Lead writes coordinate Company version guards and record writes in MongoDB transactions.
- Lead note append uses an atomic scoped update and array-length guard.
- Exhausted `UnknownTransactionCommitResult` remains an ambiguous outcome; an API error is not always proof that a transaction failed to commit.

**Verification**

Project history records 11 Contact and 16 Lead real MongoDB replica-set integration tests from isolated temporary single-member replica sets. The latest ordinary backend run skips opt-in MongoDB suites, so those historical transaction checks were not repeated in the latest run. Frontend API tests mock services; no live frontend-to-backend test is claimed.

**Outcome**

Contact backend, Lead backend, and frontend are Complete / Approved (2026-12-09). Sharded/production topology behavior remains unverified.

### Phase 8 — Website Activity Tracking

**Objective**

Provide consent-based educational Website Demo tracking and role-scoped Activity APIs.

**Implemented work**
- Current source contains tracking configuration, session bootstrap/renewal and withdrawal, event ingestion, validation/idempotency, Activity reads, demo-site tracking UI, and bounded retention processing.
- Supports six event types: homepage, product, pricing, brochure download, contact-form submission, and repeated visit.
- Company association is derived on the server and explicitly simulated; role-specific Activity DTOs and scopes are implemented.

**Technical highlights**
- The server creates visitor/session IDs; token lifetimes are absolute 30 days/30 minutes.
- Tracking cookie/fallback transport and CSRF are separate from workspace authentication.
- Canonical same-payload event ID reuse is a duplicate; changed payload is a conflict. Ingestion depends on verifying the actual deployed unique `eventId` index.
- Retention is based on `occurredAt`, uses bounded batches, and does not require a TTL index or Activity schema change.

**Verification**

Tracking, retention, Activity, and API tests exist. Four opt-in MongoDB suites were skipped in the latest backend run, so live index, concurrent ingestion, transaction, and cleanup behavior was not reverified. No browser-to-backend tracking flow was run for this README update.

**Outcome**

Implementation is present in source, but `project.md` remains stale: it records Planning / In Progress and only Slice 1 in review. Formal full-phase approval is not recorded there.

### Phase 9 — Buying Intent Scoring Engine

**Objective**

Calculate a Company score from persisted, valid Company-associated activity and display backend results.

**Implemented work**
- Backend scoring applies the six event weights, caps scores at 100, assigns Low/Medium/High bands, and updates Company data.
- Company list/detail views display the returned score; the frontend does not compute it.

**Technical highlights**
- Visitor-only Activity is excluded; duplicate events do not score twice. Bands are Low 0–39, Medium 40–69, High 70–100.
- Company identification is simulated and `repeated_visit` is client-reported, not verified identity evidence.

**Verification**

Scoring service and UI tests are present. Current backend unit/HTTP tests passed, but opt-in MongoDB suites were skipped, so live transactional event-to-score behavior was not checked in the latest run.

**Outcome**

Implementation is present; `project.md` lists Phase 9 Not Started. Formal phase completion/approval is not recorded.

### Phase 10 — Marketing Campaign Management

**Objective**

Manage campaigns and Company participation without adding campaign attribution or automation.

**Implemented work**
- Added campaign create/list/detail/edit/archive flows with Draft, Active, and Completed statuses.
- Added Company association listing, addition, and removal using CampaignAccount.
- Added role-aware campaign pages and backend authorization.

**Technical highlights**

The existing Campaign and CampaignAccount schemas are reused; no new schema/dependency is implied. Campaign management is for Admin and Marketing Manager; reads are role scoped.

**Verification**

Campaign tests are in the current backend/frontend suites. No production campaign deployment is claimed; the current frontend suite has the separate lazy Company route failure reported below.

**Outcome**

Implementation is present; `project.md` lists Phase 10 Not Started. Formal completion/approval is not recorded.

### Phase 11 — Analytics Dashboard

**Objective**

Present role-appropriate metrics calculated from backend data.

**Implemented work**
- Added an analytics service/API and dashboard UI for totals, Lead stages, Company intent bands, campaigns, recent Activity, and Activity trends; task totals appear where applicable.
- Added role-scoped queries and restricted Marketing Manager metrics.

**Technical highlights**

Metrics come from backend services/aggregations, not hardcoded dashboard values. Role scopes are applied in backend data access.

**Verification**

Analytics tests cover backend calculations/scopes and frontend rendering is included in the client tests. No production dataset or browser visual review is claimed.

**Outcome**

Implementation is present; `project.md` does not record a formal Phase 11 status or approval.

### Phase 12 — Task Management and Notifications

**Objective**

Manage assigned work and persist private user notifications.

**Implemented work**
- Added task list/create/detail/update/complete endpoints and role-aware frontend operations.
- Added per-user notification list, unread count, mark-one-read, and mark-all-read endpoints.
- Persisted task-event notifications before real-time delivery.

**Technical highlights**
- Persisted task statuses are Pending, In Progress, and Completed; Overdue is derived from the due date.
- Notifications remain recipient scoped; `isRead` is the read-state source of truth.

**Verification**

Task and notification tests are included in backend/frontend suites. The latest regular server tests passed; opt-in MongoDB suites were skipped. No real-time production deployment was exercised.

**Outcome**

Implementation is present; formal Phase 12 status/approval is not recorded in `project.md`.

### Phase 13 — Socket.IO Integration

**Objective**

Deliver persisted notifications to authenticated users with low latency.

**Implemented work**
- Initialized Socket.IO on the existing HTTP server and added the authenticated client lifecycle.
- Verified user identity before joining a server-selected private room.
- Emitted notifications only after persistence and retained REST loading/fallback behavior.

**Technical highlights**

Clients cannot choose arbitrary user rooms. Logout/session termination cleans up socket listeners and connections.

**Verification**

Socket authentication, room isolation, delivery, and frontend listener cleanup tests are present. They do not certify production network/proxy configuration.

**Outcome**

Implementation is present; formal Phase 13 status/approval is not recorded in `project.md`.

### Phase 14 — Testing, Security Review, and Optimization

**Objective**

Run integrated regression checks and review major security boundaries without overstating assurance.

**Implemented work**
- Ran backend/frontend suites, a production build, and root/client/server dependency checks.
- Reviewed authentication, RBAC, validation, DTO exposure, socket isolation, CORS/proxy configuration, and environment defaults.

**Technical highlights**

These checks identify regressions but are not a penetration test or production security certification. An earlier npm audit investigation was requested; this README does not claim all advisories resolved without current audit evidence.

**Verification**

Latest run: backend 153 passed, 0 failed, 4 skipped; frontend 175 passed, 1 failed; build passed with a main-chunk advisory; all three dependency checks passed. The failing frontend test expected a `Northstar` link from a Company lazy route but rendered an empty list. Four skipped tests are opt-in MongoDB suites.

**Outcome**

Verification was performed but is not fully green. The frontend failure and skipped database suites remain limitations; no formal Phase 14 approval is recorded.

### Phase 15 — Deployment, Documentation, and Final Demo Readiness

**Objective**

Prepare local configuration and determine what remains before a safe demonstration.

**Implemented work**
- Reviewed startup commands, example environment variables, health/readiness endpoints, the Vite proxy, and local Socket.IO routing.
- Local Website Demo configuration was set in untracked environment files at the user's request; private values are not repeated here.
- The user reported successful Atlas DNS/TCP checks and a bounded MongoDB connection diagnostic.

**Technical highlights**

Connectivity does not demonstrate the complete browser-to-API-to-database workflow. No production deployment is represented, and the project has no public registration/default account.

**Verification**

The latest frontend build passed, while the frontend suite has one failing test and the latest backend run skipped its opt-in MongoDB suites. No complete live Website Demo flow, browser/device/accessibility review, or production-host test is claimed.

**Outcome**

Local readiness preparation and connectivity checks occurred, but production deployment and full end-to-end demo readiness are not verified. `project.md` contains no formal Phase 15 status.

## Architecture

The browser talks to the Express API; only the backend accesses MongoDB. The backend is a modular monolith: routes apply middleware, controllers translate HTTP requests and responses, services contain business and database logic, and Mongoose models define persisted records. Socket.IO delivers persisted notifications to authenticated users in private server-controlled rooms.

![MarketPulse architecture: React client, Express REST API and Socket.IO server, MongoDB, and external demo-site visitors](docs/images/marketpulse-architecture.svg)

## Screenshots

There are no verified application screenshots in the repository, so this README does not use mockups as if they were screenshots. Useful screenshots to capture from a running, non-production demo are:

- Dashboard with real, non-sensitive example data.
- Company detail with score, activity contribution, contacts, and related leads.
- Contact and Lead list/detail views using a safe test account.
- Campaign detail and company associations.
- Task and notification views.
- Website Demo consent prompt and demo pages.

Before publishing screenshots, remove real names, email addresses, account identifiers, URLs containing secrets, and other personal or confidential information.

## Features

### Workspace and authentication

- Login, logout, and current-user session restoration.
- Authentication uses the existing JWT system in a host-only HttpOnly workspace cookie. The client restores the user through `GET /api/v1/auth/me`; authentication tokens are not stored in local or session storage.
- Authenticated requests use credentials and the server-issued CSRF token for state-changing cookie-authenticated operations.
- The backend reloads the active user and current role from MongoDB. Logout invalidates the current token version and clears the cookie.
- No public registration, password-reset flow, refresh-token flow, or default account is provided.

### Company management

- Paginated, searchable and filterable company lists; create, detail, edit, assignment, and archive workflows.
- Companies are archived rather than hard-deleted. There is no unarchive endpoint.
- Sales representatives are scoped to their assigned active companies. Marketing Managers receive restricted company data.
- The eligible-representative selector is a bounded, paginated API available to Admins and Sales Managers.

### Contacts and leads

- Contact list, create, detail, and edit flows, with server-side search/filter/pagination and Company association.
- Contact Company association is immutable after creation. Marketing Managers have read-only access to a restricted Contact DTO.
- Lead list, create, detail, edit, assignment, and append-only notes.
- Leads belong to a Company, may reference a Contact from that same Company, and have one assigned Sales Representative. Notes are capped at 100 and cannot be edited or deleted individually.
- Company coordination and Lead writes use MongoDB transactions. The opt-in integration suites require a replica set or sharded deployment; they are not run by default.

### Website Demo and activity tracking

- A separate demo-site experience has an explicit consent flow. Declining or withdrawing consent stops tracking; tracking failures should not block ordinary demo interactions.
- Tracking has a separate site-scoped visitor/session token and CSRF mechanism; it is not the workspace authentication cookie. The server creates visitor and session identifiers and derives Company association from server configuration, not from a browser-supplied Company ID.
- Supported events: `homepage_visit`, `product_page_visit`, `pricing_page_visit`, `brochure_download`, `contact_form_submission`, and `repeated_visit`.
- Session tokens use absolute lifetimes: visitor token 30 days and session 30 minutes. Cookie or explicitly configured local-storage transport is supported according to configuration.
- Event ingestion supports bounded batches and canonical-payload idempotency. Reusing an event ID with the same canonical payload is treated as a duplicate; a different payload conflicts. Ingestion is disabled if the actual deployed unique `eventId` index is missing or misconfigured.
- Company association is educational/simulated. `repeated_visit` is client-reported, not verified identity evidence. This is not commercial-grade visitor identification.
- Authenticated Activity list/detail APIs apply role-based Company scope. The workspace Activities screen is still a placeholder in the current frontend.

### Buying-intent scoring

The backend calculates Company intent scores from persisted, valid Company-associated activity. Visitor-only events do not score. Duplicate events do not add points twice; scores are capped at 100.

| Event | Points |
| --- | ---: |
| `homepage_visit` | 5 |
| `product_page_visit` | 10 |
| `pricing_page_visit` | 20 |
| `brochure_download` | 15 |
| `contact_form_submission` | 30 |
| `repeated_visit` | 10 |

Score bands are Low (0–39), Medium (40–69), and High (70–100). The score is returned by the backend; the frontend does not calculate it. Simulated association and client-reported repeat visits are not verified identity evidence.

### Campaigns, dashboard, tasks, and notifications

- Campaign management uses Draft, Active, and Completed statuses and the existing Campaign/CampaignAccount models. Admins and Marketing Managers manage campaigns; campaign reads are role-scoped.
- The dashboard uses backend services and MongoDB aggregations for Company, Contact, Lead, Activity, campaign, and task summaries where permitted. It does not rely on hardcoded demonstration metrics.
- Tasks support assignment, Company/Lead association, due dates, priorities, and Pending, In Progress, and Completed states. Overdue is derived from due date and is not persisted as a status.
- Notifications are persisted per recipient. REST endpoints provide lists and unread counts and allow marking notifications read. Socket.IO emits only after persistence, to a private room selected from the verified user identity; REST remains the source of truth and fallback.
- Settings and some later-module screens remain placeholders. Check the routes and current UI before assuming a placeholder is a completed workflow.

## Roles and access

The User model defines four roles. The backend is the security boundary; frontend role-aware controls are for usability and do not grant access.

| Role | Implemented access summary |
| --- | --- |
| **Admin** | Global Company, Contact, Lead, Activity, and workspace access; manages Companies, Leads, campaigns, tasks, and users only through the narrow eligible-representative selector. |
| **Sales Manager** | Broad Company, Contact, Lead, and Activity reads; manages Company and Lead workflows and tasks within implemented rules; reads campaigns but does not manage them. |
| **Sales Representative** | Limited to assigned active Companies and eligible related Contacts/Leads; creates Leads assigned to self; cannot reassign Leads or administer campaigns. Task access is scoped to authorized tasks. |
| **Marketing Manager** | Restricted/read-only Company, Contact, and Activity data; no Lead or Task access; can manage campaigns and access permitted marketing analytics. |

More specifically, Sales Representatives cannot access visitor-only Activity or archived-Company Contacts/Leads. Admins and Sales Managers can read archived-Company Leads and Activity, but Lead mutation requires an active Company. Marketing Manager Contact data is restricted to `{id, firstName, lastName, email, designation, companyId}`; Marketing Manager Activity data is restricted to `{id, companyId, eventType, page, occurredAt}` and excludes visitor/session/event identifiers and metadata.

## Technology

### Frontend

- React 19, JavaScript, Vite 8, Tailwind CSS 4
- React Router 7
- Redux Toolkit and React Redux
- Axios
- React Hook Form and Zod
- Socket.IO client
- Vitest, JSDOM, and React Testing Library

### Backend and data

- Node.js, Express 5, Mongoose 9, MongoDB
- Zod validation, bcrypt password hashing, JSON Web Tokens
- Helmet, CORS, express-rate-limit, Socket.IO
- Node.js built-in test runner

Versions above are the installed manifest versions at the time this README was prepared. See the root, `client/package.json`, `server/package.json`, and lockfiles for exact pinned versions. No additional runtime service is bundled with the repository.

## Project structure

```text
.
├── client/
│   ├── src/
│   │   ├── app/                 # Redux store
│   │   ├── components/          # Shared UI components
│   │   ├── features/            # Auth, companies, contacts, leads, campaigns,
│   │   │                        # analytics, tasks, notifications, tracking
│   │   ├── layouts/             # Workspace and demo-site layouts
│   │   ├── pages/               # Shared/top-level pages
│   │   ├── routes/              # Public, protected, and feature routes
│   │   ├── services/            # Configured API client and HTTP services
│   │   └── utils/               # Shared client utilities
│   └── package.json
├── server/
│   ├── src/
│   │   ├── config/              # Environment and database lifecycle
│   │   ├── controllers/         # HTTP request/response handling
│   │   ├── middleware/          # Auth, validation, logging, and errors
│   │   ├── models/              # Nine Mongoose models
│   │   ├── routes/              # Versioned API route modules
│   │   ├── services/            # Business logic and database operations
│   │   ├── utils/               # Auth, tracking, status, and shutdown helpers
│   │   └── validation/          # Request schemas
│   ├── test/                    # Backend unit/HTTP and opt-in MongoDB tests
│   └── package.json
├── docs/images/                 # README architecture diagram
├── project.md                   # Architecture decisions and phase history
└── package.json                 # Root development scripts
```

Exact feature subdirectories and test files may evolve; inspect the source tree for the current complete inventory.

## Data model

The application has nine Mongoose models/collections. References are ObjectId relationships; MongoDB does not enforce relational foreign keys, so backend services validate related records and scopes.

| Model / collection | Main purpose and relationships |
| --- | --- |
| `User` / `users` | Identity, password hash, role, active state, token version. Referenced by Company ownership, Contacts, Leads, Tasks, and Notifications. Sensitive hash/token-version fields are excluded from ordinary responses. |
| `Company` / `companies` | Account profile, status, archive state, assigned representative and creator references, intent score and classification. |
| `Contact` / `contacts` | Person record linked to one Company and creator. |
| `Lead` / `leads` | Opportunity linked to a Company, assigned User, optional same-Company Contact, creator, and embedded notes. |
| `Activity` / `activities` | Event record with unique event ID, optional Company, visitor/session identifiers, event type, page, metadata, and occurrence time. At least a Company or visitor identity is required. |
| `Campaign` / `campaigns` | Campaign details, targeting criteria, date range, status, creator, and archive state. |
| `CampaignAccount` / `campaignaccounts` | Company-to-Campaign association, with a declared unique compound campaign/company index. |
| `Task` / `tasks` | Assigned work optionally related to a Company and/or Lead; overdue status is derived. |
| `Notification` / `notifications` | User-directed persisted notification with read state and optional related entity. |

Schema-declared indexes are not proof that an index exists in a particular database. Activity ingestion specifically checks the deployed unique `eventId` index before accepting events.

## API overview

All routes are under `/api/v1`. This is a route map, not a substitute for validation and role checks documented by each API implementation.

| Area | Endpoints |
| --- | --- |
| Health | `GET /health`, `GET /health/live`, `GET /health/ready` |
| Authentication | `POST /auth/login`, `GET /auth/me`, `POST /auth/logout` |
| Companies | `GET/POST /companies`, `GET/PATCH /companies/:companyId`, `PATCH /companies/:companyId/assignment`, `POST /companies/:companyId/archive` |
| Eligible representatives | `GET /users/eligible-sales-representatives` |
| Contacts | `GET/POST /contacts`, `GET/PATCH /contacts/:contactId` |
| Leads | `GET/POST /leads`, `GET/PATCH /leads/:leadId`, `PATCH /leads/:leadId/assignment`, `POST /leads/:leadId/notes` |
| Activity read | `GET /activities`, `GET /activities/:activityId` |
| Public tracking | `POST /tracking/demo-session`, `POST /tracking/session`, `DELETE /tracking/session`, `POST /tracking/events` |
| Campaigns | `GET/POST /campaigns`, `GET/PATCH /campaigns/:campaignId`, `POST /campaigns/:campaignId/archive`, `GET/POST /campaigns/:campaignId/companies`, `DELETE /campaigns/:campaignId/companies/:companyId` |
| Analytics | `GET /analytics/dashboard` |
| Tasks | `GET/POST /tasks`, `GET/PATCH /tasks/:taskId`, `POST /tasks/:taskId/complete` |
| Notifications | `GET /notifications`, `GET /notifications/unread-count`, `PATCH /notifications/:notificationId/read`, `POST /notifications/read-all` |

Health responses are operational checks, not proof that all external integrations or browser flows work. The server also provides authenticated Socket.IO connections for notifications.

## Security

- Never commit `.env` files or place private secrets in `VITE_*` variables. Frontend environment values are public to browser users.
- Production requires `CLIENT_URL`, `MONGODB_URI`, and a strong `JWT_SECRET`; the server validates configuration at startup. Do not copy real credentials into documentation or issue reports.
- Workspace authentication uses a separate HttpOnly cookie and CSRF token. Website tracking uses an independent site-scoped token/CSRF design. Do not mix these identity systems.
- Authentication reloads the current active User and role from MongoDB. Exact-role authorization and data scope are enforced server-side, including in database queries where required.
- Inputs are validated; responses use explicit DTOs. Do not return raw Mongoose documents or sensitive User fields.
- Tracking Company association is server controlled. Browser-provided Company identity is not trusted.
- Express proxy trust must be explicitly configured for the actual trusted proxy topology. Do not trust arbitrary forwarded headers.
- In-memory rate limits are process-local. Multi-instance deployments need shared storage or gateway controls where applicable.
- Mongoose `autoIndex` is enabled in development and disabled in production. Index readiness checks and documented database prerequisites still apply.

## Run locally

### Prerequisites

- Node.js 20.19+ or 22.12+ and npm.
- MongoDB for database-backed features. The development server can start without `MONGODB_URI`, but database readiness then returns HTTP 503 and database-backed requests will not work.

### Install

From the repository root (PowerShell, Command Prompt, macOS, or Linux):

```sh
npm install
npm --prefix client install
npm --prefix server install
```

The root install sets up root tooling; client and server dependencies have their own lockfiles.

### Configure

Copy the examples, then edit the local files with your own safe values:

```powershell
Copy-Item server/.env.example server/.env
Copy-Item client/.env.example client/.env
```

On macOS/Linux, use `cp server/.env.example server/.env` and `cp client/.env.example client/.env`.

Set a reachable `MONGODB_URI` and a strong private `JWT_SECRET` in `server/.env`. Keep these files untracked and never paste their contents into chat or logs. Production also requires `CLIENT_URL`. Website tracking is separately configured and should remain disabled until its server and client settings are intentionally aligned. Do not place `TRACKING_SECRET` or other private keys in `client/.env`.

There is no public registration, seeded/default user, or built-in first-Admin account. A user must be provisioned through an authorized process before login; the repository does not provide a verified general-purpose user provisioning command.

### Start

From the root:

```sh
npm run dev
```

This starts the Vite frontend on its local development host (normally `http://localhost:5173`) and the Express backend on port 5000. Vite proxies `/api/v1` and `/socket.io` to the backend.

Other commands:

```sh
npm run dev:client
npm run dev:server
npm --prefix server start
npm run build
```

The server health endpoints are `http://localhost:5000/api/v1/health`, `/api/v1/health/live`, and `/api/v1/health/ready`. Readiness returns 503 while MongoDB is disconnected.

## Environment configuration

Use the example files as the exact reference for accepted values and defaults. Never publish the contents of actual `.env` files.

### Client variables

| Variable | Purpose |
| --- | --- |
| `VITE_API_BASE_URL` | Public API base configuration consumed by the Axios client; contains no secret. |
| `MARKETPULSE_API_PROXY_TARGET` | Vite development proxy target for the backend. |
| `VITE_TRACKING_ENABLED` | Explicit client-side demo tracking enablement. |
| `VITE_TRACKING_TOKEN_MODE` | Selects the configured tracking transport; do not silently switch modes. |
| `VITE_TRACKING_SITE_KEY` | Public site key used for site configuration, not a private tracking secret. |
| `VITE_TRACKING_FORM_ID` | Configured demo form identifier. |
| `VITE_TRACKING_ASSET_ID` | Configured demo downloadable asset identifier. |

### Server variables

| Variable | Purpose |
| --- | --- |
| `NODE_ENV`, `PORT`, `CLIENT_URL` | Runtime mode, HTTP port, and workspace origin. |
| `MONGODB_URI` | Private MongoDB connection string; optional only for disconnected development startup, required for production. |
| `JWT_SECRET`, `JWT_ACCESS_TOKEN_TTL_SECONDS`, `BCRYPT_SALT_ROUNDS` | Workspace JWT signing, access-token lifetime, and bcrypt work factor. |
| `TRACKING_ENABLED`, `TRACKING_TOKEN_MODE` | Tracking feature gate and selected transport mode. |
| `TRACKING_SITE_ID`, `TRACKING_SITE_KEY`, `TRACKING_COMPANY_ID`, `TRACKING_FORM_ID`, `TRACKING_SECRET`, `TRACKING_ORIGINS` | Server-side site, simulated Company mapping, form, signing secret, and approved tracking origins. Keep the secret server-only. |
| `TRACKING_INDEX_VERIFY_INTERVAL_MS` | Bounded interval for rechecking the actual deployed unique event index. |
| `TRUSTED_PROXY_ADDRESSES` | Explicit trusted proxy configuration; never set to arbitrary/untrusted forwarded addresses. |
| `ACTIVITY_RETENTION_INTERVAL_MS`, `ACTIVITY_RETENTION_BATCH_SIZE`, `ACTIVITY_RETENTION_MAX_BATCHES_PER_RUN` | Bounded Activity retention schedule and work limits. |

`TEST_MONGODB_URI` is an opt-in test-only connection setting for isolated replica-set integration suites. Use only the exact dedicated test database required by each suite; never point it at development or production data. Ordinary tests do not require MongoDB.

## Tests and build

Run from the project root:

```sh
npm --prefix server test
npm --prefix client test
npm run build
npm ls --depth=0
npm --prefix client ls --depth=0
npm --prefix server ls --depth=0
```

Backend tests use Node's test runner. Frontend tests use Vitest, JSDOM, and React Testing Library. MongoDB transaction/integration suites are opt-in and skip when their dedicated `TEST_MONGODB_URI` is not set. Frontend tests primarily mock API services; they are not live frontend-to-backend verification.

### Latest verification recorded for this README (2026-12-10)

| Check | Result |
| --- | --- |
| Backend test suite | **153 passed, 0 failed, 4 skipped** (opt-in MongoDB integration suites). |
| Frontend test suite | **175 passed, 1 failed**. Failure: `Company lazy routes > loads the Company route when a user visits it`; expected the `Northstar` link, but the rendered Company list was empty. |
| Frontend production build | **Passed** (271 modules). Vite warned that the 523.92 kB minified main chunk exceeds its 500 kB advisory threshold. |
| Root dependency tree | `npm ls --depth=0` passed. |
| Client dependency tree | `npm ls --depth=0` passed. |
| Server dependency tree | `npm ls --depth=0` passed. |

Vitest also emitted a JSDOM setup performance advisory (30 environments created; aggregate setup time was reported as high). These results describe the commands actually run for this documentation update. The four backend skips mean no live MongoDB verification occurred in this run. No browser visual, device, or assistive-technology verification was performed.

## Known limitations

- Current `project.md` phase/status statements are stale relative to later source modules; formal approval of later phases must be confirmed and recorded by the project owner.
- The latest frontend run has one failing lazy Company route test; investigate it before treating frontend verification as fully green.
- The production frontend build succeeds but reports a main-chunk size advisory.
- MongoDB opt-in tests were skipped in the latest run. Do not infer live database, transaction, index, or Atlas verification from unit/HTTP tests.
- No live frontend-to-backend flow, visual browser review, mobile device review, or assistive-technology review was performed for this README update.
- In-memory rate-limit storage is process-local. Multi-instance deployment requires an appropriate shared control.
- Tracking Company identity is simulated and `repeated_visit` is client-reported. This is an educational demonstration, not commercial identification or verified intent evidence.
- Activities and Settings workspace pages include placeholders; verify current routes/UI before relying on unfinished screens.
- No production security certification or production deployment verification is claimed.

## Phase record

`project.md` is the architecture and phase-status source of truth. Its current phase summary records Phases 1–7 as Complete / Approved, Phase 8 as Planning / In Progress, Phase 9 and Phase 10 as Not Started, and documents only Phase 8 Slice 1 as implemented/in review. The actual source tree contains additional Phase 8–13 functionality and Phase 9–12 modules, but this README does not treat those implementations as proof of formal phase approval. The source/documentation mismatch needs owner reconciliation. Phase 14 and Phase 15 are not represented in the current project phase summary; no status is inferred here.

For implementation details, architecture decisions, and historical approvals, consult `project.md` alongside the source code. If this README conflicts with actual code, report the discrepancy and verify before making changes.
