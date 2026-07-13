# API Reference

Base URL: `http://localhost:4000/api`. All endpoints except `/auth/*` require
`Authorization: Bearer <jwt>`, obtained from login/register.

## Auth

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/auth/register` | `{organizationName, name, email, password}` | Creates a new org + OWNER user, returns a JWT |
| POST | `/auth/login` | `{email, password}` | Returns a JWT |

## Projects

| Method | Path | Notes |
|---|---|---|
| GET | `/projects` | List projects in your organization |
| POST | `/projects` | `{name, description?}` — response includes a one-time-shown `apiKey` for machine clients |
| GET | `/projects/:id` | |
| DELETE | `/projects/:id` | |

## Queues

| Method | Path | Notes |
|---|---|---|
| GET | `/projects/:projectId/queues` | Includes live counts from `queue_stats` |
| POST | `/projects/:projectId/queues` | `{name, priority?, maxConcurrency?, defaultTimeoutMs?, retryStrategy?, maxRetries?, retryBaseDelayMs?, retryMaxDelayMs?}` |
| GET / PATCH / DELETE | `/projects/:projectId/queues/:queueId` | Partial update via PATCH |
| POST | `/projects/:projectId/queues/:queueId/pause` | Stops new claims; in-flight jobs finish |
| POST | `/projects/:projectId/queues/:queueId/resume` | |

## Jobs

| Method | Path | Notes |
|---|---|---|
| POST | `/projects/:projectId/queues/:queueId/jobs` | See job types below |
| GET | `/.../jobs?status=&jobType=&search=&page=&limit=` | Paginated, filterable |
| GET | `/.../jobs/:jobId` | Includes full execution/attempt history |
| GET | `/.../jobs/:jobId/logs` | Paginated structured logs |
| POST | `/.../jobs/:jobId/cancel` | Only for PENDING/SCHEDULED/QUEUED jobs |
| POST | `/.../jobs/:jobId/retry` | Manually retry a FAILED/DEAD/CANCELLED job right now |

### Job creation payload by type

```jsonc
// IMMEDIATE (default) — runs as soon as a worker is free
{ "name": "send-email", "payload": { "to": "a@b.com" } }

// DELAYED — runs after N seconds
{ "name": "send-email", "jobType": "DELAYED", "delaySeconds": 30, "payload": {} }

// SCHEDULED — runs at a specific ISO timestamp
{ "name": "send-email", "jobType": "SCHEDULED", "runAt": "2026-08-01T09:00:00Z", "payload": {} }

// RECURRING — creates a scheduled_jobs cron template, not a job directly
{ "name": "nightly-report", "jobType": "RECURRING", "cronExpression": "0 2 * * *", "timezone": "UTC", "payload": {} }

// BATCH — creates N jobs sharing a job_batches row for aggregate tracking
{ "name": "bulk-email", "jobType": "BATCH", "batch": [{"to":"a@b.com"}, {"to":"c@d.com"}] }
```

Optional on any job: `priority` (int, higher runs first), `timeoutMs`,
`maxRetries`, `retryStrategy` (`NONE`|`FIXED`|`LINEAR`|`EXPONENTIAL`),
`idempotencyKey` (dedupes within a queue — a second POST with the same key
is a no-op, returning `409`).

## Workers

| Method | Path | Notes |
|---|---|---|
| GET | `/projects/:projectId/workers` | Live/offline status derived from heartbeat recency |
| GET | `/projects/:projectId/workers/:workerId` | Includes recent heartbeat samples (CPU/memory/active jobs) |

## Dashboard

| Method | Path | Notes |
|---|---|---|
| GET | `/projects/:projectId/dashboard/overview` | Queue stats, worker online count, 24h throughput buckets, recent failures — one round trip |
| GET | `/projects/:projectId/dashboard/dead-letter?page=&limit=` | Paginated DLQ browsing |

## Errors

All errors share one envelope:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "...", "details": { } } }
```

Common codes: `VALIDATION_ERROR` (422), `BAD_REQUEST` (400), `UNAUTHORIZED`
(401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409, e.g. duplicate
idempotency key), `INTERNAL_ERROR` (500).
