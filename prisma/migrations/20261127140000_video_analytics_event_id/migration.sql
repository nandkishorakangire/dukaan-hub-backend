-- Client-generated event ids make ad counter writes idempotent.
ALTER TABLE "video_analytics_events" ADD COLUMN "event_id" TEXT;

-- Existing rows predate the client id; derive a stable unique value from the row id.
UPDATE "video_analytics_events"
SET "event_id" = 'legacy-' || "id"::text
WHERE "event_id" IS NULL;

ALTER TABLE "video_analytics_events" ALTER COLUMN "event_id" SET NOT NULL;

CREATE UNIQUE INDEX "video_analytics_events_event_id_key"
ON "video_analytics_events"("event_id");
