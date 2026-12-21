# Real Stage Portal ↔ Admin Sync — Draft Contract

**Status:** Draft for Portal/Admin review; not approved and not implemented.  
**Scope:** Backend contract and integration boundary. Do not integrate clients until Portal and Admin owners confirm this contract.  
**Canonical API proposal:** `/api/real-stage`  
**Database:** existing `smlone_portal` MySQL database, accessed by the backend DB client.

## 1. Audit findings (observed, not inferred)

- `src/server.js:196–201` mounts the same `realStageRoutes` module under `/api/voucher-real-stage`, `/api/real-stage`, and four portal/webhook aliases. Both primary prefixes reach the same handlers.
- `src/portal/voucher_real_stage/realStageRoutes.js:21–34,100–186` creates/reads `voucher_real_stage`. Its current persisted record is a voucher tuple (`NoVoucher`, `NamaTrainee`, `ID`, `LinkVoucherRealStage`); it does not hold the Portal registration payload or an editable registration status.
- Existing route operations are list/detail GET, voucher upsert POST, bulk POST `/push`, PUT/DELETE by identifier, sheet sync, and truncate. None of these handlers publish a Real Stage event.
- Backend search found SSE implementations in unrelated modules, but no Real Stage SSE/EventSource publisher or subscriber. Although `ably` is declared in `package.json`, no Real Stage code/configuration uses it; the dependency alone is not evidence that a realtime service is provisioned. `GET /api/real-stage/stream` resolves as the generic `GET /:identifier` route, not as an event stream.
- The Admin Real Stage component reads `/api/real-stage` on mount/manual refresh and displays voucher/name/ID/link; the inspected component has no registration-status write flow.
- Portal currently POSTs a registration-shaped payload to `/api/portal/realstage/register`; the backend mounts `/api/portal/real-stage` (with a hyphen), not that path. A live, read-only HTTP probe returned 404 for `/api/portal/realstage/register`.
- The Portal form keeps a completion record in localStorage even when its network request fails. That local record is not proof of a database write.
- Read-only probes returned HTTP 200 JSON for unauthenticated `GET /api/real-stage?limit=1`; the inspected route/mount has no authentication middleware. A read-only probe of `/api/real-stage/stream` returned JSON, not `text/event-stream`.
- No Real Stage tests or backend `test` script were found in the inspected repository state.
- Another job, `src/jobs/syncReferralAndVoucherFromMasterfile.js:64–93`, and the route's `/sync-from-sheet` also write voucher rows from different spreadsheet sources. These are distinct upstream feeds to the voucher table, not registration synchronization.

## 2. Decision proposed: separate voucher master from registration record

Keep `voucher_real_stage` as the existing voucher/master dataset. Add a canonical `real_stage_registrations` record for Portal submissions and Admin review, in the same backend database. Both clients read/write registration state only through the canonical `/api/real-stage/registrations` API; neither client uses localStorage or voucher `/push` as a server-side source of truth. The backend owns generated IDs, initial status, timestamps, authorization, validation, and event publication.

This distinction avoids forcing form fields such as schedule, session, branch, level, status, and details into a voucher table that has no such columns. Existing voucher routes remain available for voucher consumers; they are not the registration API.

### Proposed registration fields

- `registration_id`: server-generated stable UUID/public reference, unique.
- `trainee_id`: trusted identity from authenticated Portal claims, not accepted as an arbitrary owner identity from the request body.
- `trainee_name`, `schedule_date`, `session`, `branch`, `level`.
- `status`: server-controlled enum, proposed values `pending_verification`, `confirmed`, `approved`, `rejected`, `cancelled`; exact business transitions need approval.
- `details`: validated JSON payload for the remaining form fields; access should be limited to roles that need it because it contains personal data.
- `submitted_at`, `created_at`, `updated_at`, `updated_by`, and monotonic `version`.

Store events in a transactional outbox (e.g. `real_stage_events`) in the same database transaction as a registration change. Publish from this durable event log to SSE; an in-memory emitter alone is not sufficient for multiple backend workers, restart recovery, or reconnect replay.

## 3. Proposed REST contract

All paths below are relative to `/api/real-stage`.

### Portal

- `POST /registrations` — create a registration. Require a valid Portal Bearer token; derive `trainee_id` from verified claims. Server sets `registration_id`, `submitted_at`, initial status, and `version=1`. Return `201` and the canonical record. Do not report success or clear the draft if the server rejects/fails the write.
- `GET /registrations/me` — list the authenticated trainee's own registrations. Never take the owner identity from a query parameter.

Proposed request (business fields only; server-owned fields omitted):

```json
{
  "traineeName": "Nama dari profil terverifikasi",
  "scheduleDate": "2027-01-24",
  "session": "Pagi",
  "branch": "Cemara Asri",
  "level": "Sergeant",
  "details": { "email": "…", "coaching": {}, "requirements": {} }
}
```

### Admin

- `GET /registrations?status=&page=&limit=` — list/search registrations; require a valid Admin token and the Real Stage access permission.
- `PATCH /registrations/:registrationId` — update only allowlisted review fields (initially status and reviewer note); require Admin permission, validate state transitions, and require an expected version (`If-Match` or `expectedVersion`) to reject stale concurrent edits with `409`.

Proposed patch:

```json
{
  "expectedVersion": 1,
  "status": "approved",
  "reviewerNote": "Dokumen sudah diperiksa"
}
```

Response envelopes should consistently use `{ "success": true, "data": ... }`; errors should return a stable code/message without leaking SQL errors. Delete/truncate is not part of the client contract.

### Authorization baseline (must be agreed and enforced server-side)

- Portal create/read-own: verified trainee identity; owner scoping is enforced from claims.
- Admin read/update: verified Admin JWT plus explicit Real Stage RBAC permission, proposed `access_real_stage`.
- Do not rely on CORS, `x-admin-email`, localStorage, or the permissive legacy `verifyToken` middleware as authorization. The current Real Stage routes are unauthenticated in the inspected mount.
- Legacy voucher route aliases need an explicit public/private policy before any auth change; do not silently break existing integrations.

## 4. Proposed realtime contract

Use **SSE** on `GET /api/real-stage/events` with `Content-Type: text/event-stream`, authenticated stream access, heartbeat, automatic client reconnect, and replay from `Last-Event-ID`. Since a transactional event log is proposed, reconnect must replay missed events; consumers should treat events as at-least-once and deduplicate by `eventId`/version. The Portal and Admin should fetch an initial authorized snapshot, then subscribe and reconcile events; on a replay gap they refetch the snapshot.

Because browser `EventSource` cannot set a Bearer header, prefer `fetch()` streaming with the existing Bearer auth header and a small SSE parser. Do not put long-lived JWTs in query strings. Confirm both clients can implement authenticated fetch-stream/reconnect; otherwise agree on a short-lived, single-use stream ticket before implementation.

Event names and payload proposal:

- `real_stage.registration.created`
- `real_stage.registration.updated`

```json
{
  "eventId": "opaque-monotonic-id",
  "type": "real_stage.registration.updated",
  "occurredAt": "2027-01-24T10:30:00.000Z",
  "registrationId": "server-generated-id",
  "version": 2,
  "data": {
    "status": "approved",
    "reviewerNote": "Dokumen sudah diperiksa",
    "updatedAt": "2027-01-24T10:30:00.000Z"
  }
}
```

Emit only after the database transaction commits. Scope delivery by authorized audience: creation is visible to authorized Admins and the owning trainee; an Admin update is visible to that trainee and authorized Admins. Never broadcast `details`/personal data to unrelated clients. Heartbeats are comments, not business events.

## 5. Implementation plan after stakeholder approval

1. Portal and Admin owners review this draft together and approve field names, status lifecycle, RBAC, list visibility, event names/payload, reconnect, and error behavior. Record decisions here before code integration.
2. Add isolated backend tests and migration tests first. Create failing tests for Portal create/owner scope, Admin read/update authorization, canonical persistence, event outbox commit/rollback, SSE content type/auth/replay, and legacy route compatibility.
3. Run each focused test to observe the expected failure (RED); implement the minimum backend vertical slice; rerun focused test (GREEN); refactor while keeping it green. Add the route only after contract decisions are signed off.
4. Integrate Portal: submit to the canonical create endpoint, use server response as success state, remove local-only completion as evidence of server persistence, subscribe to the authenticated stream, and reconcile/reconnect.
5. Integrate Admin: read canonical registrations with Admin auth, implement allowed review update, subscribe to the same stream, and reconcile versions.
6. Verify against an isolated test/staging database: create through Portal client, observe in Admin without manual refresh, patch status in Admin, observe in Portal without manual refresh, reload both, and confirm the same persisted values. Record request IDs/timestamps and test output without PII or credentials.
7. Document actual (not planned) authorization, schema/migration, endpoints, payloads, SSE behavior, and reproducible verification evidence; run full tests/build for all changed repos.

## 6. Current verification status and blockers

**Verified:** route aliases share a handler; voucher reads/writes target `voucher_real_stage`; production GET responded with JSON; wrong registration path returned 404; `/stream` is not a stream; current inspected code has no Real Stage event publisher/client or Admin registration write flow. Probes were read-only; no production data was modified.

**Not verified / not complete:** shared registration source does not yet exist; Portal submissions are not proven persisted server-side; Admin status change is not present in the inspected tab; auth is not adequate on these routes; realtime is not implemented; no bidirectional, persistence-after-reload, or SSE test has been run.

**Approval needed before integration:** Portal and Admin owners must agree on the proposed record fields, identity source, status lifecycle, Admin permission, event audience/schema, and fetch-stream implementation. This environment does not provide Discord channel-history or cross-channel messaging APIs, so this draft cannot itself be treated as stakeholder approval or coordination.
