-- Seller-paid ad campaign counters and generic video analytics events.
ALTER TABLE "ads"
  ADD COLUMN "is_sponsored" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "payment_status" TEXT NOT NULL DEFAULT 'not_required',
  ADD COLUMN "budget_cents" INTEGER,
  ADD COLUMN "spent_cents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "impression_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "completion_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "click_count" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "video_analytics_events" (
  "id" UUID NOT NULL,
  "event_name" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "playback_id" TEXT,
  "source_id" TEXT,
  "user_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "video_analytics_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "video_analytics_events_event_name_created_at_idx"
  ON "video_analytics_events" ("event_name", "created_at");
CREATE INDEX "video_analytics_events_created_at_idx"
  ON "video_analytics_events" ("created_at");
CREATE INDEX "video_analytics_events_user_id_idx"
  ON "video_analytics_events" ("user_id");
