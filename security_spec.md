# Huglies AI Code v.73 — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Tenant Isolation**: Every document across `/users/{userId}` and all nested subcollections (`projects`, `messages`, `tasks`, `appCollections`, `records`, `secrets`, `backups`) belongs strictly to `userId` (`request.auth.uid == userId`), with `email_verified == true`.
2. **Identity Integrity**: On creation, `uid` / `ownerId` MUST match `request.auth.uid`. On updates, `uid` and `ownerId` are immutable.
3. **Privilege Isolation**: Users cannot self-assign `role: 'admin'` on `/users/{userId}` creation or escalate `role` on update.
4. **Master Gate Relational Sync**: Every subcollection under `projects/{projectId}` verifies parent project existence via `exists()` / `get()` on create, and `records/{recordId}` verifies parent `appCollections/{collectionId}` exists.
5. **Temporal Integrity**: `createdAt` on create and `updatedAt` on update must equal `request.time`. `createdAt` is immutable on update.
6. **Path Variable Hardening**: Every document ID (`userId`, `projectId`, `messageId`, `taskId`, `collectionId`, `recordId`, `secretId`, `backupId`) must satisfy `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).
7. **Shadow Field & Type Enforcement**: Every write requires `keys().hasAll(...)` and `keys().hasOnly(...)` on create, and `affectedKeys().hasOnly(...)` on update, paired with `isValid[Entity](incoming())`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read on `/users/{userId}`**: `request.auth == null` -> DENIED.
2. **Cross-user read on `/users/victimUid/secrets/stripe`**: `request.auth.uid == 'attacker'` -> DENIED.
3. **Unverified email write**: `request.auth.token.email_verified == false` -> DENIED.
4. **Privilege escalation on user creation**: `POST /users/{uid}` with `role: "admin"` -> DENIED.
5. **Shadow field injection on project update**: `PATCH /users/{uid}/projects/{pid}` with `{ name: "Hack", isAdmin: true }` -> DENIED.
6. **Owner spoofing on secret create**: `POST /users/{uid}/secrets/s1` with `ownerId: "otherUid"` -> DENIED.
7. **Orphaned task creation**: `POST /users/{uid}/projects/nonexistent/tasks/t1` -> DENIED (`exists` parent check fails).
8. **Invalid ID poisoning**: `POST /users/{uid}/projects/..%2Fadmin` -> DENIED (`isValidId` regex fails).
9. **Oversized string DoS**: `POST /users/{uid}/projects/{pid}` with `name` > 120 chars -> DENIED.
10. **Forged timestamp**: `POST /users/{uid}/projects/{pid}` with client-backdated `createdAt` != `request.time` -> DENIED.
11. **Terminal state bypass on task**: Updating a `completed` task's `title` without reopening or via invalid keys -> DENIED.
12. **Blanket list query by non-owner**: `LIST /users/{victimUid}/projects` as `attackerUid` -> DENIED.
13. **Arbitrary credit minting**: `PATCH /users/{uid}/wallet/credits` setting `dailyRemaining: 99` or `bonusCredits: 500` or decreasing `totalSpent` -> DENIED.
14. **Same-day credit reset abuse**: `PATCH /users/{uid}/wallet/credits` resetting `dailyRemaining: 20` without `lastResetDay > existing().lastResetDay` -> DENIED.
15. **Self-referral / double-referral**: `POST /referrals/{uid}` with `referrerId == uid` or creating a second referral doc for an already-referred user -> DENIED.
16. **Unlinked referral reward claim**: Incrementing `bonusCredits` by `+15` without an atomic batch transitioning a `'qualified'` referral belonging to `uid` to `'claimed'` -> DENIED.
17. **Referral code enumeration**: `LIST /referralCodes` -> DENIED.
18. **Credit spend / bonus drain bypass**: Spending bonus credits while `dailyRemaining > 0`, or incrementing `friendCreditsSpent` faster than actual `wallet.totalSpent` delta -> DENIED.


