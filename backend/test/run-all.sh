#!/usr/bin/env bash
# Every test, against a scratch database, in one command.
#
#   backend/test/run-all.sh
#
# It starts its own mock API and its own server on a spare port, points
# them at a temporary data directory, runs the unit tests and the
# end-to-end suites, and tears everything down. It never touches the live
# store: the data directory is made fresh and deleted at the end.
#
#   KEEP=1     leave the scratch data directory behind for inspection
#   SOAK=1     include the four-minute soak
set -uo pipefail
cd "$(dirname "$0")/../.."

# THE SUITE RUNS IN A KNOWN ENVIRONMENT, NOT THE HOST'S.
#
# This cost twenty-four days of a stale live site, and the cause was one
# inherited variable. deploy.sh runs this script on the VPS as its test gate,
# with whatever environment the deploy shell carries — and a production server
# carries NODE_ENV=production. The signals fetcher's address guard refuses its
# own test escape hatch when NODE_ENV=production, deliberately and loudly, so
# that an env file copied from staging cannot disable an SSRF guard on a live
# box. That is the right behaviour for the fetcher and it made the suite fail
# on the one machine whose opinion decides whether anything ships.
#
# The symptom was perfect: green here, red there, deploy refused every time,
# and nothing anywhere saying the live site had stopped moving.
#
# A test run is not production. Pinning it says so, rather than depending on
# what the invoking shell happens to hold. Tests that need to check
# production-only behaviour set NODE_ENV themselves, in process, and put it
# back (see hardening.test.mjs).
export NODE_ENV=test

PORT=${PORT:-3391}
MOCK_PORT=${MOCK_PORT:-4191}
DATA=$(mktemp -d)
LOGS=$(mktemp -d)
fail=0
skipped=0

cleanup() {
  [ -n "${SRV:-}" ] && kill "$SRV" 2>/dev/null
  [ -n "${MOCK:-}" ] && kill "$MOCK" 2>/dev/null
  [ "${KEEP:-0}" = "1" ] || rm -rf "$DATA"
  echo "  logs: $LOGS"
}
trap cleanup EXIT

echo "=== unit ==="
for t in clientflow.test delivery-models.test public-claims.test comment-form.test brand-naming.test tendercheck.test positionguard.test bidprogramme.test estimateofrecord.test practitioner.test trendintel.test trendintel-embedded.test agentos.test agentos-controls.test agentos-aggregates.test lock.test approach-brief.test credentials.test ratelimit.test retired-urls.test workingdays.test pricing.test tenderpack.test seo.test editorial.test reach.test deletion.test bidcheck.test controlcheck.test interfacecheck.test challengecheck.test platformwrite.test engines.test preflight.test mobile.test contrast.test after-login.test samplecopy.test l7-properties.test l7-kernel.test l7-engines.test l7-runtime.test architecture.test boundaries.test security.test hardening.test mfa.test autofix.test mock.test indexnow.test deploy.test mail.test backup.test backup-stamp.test vendor-silence.test signals.test contracthunt.test misclassification.test accreditations.test queuenoise.test bid-documents.test render-brief.test bid-documents.test pipeline.test concurrent.test store-kill.test; do
  printf '  %-22s ' "$t"
  if node "backend/test/$t.mjs" > "$LOGS/$t.log" 2>&1; then
    # A SUITE THAT SKIPPED MUST NOT READ AS ONE THAT PASSED. See the note in
    # document-toolchain.mjs: the reason goes to the suite's own log, which is
    # redirected, so without this the summary says "ok" for a suite that ran
    # nothing.
    if grep -q '^SUITE-SKIPPED:' "$LOGS/$t.log" 2>/dev/null; then
      echo "SKIPPED — $(sed -n 's/^SUITE-SKIPPED: //p' "$LOGS/$t.log" | head -1)"
      skipped=$((skipped + 1))
    else
      echo "ok"
    fi
  else echo "FAILED  → $LOGS/$t.log"; fail=1; fi
done

# THE PORTS MUST BE FREE BEFORE ANYTHING BINDS THEM.
#
# Two runs of this suite on one machine fight over 3391 and 4191, and the
# symptom is not a bind error — it is the FIRST run's server and mock dying
# part-way through, because the second run's cleanup kills them. That is what
# four days of "the shared server died" and "the mock died" turned out to be
# on the deploy host, once a repaired cron entry started a scheduled deploy
# alongside a manual one.
#
# deploy.sh now holds an exclusive lock so two deploys cannot overlap. This
# check is the second line, for the case nobody locks: a person running the
# suite by hand while a deploy is in flight. Saying so costs one second and
# saves reading a log that describes a consequence rather than a cause.
for port_in_use in $PORT $MOCK_PORT; do
  if (command -v ss >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -q ":$port_in_use ") ||
     (command -v lsof >/dev/null 2>&1 && lsof -ti tcp:"$port_in_use" >/dev/null 2>&1); then
    echo "REFUSING TO RUN: port $port_in_use is already in use."
    echo "  Another run of this suite, or a deploy, is in flight on this machine."
    echo "  Two runs share these ports and the older one's server and mock get torn"
    echo "  down part-way through, which reads as an unrelated suite failing."
    command -v ss >/dev/null 2>&1 && ss -ltnp 2>/dev/null | grep ":$port_in_use " | sed 's/^/  /'
    exit 1
  fi
done

MOCK_PORT=$MOCK_PORT MOCK_DELAY=${MOCK_DELAY:-200} MOCK_LOG="$LOGS/mock-log.json" node backend/test/mock-anthropic.mjs > "$LOGS/mock.log" 2>&1 &
MOCK=$!
echo '[]' > "$DATA/signals-sources.json"
# The signals fetcher refuses loopback, private and link-local addresses — see
# the SSRF note in backend/lib/signals/fetch.js. The end-to-end tests stand a
# feed server up on 127.0.0.1 and sweep it through the API, so the guard is
# opened for the test server only. It is IGNORED when NODE_ENV=production.
ETABLIX_ALLOW_PRIVATE_FETCH=1 \
ETABLIX_DATA_DIR=$DATA PORT=$PORT SITE_URL=http://localhost:$PORT \
  ETABLIX_SIGNALS_SOURCES="$DATA/signals-sources.json" \
  ANTHROPIC_BASE_URL=http://127.0.0.1:$MOCK_PORT ANTHROPIC_API_KEY=mock-key \
  node backend/server.js > "$LOGS/server.log" 2>&1 &
SRV=$!
for _ in $(seq 1 40); do sleep 0.25; curl -sf "http://localhost:$PORT/api/health" >/dev/null && break; done
curl -sf "http://localhost:$PORT/api/health" >/dev/null || { echo "the server did not come up — $LOGS/server.log"; exit 1; }

echo "=== end to end ==="
SUITES="money.e2e internal-pages.e2e platform.e2e engines.e2e clientflow.e2e enquiry-to-engagement.e2e portal-promises.e2e upload-dedupe.test pipeline.e2e l7.e2e agentos.e2e trendintel.e2e bid.e2e control.e2e interfaces.e2e challenge.e2e retention.e2e draft-shapes.e2e circle.e2e security.e2e seo.e2e canonical.e2e"
[ "${SOAK:-0}" = "1" ] && SUITES="$SUITES soak.e2e"
for t in $SUITES; do
  printf '  %-28s ' "$t"
  # The soak starts and kills servers of its own, so it gets its own
  # scratch directory rather than sharing the one in flight.
  SOAKDIR=""
  [ "$t" = "soak.e2e" ] && SOAKDIR=$(mktemp -d)
  if BASE=http://localhost:$PORT DATA="$DATA" MOCK_LOG="$LOGS/mock-log.json" \
     ETABLIX_SIGNALS_SOURCES="$DATA/signals-sources.json" \
     ETABLIX_DATA_DIR="${SOAKDIR:-$DATA}" node "backend/test/$t.mjs" > "$LOGS/$t.log" 2>&1; then
    # Same rule as the unit loop: a suite that skipped must not print a count
    # it did not earn, or nothing at all, which reads as a pass either way.
    if grep -q '^SUITE-SKIPPED:' "$LOGS/$t.log" 2>/dev/null; then
      echo "SKIPPED — $(sed -n 's/^SUITE-SKIPPED: //p' "$LOGS/$t.log" | head -1)"
      skipped=$((skipped + 1))
    else
      grep -Eo '[0-9]+ (passed|full circles)' "$LOGS/$t.log" | tail -1
    fi
  else
    # THE SHARED SERVER DIES AND EVERY SUITE AFTER IT IS BLAMED.
    #
    # All 22 e2e suites talk to ONE server, started once above. When that
    # process goes, each remaining suite fails with ECONNREFUSED on its own
    # port and this line names the SUITE — so the report reads "seo.e2e
    # FAILED", its log contains nothing but connection errors, and the actual
    # cause sits unread in server.log.
    #
    # That cost four days. On the deploy host the gate refused on
    # pipeline.e2e, then draft-shapes.e2e, then circle.e2e, then
    # run-resume.e2e, then seo.e2e — five different suites, none of which was
    # broken, every one of them simply the one running when the server went.
    # Each time the suite was investigated and the server was not.
    #
    # So the first thing checked on a failure is whether the server is still
    # alive, and if it is not, that is reported INSTEAD of the suite, with the
    # end of its log. A test runner that blames the wrong file sends somebody
    # to read the wrong file.
    if ! kill -0 "$SRV" 2>/dev/null; then
      echo "SERVER DIED — not this suite's fault"
      echo "  the shared server on port $PORT exited during $t, so this suite and every"
      echo "  one after it fails with ECONNREFUSED. The suite is not the problem."
      echo "  ---- last 25 lines of server.log ----"
      tail -25 "$LOGS/server.log" 2>/dev/null | sed 's/^/  /'
      # AN EMPTY LOG IS NOT AN ABSENCE OF EVIDENCE. A process that throws
      # writes a stack; a process that is killed from outside writes nothing.
      # So an empty server.log says the server did not fail, it was stopped —
      # and on a shared host the usual reason is the OOM killer, which logs to
      # the kernel ring buffer and not here.
      if [ ! -s "$LOGS/server.log" ]; then
        echo "  THE LOG IS EMPTY, which means the server did not crash — it was killed."
        echo "  A crash writes a stack trace. Nothing written means the process was"
        echo "  terminated from outside: out of memory, or a signal. Check:"
        echo "    dmesg -T | grep -iE 'killed process|out of memory' | tail -5"
        echo "    free -h   # and whether swap is configured"
      fi
      echo "  ---- full server log: $LOGS/server.log ----"
      fail=1
      break
    fi
    echo "FAILED  → $LOGS/$t.log"; fail=1
  fi
  [ -n "$SOAKDIR" ] && { [ "${KEEP:-0}" = "1" ] || rm -rf "$SOAKDIR"; }
done

# These start servers of their own — one is about what survives a container
# being recreated mid-run, the other about running the same engagement's
# diagnostic more than once — so they run last and on their own ports.
# This one owns its own mock, because it needs the model to run out of room
# on demand and then to do so for ever — two different mock modes.
# Owns its own mock and server: it walks a second pipeline agent end to end
# and needs the mock answering that agent's passes rather than the suite's.
echo "=== delivery parity ==="
printf '  %-28s ' "parity.e2e"
PDATA=$(mktemp -d)
if ETABLIX_DATA_DIR=$PDATA PORT=$((PORT + 20)) MOCK_PORT=$((MOCK_PORT + 20)) \
   ANTHROPIC_API_KEY=mock-key node backend/test/parity.e2e.mjs > "$LOGS/parity.log" 2>&1; then
  grep -Eo '[0-9]+ passed' "$LOGS/parity.log" | tail -1
else
  echo "FAILED  → $LOGS/parity.log"; fail=1
fi
[ "${KEEP:-0}" = "1" ] || rm -rf "$PDATA"

echo "=== truncation ==="
printf '  %-28s ' "truncation.e2e"
TRDATA=$(mktemp -d)
if ETABLIX_DATA_DIR=$TRDATA PORT=$((PORT + 10)) MOCK_PORT=$((MOCK_PORT + 10)) \
   ANTHROPIC_API_KEY=mock-key node backend/test/truncation.e2e.mjs > "$LOGS/truncation.log" 2>&1; then
  grep -Eo '[0-9]+ passed' "$LOGS/truncation.log" | tail -1
else
  echo "FAILED  → $LOGS/truncation.log"; fail=1
fi
[ "${KEEP:-0}" = "1" ] || rm -rf "$TRDATA"

# THE SHARED MOCK HAS TO SURVIVE THE WHOLE RUN, AND NOTHING CHECKED THAT.
#
# rerun.e2e and run-resume.e2e are the only two phases that still point at the
# mock started at the top; parity and truncation start their own. So those two
# run last, against a process that by then has served 22 suites — and when it
# had gone they failed with "the mock model is not answering, start it first",
# a message written for somebody who forgot to start it. It had been started.
#
# Same defect as the shared server, in a second process, found the same way
# and four days later. So the mock is checked too, by name, before the two
# phases that need it — and its log is printed, because the reason it died is
# in there and nothing was reading it.
mock_alive() {
  if kill -0 "$MOCK" 2>/dev/null; then return 0; fi
  echo "MOCK DIED — not this suite's fault"
  echo "  the shared mock model on port $MOCK_PORT exited earlier in this run, so this"
  echo "  phase cannot reach it. Its own message says to start the mock; it WAS started."
  echo "  ---- last 25 lines of mock.log ----"
  tail -25 "$LOGS/mock.log" 2>/dev/null | sed 's/^/  /'
  # A STARTUP LINE IS NOT EVIDENCE OF A DEATH. The mock logs one line when it
  # binds, so the log is never empty and "is it empty" answers nothing. What
  # matters is whether it recorded a fault before it went.
  if ! grep -qiE "exception|rejection|error|throw" "$LOGS/mock.log" 2>/dev/null; then
    echo "  NO FAULT WAS LOGGED — the mock did not throw, it was killed from outside."
    echo "  It now survives its own exceptions and logs them loudly, so a silent exit"
    echo "  means a signal: another process, a cleanup, or the OOM killer."
  fi
  echo "  ---- full mock log: $LOGS/mock.log ----"
  fail=1
  return 1
}

echo "=== re-run ==="
printf '  %-28s ' "rerun.e2e"
if ! mock_alive; then echo; else
RUDATA=$(mktemp -d)
if ETABLIX_DATA_DIR=$RUDATA PORT=$((PORT + 8)) ANTHROPIC_BASE_URL=http://127.0.0.1:$MOCK_PORT \
   ANTHROPIC_API_KEY=mock-key node backend/test/rerun.e2e.mjs > "$LOGS/rerun.log" 2>&1; then
  grep -Eo '[0-9]+ passed' "$LOGS/rerun.log" | tail -1
else
  echo "FAILED  → $LOGS/rerun.log"; fail=1
fi
  [ "${KEEP:-0}" = "1" ] || rm -rf "$RUDATA"
fi

echo "=== interruption ==="
printf '  %-28s ' "run-resume.e2e"
if ! mock_alive; then echo; else
RRDATA=$(mktemp -d)
if ETABLIX_DATA_DIR=$RRDATA PORT=$((PORT + 6)) ANTHROPIC_BASE_URL=http://127.0.0.1:$MOCK_PORT \
   ANTHROPIC_API_KEY=mock-key node backend/test/run-resume.e2e.mjs > "$LOGS/run-resume.log" 2>&1; then
  grep -Eo '[0-9]+ passed' "$LOGS/run-resume.log" | tail -1
else
  echo "FAILED  → $LOGS/run-resume.log"; fail=1
fi
  [ "${KEEP:-0}" = "1" ] || rm -rf "$RRDATA"
fi

echo
if [ "${skipped:-0}" -gt 0 ]; then
  echo "=== ${skipped} suite(s) SKIPPED on this machine — see the SKIPPED lines above ==="
  echo "    Skipped is not passed. Whatever they cover is unverified here."
fi
[ $fail -eq 0 ] && echo "=== everything passed ===" || echo "=== there are failures above ==="
exit $fail
