# Asset Documents

Attach files (invoices, warranties, manuals) to an asset, powering the Documents
tab (drag-and-drop upload) on the asset detail page.

## Entity — `AssetDocument`

`id`, `asset` (ManyToOne), `name`, `fileKey` (storage key), `mimeType`,
`sizeBytes`, `uploadedBy` (User), `createdAt`.

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `POST`   | `/api/assets/:id/documents` | Multipart upload (`file` field, optional `name`) |
| `GET`    | `/api/assets/:id/documents` | List documents for an asset |
| `GET`    | `/api/assets/:id/documents/:docId/download` | Download a document |
| `DELETE` | `/api/assets/:id/documents/:docId` | Delete a document |

Files are stored through the shared `StorageService`, and only the metadata is
kept in the database.

`STORAGE_DRIVER` selects `local` (the default) or `s3`. Local storage uses
`STORAGE_ROOT` (default `./uploads`); Docker Compose persists it in the
`backend_uploads` named volume. Local storage is suitable for a single
application instance only: replicas do not share files unless they mount the
same shared filesystem. Use S3-compatible storage for multi-replica deployments.

For S3, set `STORAGE_DRIVER=s3` and `STORAGE_BUCKET`. Optional settings are
`STORAGE_REGION` (default `us-east-1`), `STORAGE_ENDPOINT` (for S3-compatible
services), `STORAGE_FORCE_PATH_STYLE=true` (for services such as MinIO),
`STORAGE_ACCESS_KEY_ID`, and `STORAGE_SECRET_ACCESS_KEY`. When explicit
credentials are omitted, the AWS SDK's default credential provider chain is
used.
