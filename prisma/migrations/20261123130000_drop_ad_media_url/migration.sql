-- Drop legacy primary media column; media_urls[0] is the primary media.
ALTER TABLE "ads" DROP COLUMN IF EXISTS "media_url";
