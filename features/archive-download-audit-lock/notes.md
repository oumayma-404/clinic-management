# An archive download no longer waits on its own audit lock

Found 2026-12-01 during PR #131's QA (`features/sign-in-without-authenticator/qa/run-3.md` § Observations).

## What was wrong

Every « Télécharger l'archive » stalled the cabinet for 60 s and left its audit chain with an undeclared hole:

1. `BackupController.RecordDeliveryAsync` saves the « livrée » ledger row **and** stamps
   `Clinic.LastArchiveDownloadedAtUtc` in one `SaveChanges`.
2. The ledger row makes `ApplicationDbContext.SaveChangesAsync` open a transaction and take the chain's
   `pg_advisory_xact_lock` (`AuditChainAppender`).
3. The stamp's own audit row is written by `AuditSaveChangesInterceptor` from `SavedChangesAsync` — inside that
   transaction, on a **new scope and connection** — and its save takes the same lock: it waits for its own caller.
4. 30 s command timeout → « Failed to write 1 audit entry »; the declared-gap row waits 30 s more → « the audit chain
   is now genuinely broken ». Then the transaction commits.

Meanwhile every audited save of that cabinet waited, and a form holding the cabinet's row got a 409 (mode discret's
« Masquer » in the QA walk). The rule is general — any save that changes an audited entity inside a transaction where
explicit `AuditEntry` rows were already chained — so the fix sits in the one flush path, which also covers the other
explicit writers (`ClinicArchiveRestorer`, `ListExportLedger`, `PatientRecordAccessLedger`, the PC de secours
journal and return) without each being checked one by one.

## What shipped

- `ApplicationDbContext.HoldsAuditChainLock` — true while the open transaction is the one this context took a chain
  lock in (`ChainAsync` records its `TransactionId`).
- `AuditSaveChangesInterceptor` defers its rows while that is true (`_deferred`, appended across saves) and writes
  them from `IDbTransactionInterceptor`'s committed / rolled-back / failed hooks. A rollback still writes them — the
  class's documented direction (over-record an attempt rather than lose a change). A transaction disposed with no hook
  leaves them for the context's next save.
- Every save that holds no chain lock — almost all of them — is unchanged.

## Verified

- Unit: five cases in `AuditInterceptorTests` (deferred until commit, several saves in one transaction, rollback,
  unchanged without the lock, left-over rows). Four go red with the deferral switched off.
- Postgres, same database, same keys, one archive download each:

  | Build | « livrée » row lands after | cabinet stamp row | lock timeouts |
  |---|---|---|---|
  | main 10d1dfe5 | 60.5 s | lost | 2 |
  | this fix | 0.9 s | written | 0 |

  The probe cabinet's chain verifies (`verify-schema` `audit-chain-intact`: the only broken chains are the 8 copied
  from the dev database under another key).
