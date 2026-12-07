# 0086 — A migration is protected against no other

## What was found

`kernel-migrate` applies each layer by calling the migrator the instance
installed (`drizzle-orm/node-postgres/migrator`, which calls
`PgDialect.migrate`). That function creates the schema and the bookkeeping
table if they are absent, reads the last row, and only then opens a
transaction to apply what that read still calls pending.

The read sits outside the transaction. The apply sits inside it. The
package takes no `pg_advisory_lock` and no `LOCK TABLE`. Nothing in this
repository's migration files takes one either.

Two `kernel-migrate` at the same time can both read the same last row and
both apply. That is true on the direct endpoint and through a transaction
pooler. It is not a property of the pooler. It is a race the command has
today, and running it by one hand is what has kept it from showing.

The statements before the transaction are `CREATE SCHEMA IF NOT EXISTS`
and `CREATE TABLE IF NOT EXISTS`. Two of those do not apply a migration
twice. The hole is the unlocked read.

## Decided

**A migration is protected against any other by a lock of transaction
scope, held by the transaction that applies it.** The command takes
`pg_advisory_xact_lock` once, for the whole migrate, as the first
statement of that transaction. The read that decides what is pending is
made again after the lock, inside the transaction. The read made before
the lock decides nothing.

**Not a session lock.** `pg_advisory_lock` is held by the session. A
transaction pooler can hand the next statement to another backend, and
the lock stays on the one that took it. `pg_advisory_xact_lock` is
released at commit, and a transaction-mode pooler keeps the backend until
that commit. The lock covers the apply by construction.

**Not `LOCK TABLE`.** The bookkeeping table is created on first use, and
a lock on it cannot be the thing that exists before it does. One advisory
key covers every layer of the command. A lock on one layer's table would
leave the others to the same race while it was held.

**The command stops calling the package's `migrate`.** That call reads,
then opens a transaction and commits it. A `BEGIN` on the client that
already has the command's transaction does not open a second one, and
the package's `COMMIT` would commit the command's and release the lock.
The call and the command's transaction do not both stand.

**The kernel applies.** The package's reader still reads the journal —
the files, the breakpoints, the hash — and the command does not
recompute them. After the lock, in its own transaction, it creates the
schema and the bookkeeping table if they are absent, carries a renamed
layer's record, reads the last row, and applies what that read says is
pending: each statement, then the hash. One commit, after every layer.
A failure rolls the command back.

**The fallback to `DATABASE_URL` stays.** `core/bin/migrate.ts` reads
`DIRECT_URL` and, when it is empty, `DATABASE_URL`. That fallback was a
trap while a migration needed a session the pooler does not keep. The
lock this decision takes does not need one. A session lock would make the
fallback a trap again; this one does not. drizzle-kit keeps reading
`DIRECT_URL` only. That tool is not this command. 0058 names both
variables and leaves each command to read them. Keeping the fallback
does not complete, supersede or reverse it, and 0058 carries no pointer
from here.

## Rules out

- A session lock, including `pg_advisory_lock`.
- Calling the package's `migrate`, including from inside the command's
  transaction. Its `COMMIT` would end that transaction.
- Removing the fallback to `DATABASE_URL` on the strength of this race.
  The race is the same on the direct endpoint.

## What this does not reach

A statement that will not run inside a transaction. One commit after
every layer forbids it. `CREATE INDEX CONCURRENTLY` is the one. No
migration needs it today. It is the one a large table will want.

## Would reverse it

The migrator taking the transaction lock itself, and reading the last row
under it. The command would then be calling a protection instead of
supplying one.

## Not built yet

`migrate` still calls the package's migrator, which reads outside its
transaction and commits its own. Nothing locks. The fallback to
`DATABASE_URL` is already the code, and this decision keeps it.
