CREATE TABLE "fetch_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "fetch_cache_expiresAt_index" ON "fetch_cache" USING btree ("expiresAt");