# Platform Release and Rollback

## Prepare

1. Select the exact commit; ensure the worktree contains no unreviewed generated files.
2. Update `platform-version.yaml` and release notes.
3. Verify all required CI checks pass.
4. Build immutable artifacts:
   - frontend and AI Service container images;
   - worker container image;
   - Edge Agent Linux ARM64 binary/container.
5. Record image digests and binary checksums. Do not deploy mutable `latest` without also recording
   the immutable digest.

## Deploy

Follow `docs/environments.md`: migrations → AI Service → worker/Edge → frontend. At each step,
verify health, authentication rejection, and one successful representative operation.

After the database backup, run migrations from the immutable AI Service image before recreating
the API container:

```bash
docker run --rm --env-file /protected/ai-service.env \
  --entrypoint ./migrate <immutable-ai-service-image>
```

The command exits non-zero on SQL failure or checksum drift. Do not continue the rollout when it
fails. Existing databases without `schema_migrations` require a separately reviewed one-time
baseline through the last verified migration filename. Later files run normally.

Required smoke tests:

- login/refresh and one project-scoped API;
- upload/read one test object;
- worker heartbeat/pull with no job;
- Edge heartbeat and camera status;
- one snapshot/dataset capture when camera functionality changed;
- Event ingestion/history when Event contracts changed.

## Roll back

1. Stop rollout and preserve logs without payloads/secrets.
2. Revert frontend, then Edge/worker, then AI Service to recorded immutable artifacts.
3. Do not run automatic down migrations. Use the release-specific recovery procedure or restore the
   verified backup when schema compatibility was not preserved.
4. Repeat smoke tests and document the incident.

## Tag

After verification:

```bash
git tag -a platform-v0.1.0 -m "TIANYAN 0.1.0"
git push origin platform-v0.1.0
```

Tag creation/push is a release-manager action and is not performed automatically by pull-request
CI.
