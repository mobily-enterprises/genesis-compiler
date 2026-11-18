# Stack piece: jskit-bucket

## Description

JSKIT `runtime.storage` in an S3-compatible bucket every copy of the app shares.

## Requires

- `jskit`
- `bucket`

## Resources

```json genesis-resource
{
  "id": "files",
  "kind": "bucket",
  "environmentAlternatives": [
    {
      "bindings": {
        "accessKeyId": "JSKIT_STORAGE_S3_ACCESS_KEY_ID",
        "bucket": "JSKIT_STORAGE_S3_BUCKET",
        "driver": "JSKIT_STORAGE_DRIVER",
        "endpoint": "JSKIT_STORAGE_S3_ENDPOINT",
        "region": "JSKIT_STORAGE_S3_REGION",
        "secretAccessKey": "JSKIT_STORAGE_S3_SECRET_ACCESS_KEY"
      },
      "allowEmpty": ["endpoint"],
      "preferred": true
    }
  ]
}
```

## Adoption

- Confirm that the application keeps its files through `runtime.storage`
  (`@jskit-ai/storage-runtime`, which uploads and avatars use) and reads no
  storage settings of its own; add a project Resource contract when the
  existing application legitimately differs.
- Files already saved under `JSKIT_STORAGE_FS_BASE_PATH` (`data/storage` by
  default) stay there when the driver changes. Copying them into the bucket is
  a data migration, checked before the folder is removed.

## Guidance

- `runtime.storage` from `@jskit-ai/storage-runtime` keeps files in a folder
  on the machine by default (the `fs` driver). With `JSKIT_STORAGE_DRIVER` set
  to `s3` and the `JSKIT_STORAGE_S3_*` settings it keeps them in the bucket.
  The resource binds `JSKIT_STORAGE_DRIVER` as its `driver`, so whatever
  supplies the bucket's settings also selects `s3`; without them the app keeps
  its default storage. Read
  `https://mobily-enterprises.github.io/jskit-ai/guide/app-setup/more-than-one-server#files`
  and the `@jskit-ai/storage-runtime` README.
- `JSKIT_STORAGE_S3_ENDPOINT` stays empty for AWS's own S3 and names the store
  otherwise; `JSKIT_STORAGE_S3_REGION` is `auto` for Cloudflare R2. The
  environment supplies every value; never write one, the secret above all,
  into a file in Git.
- Give the storage a bucket of its own: its keys start at the bucket's root.
  The `s3` driver reads only the first page of a listing, 1,000 objects, so
  the app saves, reads and removes files by key, as JSKIT's own packages do,
  and never lists, clears or reads metadata through it.
- Sanity checks with JSKIT and a bucket: the jskit and bucket pieces' checks
  apply.

## Deslop

- Use `runtime.storage`; do not add a second S3 client, upload path or
  local-folder fallback beside it.
