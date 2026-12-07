CREATE TABLE "SharedFile" (
  "id" uuid PRIMARY KEY,
  "name" text NOT NULL,
  "size" integer NOT NULL,
  "content" bytea NOT NULL,
  "uploadedBy" uuid REFERENCES "Employee"("id") ON DELETE SET NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "SharedFile_createdAt_id_idx" ON "SharedFile" ("createdAt" DESC, "id" DESC);
