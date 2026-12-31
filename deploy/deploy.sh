#!/bin/bash
# Deploy ETABLIX, without being able to take the site down.
#
# The old script stopped the running container, started the new one, and
# health-checked it AFTERWARDS — printing a warning if it failed. A broken
# build therefore replaced a working one with nothing to stop it, and there
# was no way back.
#
# Now:
#   1. never touch a container with work in flight
#   2. build and tag the image with the commit
#   3. start the new container on a spare name and health-check it BEFORE
#      anything is switched
#   4. only if it answers do we swap — and the previous image is kept and
#      recorded, so ./rollback.sh is one command
#
# Run: ./deploy.sh [ref]     (default: the tracked branch)

set -euo pipefail
[ -f /etc/default/etablix ] && . /etc/default/etablix

REPO=${ETABLIX_REPO:-/opt/etablix}
BRANCH=${ETABLIX_BRANCH:-claude/construction-marketing-website-ndn7cx}
LOG=${ETABLIX_LOG:-/var/log/etablix-deploy.log}
NAME=etablix
NET=${ETABLIX_NET:-app_default}
ENVFILE=${ETABLIX_ENVFILE:-/opt/etablix/etablix.env}
VOLUME=${ETABLIX_VOLUME:-etablix-data}
GRACE=${ETABLIX_STOP_GRACE:-30}

say() { echo "[$(date -Is)] $*" | tee -a "$LOG"; }

# ---- 0a. ONE DEPLOY AT A TIME, WHOEVER STARTED IT --------------------------
#
# THE GATE HAS BEEN RACING ITSELF SINCE THE CRON ENTRY WAS REPAIRED.
#
# cron runs `flock -n /run/etablix-deploy.lock autodeploy.sh`, so cron cannot
# overlap cron. Nothing stopped a person running this script directly at the
# same time, and from 31 December both happened every five minutes.
#
# Two runs of this script do `git reset --hard` on the same checkout and both
# bind PORT 3391 and MOCK_PORT 4191. The second to arrive cannot bind, and
# whichever finishes first tears down the other's server and mock. From inside
# a run that looks exactly like what was investigated for four days: the
# shared server dying mid-suite, then the shared mock dying mid-suite, landing
# on a different suite each time depending on where the collision fell.
#
# A SECOND LOCK FILE, DELIBERATELY, not the one cron holds. If this took the
# same lock, the cron wrapper would already be holding it and every scheduled
# deploy would refuse itself. This one serialises the WORK; that one serialises
# the SCHEDULE, and they nest.
#
# Refusing is `exit 0`, not an error. A deploy that does not run because an
# identical one is already running has not failed, and a cron job that emails
# a failure every five minutes is a cron job somebody turns off.
# NOT `exec flock`, WHICH SWALLOWS ITS OWN REFUSAL. exec replaces this shell,
# so a line after it never runs and a blocked second deploy exits silently
# with status 1 — indistinguishable from a deploy that genuinely failed. The
# first version of this guard did exactly that and was caught by running two
# copies at once rather than by reading it.
#
# -E 75 makes "the lock was held" its own exit code, so it cannot be confused
# with any refusal deploy.sh itself returns.
EXCL=${ETABLIX_EXCLUSIVE_LOCK:-/run/etablix-deploy-exclusive.lock}
if [ -z "${ETABLIX_DEPLOY_HOLDS_LOCK:-}" ] && command -v flock >/dev/null 2>&1; then
  export ETABLIX_DEPLOY_HOLDS_LOCK=1
  # `cmd; rc=$?` IS WRONG UNDER set -e, WHICH THIS SCRIPT USES.
  #
  # set -euo pipefail is on at the top. A bare `flock ...` that returns 75
  # aborts the script THERE, before rc is ever read — so a deploy blocked by
  # the lock exited silently with status 75 and printed nothing at all. On the
  # host that looked like deploy.sh doing nothing and returning instantly.
  #
  # Second time this guard has been broken by the same kind of mistake: the
  # first version used `exec flock`, which made the refusal unreachable. Both
  # were caught by running it, neither by reading it. `|| rc=$?` keeps the
  # failure inside a compound command, which is where set -e leaves it alone.
  rc=0
  flock -n -E 75 "$EXCL" "$0" "$@" || rc=$?
  if [ "$rc" -eq 75 ]; then
    echo "[$(date -Is)] another deploy is already running (holds $EXCL) — nothing to do." | tee -a "$LOG"
    exit 0
  fi
  exit "$rc"
fi

# ---- 0. the pause switch and the session secret ----------------------------
PAUSE=${ETABLIX_PAUSE_FILE:-/var/lib/etablix/pause-deploy}
if [ -f "$PAUSE" ]; then
  say "paused by $PAUSE — nothing deployed. Remove the file to resume."
  exit 0
fi
# Without a fixed token secret every restart signs new sessions with a new
# key, so a deploy silently signs everybody out mid-task. Worth one line here
# rather than an afternoon wondering why.
if ! grep -qE '^ETABLIX_TOKEN_SECRET=.+' "$ENVFILE" 2>/dev/null; then
  say "WARNING: ETABLIX_TOKEN_SECRET is not set in $ENVFILE — this deploy will sign everyone out. Set it: openssl rand -hex 32"
fi

cd "$REPO"
git fetch origin "$BRANCH" --quiet
TARGET=$(git rev-parse "origin/${1:-$BRANCH}")

# ---- 0b. is the RUNNING CONTAINER already on that commit? -------------------
#
# THIS USED TO COMPARE THE WORKING COPY, AND THAT IS A TRAP THAT CLOSES.
#
#     LOCAL=$(git rev-parse HEAD)
#     if [ "$LOCAL" = "$TARGET" ]; then exit 0; fi
#
# Step 1 below does `git reset --hard "$TARGET"` BEFORE the build. So any run
# that got that far and then stopped — a failed build, a candidate that would
# not answer, an interrupted deploy, or simply somebody running `git pull` in
# this directory — left the working copy on the new commit while the live
# container stayed on the old one.
#
# From that moment the check above is permanently true. Every tick exits 0
# immediately, having done nothing, and the site never moves again. It does
# not warn, because from its own point of view there is nothing to do.
#
# That is exactly what happened here: the container served a commit from
# 10 September while this checkout sat 36 commits ahead of it, and the
# five-minute cron dutifully did nothing, silently, for a day and a half.
#
# The right reference is what is ACTUALLY SERVING, which the application
# reports at /api/health. That is also what autodeploy.sh has always claimed
# this check does. It does it now.
RUNNING=$(docker exec "$NAME" wget -qO- http://localhost:3000/api/health 2>/dev/null \
  | grep -o '"build":"[^"]*"' | cut -d'"' -f4 || true)
TARGET_SHORT=$(git rev-parse --short=12 "$TARGET")

if [ -z "$RUNNING" ]; then
  # Nothing is serving, or it cannot be reached. Deploy rather than assume.
  say "no running container answered — deploying $TARGET_SHORT"
elif [ "$RUNNING" = "$TARGET_SHORT" ] && [ "${FORCE:-0}" != "1" ]; then
  exit 0
else
  say "live is on $RUNNING, target is $TARGET_SHORT — deploying"
fi

# ---- 1. never interrupt work in flight -------------------------------------
#
# CALLED TWICE, AND THE SECOND CALL IS THE ONE THAT MATTERS. Checking once here
# and then swapping minutes later protects nothing: the gap between the check
# and the swap is the whole exposure, and the build, the npm install and the
# candidate health check already spend several minutes inside it. The test gate
# at step 1b spends several more. So the question is asked again immediately
# before the container is stopped, when the answer is still true.
wait_for_idle() {
  WAITED=0
  while true; do
    BUSY=$(docker exec "$NAME" wget -qO- http://localhost:3000/api/health 2>/dev/null | grep -o '"busy":true' || true)
    [ -z "$BUSY" ] && break
    if [ "$WAITED" -ge "${ETABLIX_BUSY_MAX:-14400}" ]; then
      say "a run has been going for ${WAITED}s — deploying anyway"; break
    fi
    say "an agent run is in progress — deferring"; sleep 60; WAITED=$((WAITED + 60))
  done
}
wait_for_idle

say "deploying $TARGET (live was ${RUNNING:-nothing})"
git reset --hard "$TARGET"
SHORT=$(git rev-parse --short=12 HEAD)
echo "$SHORT" > BUILD_COMMIT

# ---- 1b. THE TEST GATE: a failing suite never reaches live ------------------
#
# This was the last hole in "nothing silently changes". Every protection below
# this line asks whether the build RUNS. None of them asked whether it is
# CORRECT. A commit that deleted a guard, softened a brief, broke a notice
# period or dropped a statutory duty-holder built cleanly, answered
# /api/health, swapped in, and served.
#
# So the suite runs here, on the checkout that was just reset to $TARGET — the
# exact commit about to be built — and a failure exits before `docker build`.
# The live container has not been touched at that point; it has not even been
# read. Nothing to roll back, because nothing moved.
#
# WHY ON THE HOST AND NOT IN THE IMAGE. The image is correct for serving and
# wrong for testing. `.dockerignore` strips deploy/, *.md, business/ and brand/
# from the build context, so deploy.test, practitioner.test, brand-naming.test,
# public-claims.test and vendor-silence.test — the tests that read the
# documents rather than the code — cannot see their inputs inside it. And
# node:22-alpine has no bash, which run-all.sh needs for `set -o pipefail`
# (dash refuses it; that is checked, not assumed). Adding bash and four more
# COPY lines to the production image to make its tests runnable is how a
# production image stops being one.
#
# Node 22 on the host is already a prerequisite of this deployment — see
# deploy/README.md line 40 and GO-LIVE-RUNBOOK.md, both of which apt-install it
# — so the gate asks for nothing new. It is NOT guarded by `command -v node`
# the way announce() is. announce() notifies search engines and is allowed to
# be absent; a gate that skips itself when it cannot run is not a gate, it is a
# comment. If the tooling is missing it REFUSES, and says what to install.
#
#   ETABLIX_TEST_GATE=0     deploy without it, deliberately and on the record
#
# The suite takes several minutes. That is the point: it costs one build's wait
# to find out, and cron holds a flock so a slow run skips a tick rather than
# stacking up. It binds its own ports and makes its own scratch data directory
# with mktemp, so it cannot see or touch the live store.
TEST_GATE=${ETABLIX_TEST_GATE:-1}
GATE_LOG=${ETABLIX_TEST_LOG:-/var/log/etablix-test-gate.log}

if [ "$TEST_GATE" != "1" ]; then
  say "TEST GATE OFF (ETABLIX_TEST_GATE=0) — deploying $SHORT unverified"
else
  if ! command -v bash >/dev/null 2>&1; then
    say "REFUSING TO DEPLOY: no bash on this host. run-all.sh needs it for 'set -o pipefail'. Install it, or set ETABLIX_TEST_GATE=0 to deploy unverified. Live untouched."
    exit 1
  fi
  if ! command -v node >/dev/null 2>&1; then
    say "REFUSING TO DEPLOY: no node on this host, so the suite cannot run. Install Node 22 (deploy/README.md line 40), or set ETABLIX_TEST_GATE=0 to deploy unverified. Live untouched."
    exit 1
  fi
  NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
  if [ "$NODE_MAJOR" -lt 22 ]; then
    say "REFUSING TO DEPLOY: node $(node -v) on this host; the store uses node:sqlite and needs 22 or later. Live untouched."
    exit 1
  fi
  # The suite imports express and the SDK through ESM, which does not honour
  # NODE_PATH, so the modules have to be beside the code rather than borrowed.
  if [ ! -d node_modules ] || [ package-lock.json -nt node_modules ]; then
    say "installing test dependencies"
    if ! npm ci --omit=dev >>"$GATE_LOG" 2>&1; then
      say "REFUSING TO DEPLOY: npm ci failed — see $GATE_LOG. Live untouched."
      exit 1
    fi
  fi
  say "running the full suite against $SHORT before building"
    # A NEW ADVISORY IS A FAILING BUILD, NOT A NOTE IN A REPORT NOBODY READS.
  # Ten advisories sat in this tree until somebody looked. `npm audit` needs
  # the registry, so an unreachable one is reported and does not block —
  # refusing to deploy because a host is offline would be its own outage. A
  # reachable registry that finds a high or critical advisory stops the deploy.
  if npm audit --omit=dev --audit-level=high >>"$LOG" 2>&1; then
    say "dependency audit clean (nothing high or critical)"
  elif ! npm ping >/dev/null 2>&1; then
    say "WARNING: the npm registry is unreachable, so dependencies were NOT audited for this deploy"
  else
    say "REFUSING TO DEPLOY: npm audit reports a high or critical advisory. See $LOG. Fix it, or pin it in the overrides block of package.json. Live untouched."
    exit 1
  fi

if bash backend/test/run-all.sh >"$GATE_LOG" 2>&1; then
    say "suite passed on $SHORT — building"
  else
    say "REFUSING TO DEPLOY: the suite FAILED on $SHORT. Nothing was built and the live container has not been touched. Failures:"
    grep -E 'FAILED' "$GATE_LOG" | sed 's/^/    /' | tee -a "$LOG"
    # WHY IT FAILED, NOT ONLY WHICH SUITE DID.
    #
    # This printed the failing names and a path, which is enough when you are
    # sitting at the machine and useless when you are not. The suite is green
    # on one box and red on another far more often than it is simply broken —
    # a missing global module, a different Node, an inherited variable — and
    # the difference is always in the tail of the suite's own log. Reading it
    # meant a second SSH session and four more commands, on a phone, while a
    # deploy sat refused.
    #
    # So the refusal carries the evidence. The last lines of each failing
    # suite, inline, where the person who has just been told no is already
    # looking.
    grep -E 'FAILED' "$GATE_LOG" | awk '{ print $NF }' | sort -u | while read -r failed_log; do
      [ -f "$failed_log" ] || continue
      say "---- last ${ETABLIX_FAIL_LINES:-20} lines of $(basename "$failed_log") ----"
      tail -n "${ETABLIX_FAIL_LINES:-20}" "$failed_log" | sed 's/^/    /' | tee -a "$LOG"
    done
    # AND WHEN NOTHING MATCHED "FAILED", WHICH IS THE CASE THIS BLOCK MISSED.
    #
    # Every line above keys off `grep FAILED`. run-all.sh can exit non-zero
    # WITHOUT printing that word — its "the server did not come up" guard does
    # exactly that, and so does any abort before the suite loop starts. The
    # refusal then printed "Failures:" followed by nothing at all, and the
    # per-log tail loop ran zero times.
    #
    # That happened on 31 December and cost another round trip: a refusal
    # whose stated reason was an empty list, from the block whose own comment
    # says it carries the evidence. The evidence was in the gate log the whole
    # time, four lines further down, behind a path nobody could reach from a
    # phone.
    if ! grep -qE 'FAILED' "$GATE_LOG"; then
      say "NO SUITE REPORTED A FAILURE, so the run aborted before or between suites."
      say "---- last 30 lines of the gate log, which is where the reason is ----"
      tail -30 "$GATE_LOG" | sed 's/^/    /' | tee -a "$LOG"
    fi
    say "full output: $GATE_LOG"
    exit 1
  fi
fi

# ---- 2. build, tagged with the commit --------------------------------------
docker build --pull --build-arg BUILD_COMMIT="$SHORT" -t "etablix:$SHORT" -t etablix:candidate . >>"$LOG" 2>&1
PREV_IMAGE=$(docker inspect --format '{{.Image}}' "$NAME" 2>/dev/null || echo "")

# ---- container hardening, applied to both the candidate and the live run ---
#
# The image stopped running as root; these are the rest of the boundary, and
# they are flags rather than anything in the application because that is where
# they live. Each one closes a step an attacker takes AFTER getting code to run
# inside the container, which is the scenario the boundary exists for — this
# process parses PDFs, spreadsheets and Word files arriving from public forms
# and reads twenty-five external sites.
#
#   --read-only              the image's own files cannot be rewritten, so a
#                            write primitive cannot backdoor the application.
#                            The data volume is mounted separately and stays
#                            writable, which is the only thing that needs to be.
#   --tmpfs /tmp             because --read-only leaves nowhere to write, and
#                            Node wants a temp directory. noexec, so nothing
#                            dropped there can be run.
#   --cap-drop ALL           a web server needs no Linux capability at all. It
#                            binds 3000, not 80.
#   --security-opt           no-new-privileges stops any setuid binary in the
#     no-new-privileges      image being used to regain what --cap-drop removed.
#   --pids-limit             a fork bomb in a parser cannot take the host down
#                            with it.
#   -m / --memory-swap       a decompression bomb or a runaway parse is bounded
#                            by the container rather than by the host's OOM
#                            killer choosing a victim for us.
#
# WHY --read-only DOES NOT BREAK THE DATABASE. The root filesystem becomes
# read-only; volumes do not. The Dockerfile declares
# VOLUME ["/app/backend/data"], so the live run's -v mount and the candidate's
# automatic anonymous volume are both still writable — which is the only place
# this application writes.
#
# NOT EXERCISED HERE, AND SAYING SO MATTERS. There is no Docker daemon in the
# environment these flags were written in, so they are reasoned from the
# documentation rather than run. What makes that acceptable is the order they
# are applied in: the CANDIDATE gets them first and has to report healthy on
# its own commit before step 4 touches the live container. If one of these
# flags stops the application starting, the deploy refuses and live is
# untouched — the failure is a blocked deploy, not an outage.
#
#   ETABLIX_MEMORY=512m     a host with less to spare
#   ETABLIX_HARDENING=0     deploy without them, deliberately and on the record
if [ "${ETABLIX_HARDENING:-1}" = "0" ]; then
  HARDENING=""
  say "CONTAINER HARDENING OFF (ETABLIX_HARDENING=0) — running $SHORT writable, with capabilities and no limits"
else
  HARDENING="--read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m
    --cap-drop ALL --security-opt no-new-privileges
    --pids-limit 512 -m ${ETABLIX_MEMORY:-1g} --memory-swap ${ETABLIX_MEMORY:-1g}"
fi

# ---- 3. prove the new build answers BEFORE switching -----------------------
docker rm -f etablix-candidate >/dev/null 2>&1 || true
docker run -d --name etablix-candidate --network "$NET" $HARDENING \
  -e BUILD_COMMIT="$SHORT" -e ETABLIX_CANDIDATE=1 \
  --env-file "$ENVFILE" etablix:candidate >>"$LOG" 2>&1

OK=0
for i in $(seq 1 30); do
  sleep 2
  BODY=$(docker exec etablix-candidate wget -qO- http://localhost:3000/api/health 2>/dev/null || true)
  case "$BODY" in *'"ok":true'*) case "$BODY" in *"$SHORT"*) OK=1; break;; esac;; esac
done
docker rm -f etablix-candidate >/dev/null 2>&1 || true

if [ "$OK" != "1" ]; then
  say "REFUSING TO DEPLOY: the new build did not report healthy on $SHORT. The live container has not been touched."
  exit 1
fi
say "candidate $SHORT healthy — switching"

# ---- 4. switch, keeping the way back ---------------------------------------
#
# Ask again. Everything between step 1 and here took minutes, and a run that
# started in that time is a run this swap would destroy.
wait_for_idle
[ -n "$PREV_IMAGE" ] && echo "$PREV_IMAGE" > /var/lib/etablix-previous-image
docker stop -t "$GRACE" "$NAME" >>"$LOG" 2>&1 || true    # -t: let it shut down gracefully
docker rm "$NAME" >>"$LOG" 2>&1 || true
docker run -d --name "$NAME" --restart unless-stopped --network "$NET" $HARDENING \
  -e BUILD_COMMIT="$SHORT" --env-file "$ENVFILE" \
  -v "$VOLUME:/app/backend/data" "etablix:$SHORT" >>"$LOG" 2>&1

# ---- 5. tell the search engines that will listen ---------------------------
#
# Best effort, and it can never fail a deploy. Google retired its sitemap ping
# in 2023 and only accepts an authenticated submission through Search Console,
# so this reaches Bing, Yandex, Seznam and Naver — which is the half that needs
# no human, and Bing's index feeds several of the AI answer engines.
#
# --no-build because the deployed artifact is what was committed: a deploy
# script that rewrites files in the checkout it just pulled is one that will
# eventually deploy something nobody wrote. The audit still runs and still
# refuses to submit a site with a broken link in it.
announce() {
  if command -v node >/dev/null 2>&1; then
    (cd "$REPO" && node backend/tools/publish.mjs --no-build >>"$LOG" 2>&1) \
      && say "search engines notified" \
      || say "search engines NOT notified — see $LOG (the deploy itself is fine)"
  fi
}

# ---------------------------------------------------------------------------
# HEALTHY IS NOT THE SAME AS CORRECT.
#
# /api/health answers ok:true as long as the process is up. It says nothing
# about whether the runtime carries this month's security fixes, whether the
# seeded demo administrator is still in the database, or whether a withdrawn
# article is answering 404 to every crawler that asks. Each of those has been
# true of a container that reported healthy.
#
# So a deploy runs the launch checks and says so. It does NOT roll back on a
# failure — these are findings about configuration and data, not about the
# build, and reverting to the previous image fixes none of them. The deploy
# succeeded; something still needs a person, and the point is that it is said
# out loud at the moment somebody is watching rather than six weeks later.
# ---------------------------------------------------------------------------
launch_checks() {
  if docker exec "$NAME" node backend/tools/launch-checks.mjs --quiet \
       2>&1 | grep -vE "ExperimentalWarning|trace-warnings" | tee -a "$LOG"; then
    say "launch checks pass"
  else
    say "LAUNCH CHECKS FAILED — the deploy is fine, the items above are not. See $LOG"
  fi
}

for i in $(seq 1 30); do
  sleep 2
  BODY=$(docker exec "$NAME" wget -qO- http://localhost:3000/api/health 2>/dev/null || true)
  case "$BODY" in *'"ok":true'*) say "deployed $SHORT"; announce; launch_checks; exit 0;; esac
done
say "DEPLOYED BUT NOT ANSWERING — run ./rollback.sh"
exit 1
