-- AI-reply approvals now point at the reply message they approve (not the conversation).
UPDATE "approvals" a
SET "entity_type" = 'message',
    "entity_id" = m."id",
    "payload" = a."payload" || jsonb_build_object('messageId', m."id")
FROM "messages" m
WHERE a."type" = 'AI_REPLY'
  AND a."entity_type" = 'conversation'
  AND m."id" = (
    SELECT m2."id" FROM "messages" m2
    WHERE m2."conversation_id" = a."entity_id" AND m2."status" = 'PENDING_APPROVAL'
    ORDER BY m2."created_at" DESC LIMIT 1
  );

-- Conversations seeded before the support agent get their latest intent.
UPDATE "conversations" c
SET "last_intent" = m."intent"
FROM "messages" m
WHERE c."last_intent" IS NULL
  AND m."id" = (
    SELECT m2."id" FROM "messages" m2
    WHERE m2."conversation_id" = c."id" AND m2."direction" = 'INBOUND'
    ORDER BY m2."created_at" DESC LIMIT 1
  );
