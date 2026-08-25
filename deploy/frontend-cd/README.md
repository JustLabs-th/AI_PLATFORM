# Frontend CD

The manual Gitea workflow builds the immutable frontend image on the CI worker, pushes it to the
internal registry, and deploys it to the frontend host through two separate forced-command SSH
keys. Neither key provides an
interactive shell. The production deploy performs a local health check and restores the previous
image automatically when the new container does not become healthy.

Required repository Actions secrets:

- `FRONTEND_REGISTRY_BUILD_SSH_KEY`
- `FRONTEND_DEPLOY_SSH_KEY`
- `FRONTEND_CD_KNOWN_HOSTS`

The first production run replaces the legacy `ai-frontend` container with the Compose-managed
container. The public port remains `3001` and the application port remains `6789`.
