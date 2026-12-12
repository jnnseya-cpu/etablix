# Node 22, because the store uses node:sqlite from the standard library —
# a real transactional database with no dependency to install and no server
# to host. See backend/lib/store.js.
#
# THE TAG FLOATS ON PURPOSE, AND THE BUILD MUST PULL FOR THAT TO MEAN ANYTHING.
# node:22-alpine tracks the newest 22.x, so a security release reaches this
# image without anybody editing this line — but only if the build fetches the
# tag again. `docker build` on its own reuses the cached base layer, which is
# how this container was still running 22.22.2 the day after Node shipped
# 22.23.4 to fix an out-of-bounds write in the Brotli decoder that can lead to
# remote code execution (CVE-2026-111497). That one matters here specifically:
# the signals watcher fetches fifteen external sites, and Node's fetch asks
# for Brotli by default, so the decoder sees data this business does not
# control. deploy.sh and staging.sh therefore build with --pull.
FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY backend ./backend
COPY frontend ./frontend
COPY shared ./shared
# content/ IS NOT OPTIONAL, and leaving it out did not degrade the blog — it
# stopped the server booting. backend/lib/blog.js reads content/blog at
# startup, so the container died with ENOENT on scandir before it bound a
# port. The Render route never showed it: that build runs npm ci against the
# whole repository checkout, so the directory was always there. The container
# route, which is the documented Docker and VPS path, could not start at all.
COPY content ./content
# The build stamp, so /api/health can say which commit is live. Optional: the
# application falls back to the BUILD_COMMIT environment variable.
COPY BUILD_COMMIT ./BUILD_COMMIT

# Persistent state (the SQLite database + uploaded documents) lives here — mount a
# volume over /app/backend/data in production.
VOLUME ["/app/backend/data"]

ENV NODE_ENV=production
EXPOSE 3000

# NOT ROOT. The image ran as uid 0 because nothing said otherwise, which is
# the default and is wrong: this process parses PDFs, spreadsheets and Word
# files that arrive from public forms, and fetches twenty-five external sites.
# Those are the two places where somebody else's data meets a parser, and the
# whole value of a container boundary is that getting code to run inside one
# is not the same as owning it. As root it very nearly is — every file in the
# image is writable, including the application's own source and the mounted
# data volume.
#
# node:22-alpine already ships an unprivileged `node` user (uid 1000). The
# data directory is chowned to it because the volume is mounted over that
# path and the process has to be able to write the database into it. An
# existing deployment whose volume is owned by root needs one command once:
#   docker run --rm -v etablix-data:/d alpine chown -R 1000:1000 /d
RUN mkdir -p /app/backend/data && chown -R node:node /app
USER node

CMD ["node", "backend/server.js"]
