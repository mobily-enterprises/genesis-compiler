# Stack piece: bucket

## Description

S3-compatible object storage conventions for an application's files.

## Requires

- Nothing.

## Guidance

- For application integrations and payments, `integrations.json` remains the
  configuration authority. A bucket holds the app's files, never provider
  secrets, connections or billing records: those stay in the application's
  database under its secret-storage policy.
- Keep files (uploads, images, exports) in the bucket by key, and what the
  application knows about each one (its owner, name, type, size and key) in
  its database. Read and delete an object by the key the database holds.
- A bucket's settings are its name, its region, an endpoint (empty for AWS's
  own S3, the store's address otherwise), an access key id and the key's
  secret. The secret stays out of Git, logs and client config; the key needs
  only the actions the application takes on that one bucket.
- Give the application a bucket of its own, so nothing else lists, overwrites
  or deletes its keys.
- Serve a private file through the application, which checks access first, or
  through a short-lived signed URL it makes after checking access. Never make
  the bucket public to serve some of its files.
- When no framework component declares the bucket resource, the project Stack
  declares it under `## Resources` as one fenced `json genesis-resource` block
  binding `bucket`, `region`, `endpoint`, `accessKeyId` and `secretAccessKey`
  to the variables the application reads, such as
  `{"id": "files", "kind": "bucket", "environmentAlternatives": [{"bindings": {"accessKeyId": "S3_ACCESS_KEY_ID", "bucket": "S3_BUCKET", "endpoint": "S3_ENDPOINT", "region": "S3_REGION", "secretAccessKey": "S3_SECRET_ACCESS_KEY"}, "allowEmpty": ["endpoint"], "preferred": true}]}`.
- Sanity checks with a bucket. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` at the store:
  never list a bucket on a request path (a listing comes in pages of at most
  1,000 keys, one request each), so find objects through the database; stream
  a large file rather than reading it whole into memory; and have each test
  run use its own bucket or key prefix and delete what it wrote, never a
  development or production bucket.

## Adoption

- Identify where the application keeps files today (a local folder or a
  bucket), the variables it reads for the store, and whether its database
  records each file's key.
- Moving existing files into a bucket is a data migration: copy them, check
  that every database record finds its object, and only then remove the
  originals.

## Deslop

- Keep one storage client at one boundary; do not add a second S3 client or a
  local-folder fallback beside the application's own storage.
- Keep key naming in one place.
