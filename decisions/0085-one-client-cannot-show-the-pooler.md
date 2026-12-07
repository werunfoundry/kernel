# 0085 — One client cannot show the pooler

Doctrine, section 4, already forbids relying on `search_path`: a
transaction pooler does not carry it, and the failure is intermittent.
This decision does not amend that sentence. It records how a check would
show that it had reached a pooler, which the doctrine does not say.

rests on [0002](0002-a-schema-per-layer.md), which is where that sentence
was first ruled out.

## What was found

An endpoint with pooling enabled, in transaction mode, was read with one
client. A prepared statement and a session setting were still there on the
next statement. The pooler does not reset the server connection. It hands
the same one back for as long as no other client holds it, so one client
looks like a direct session.

A second client, holding that server connection, is what moves the next
statement. The prepared statement was gone. `search_path` had returned to
its default, which is the fact doctrine, section 4, already records.
`application_name` had not: the pooler restores it, so it cannot be the
sign.

## Decided

**A check that must assert the connection is pooled creates that
contention.** One client, however many statements it runs in a row, does
not distinguish transaction mode from a direct session.

**The sign is a session setting the pooler does not restore, read after
another client has taken the backend.** Doctrine, section 4, names
`search_path` as one. A setting the pooler restores is not a sign, and
`application_name` is one it restores.

## Rules out

- Treating one client's surviving session state as proof of a direct
  connection, or as proof of a pooler.
- Using a setting the pooler restores as the discriminator.
- Amending doctrine, section 4, with this procedure. The standing rule is
  already written there. This is how an unbuilt check would observe it.

## Would reverse it

A pooler that resets the server connection between statements. One client
would then be enough.

## Not built yet

Nothing that connects asserts which endpoint it reached.
