ALTER TABLE "searches" ADD COLUMN "includeRemote" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "searches" ADD COLUMN "experience" text DEFAULT 'any' NOT NULL;