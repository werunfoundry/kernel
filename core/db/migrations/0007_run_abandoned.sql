-- `abandoned` is not usable in the transaction that adds it (0101). This
-- file adds the value and does nothing else: the deploy that writes it
-- runs after this migration has committed.
ALTER TYPE "core"."run_status" ADD VALUE 'abandoned';
