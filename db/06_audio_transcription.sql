-- Voice-note transcription: allow the new dead-letter stages 'media_download' and 'transcription'.
-- Run as the table owner / superuser after 00-05. Idempotent. Transcripts are stored in wa_messages.content with
-- metadata {"source": "audio", ...}; no audio bytes are stored, so no new table or column is needed.
BEGIN;

-- Bounded wait for the ACCESS EXCLUSIVE lock that ALTER TABLE needs; retry the file if it times out.
SET LOCAL lock_timeout = '5s';

-- Drop whatever CHECK currently restricts failed_stage (00 created it unnamed, so its name is generated).
DO $$
DECLARE
    con record;
BEGIN
    FOR con IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.wa_dead_letters'::regclass
          AND c.contype = 'c'
          AND a.attname = 'failed_stage'
    LOOP
        EXECUTE format('ALTER TABLE public.wa_dead_letters DROP CONSTRAINT %I', con.conname);
    END LOOP;
END $$;

-- Strictly wider than the old list, so existing rows always pass the validation scan.
ALTER TABLE public.wa_dead_letters
    ADD CONSTRAINT chk_wa_dead_letters_failed_stage
    CHECK (failed_stage IN ('db_context', 'media_download', 'transcription', 'claude_call', 'whatsapp_send', 'save_reply'));

COMMIT;
