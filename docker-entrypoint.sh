#!/bin/sh
set -e
# Apply pending database migrations before starting the web server (Prisma takes an advisory
# lock, so concurrent starts are safe). Set SKIP_MIGRATIONS=1 for the worker or read replicas.
if [ "$1" = "node" ] && [ "$2" = "server.js" ] && [ -z "$SKIP_MIGRATIONS" ]; then
  prisma migrate deploy --schema prisma/postgres/schema.prisma
fi
exec "$@"
