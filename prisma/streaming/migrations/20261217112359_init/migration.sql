-- CreateTable
CREATE TABLE "test_streams" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "features" TEXT[],
    "provider" TEXT NOT NULL,
    "note" TEXT,
    "is_live" BOOLEAN NOT NULL DEFAULT false,
    "drm_type" TEXT,
    "drm_license_server" TEXT,
    "drm_headers" JSONB,
    "drm_certificate_url" TEXT,
    "drm_content_id" TEXT,
    "reference_only" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "test_streams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_stream_resources" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "test_stream_resources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_stream_catalog_meta" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "verified_at" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "test_stream_catalog_meta_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "test_streams_protocol_reference_only_sort_order_idx" ON "test_streams"("protocol", "reference_only", "sort_order");
