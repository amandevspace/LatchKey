#!/usr/bin/env bash
# End-to-end smoke test of the real stack through the web origin: API + Next.js (production build) + preview origin + PostgreSQL.
# Prerequisites: `npm ci`, a PostgreSQL 17 admin URL, and the web app built WITH the API address baked in:
#   API_INTERNAL_URL=http://localhost:4700 PREVIEW_ORIGIN=http://localhost:4701 NEXT_PUBLIC_APP_URL=http://localhost:3000 npm run build -w apps/web
# Usage: SMOKE_PG_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres scripts/smoke-stack.sh
# It exits non-zero if any check fails and prints a PASS/FAIL line per check.
set -u
cd "$(dirname "$0")/.."
ADMIN_URL="${SMOKE_PG_ADMIN_URL:-postgres://postgres@localhost:5432/postgres}"; DB=lk_smoke_$$; FAILS=0
ok(){ if [ "$2" = "$3" ]; then echo "PASS  $1"; else echo "FAIL  $1 (got '$2', expected '$3')"; FAILS=$((FAILS+1)); fi; }
atleast(){ if [ "${2:-0}" -ge "$3" ] 2>/dev/null; then echo "PASS  $1"; else echo "FAIL  $1 (got '$2', expected >= $3)"; FAILS=$((FAILS+1)); fi; }
node -e "const {Client}=require('./apps/api/node_modules/pg');(async()=>{const c=new Client({connectionString:process.argv[1]});await c.connect();await c.query('create database $DB');await c.end()})()" "$ADMIN_URL" 2>/dev/null || node -e "const {Client}=require('pg');(async()=>{const c=new Client({connectionString:process.argv[1]});await c.connect();await c.query('create database $DB');await c.end()})()" "$ADMIN_URL" || exit 2
ZIP=$(mktemp --suffix=.zip); STORE=$(mktemp -d)
python3 - "$ZIP" <<'PY'
import zipfile,json,os,sys
z=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_STORED)
z.writestr('manifest.json',json.dumps({"name":"Smoke","version":"1.0.0","resourceType":"component","framework":"nextjs","styling":"tailwind","language":"typescript"}))
for n,c in (("README.md","# Smoke"),("LICENSE.md","License terms"),("THIRD_PARTY_ASSETS.md","None")): z.writestr(n,c)
z.writestr('data.bin',os.urandom(20*1024*1024)); z.close()   # 20 MB: larger than Next.js's default 10 MB proxy limit
PY
ADMIN_PASS="a-very-long-admin-pass"; DBURL=$(python3 -c "import sys,urllib.parse as u;p=u.urlparse(sys.argv[1]);print(p._replace(path='/$DB').geturl())" "$ADMIN_URL")
( cd apps/api && DATABASE_URL="$DBURL" NODE_ENV=development PORT=4700 PREVIEW_PORT=4701 PREVIEW_ORIGIN=http://localhost:4701 APP_URL=http://localhost:3000 TRUST_PROXY=1 STORAGE_LOCAL_DIR="$STORE" ADMIN_EMAIL=boss@example.com ADMIN_PASSWORD=$ADMIN_PASS MIGRATIONS_DIR=../migrations AUTO_MIGRATE=true LOG_LEVEL=warn exec node --import tsx src/server.ts > /tmp/smoke-api.log 2>&1 ) & API=$!
( cd apps/web && API_INTERNAL_URL=http://localhost:4700 PREVIEW_ORIGIN=http://localhost:4701 NEXT_PUBLIC_APP_URL=http://localhost:3000 NODE_ENV=production exec npx next start -p 3000 > /tmp/smoke-web.log 2>&1 ) & WEB=$!
cleanup(){ kill $WEB $API 2>/dev/null; sleep 1; node -e "const {Client}=require('./apps/api/node_modules/pg');(async()=>{const c=new Client({connectionString:process.argv[1]});await c.connect();await c.query('drop database if exists $DB with (force)');await c.end()})()" "$ADMIN_URL" 2>/dev/null; rm -rf "$ZIP" "$STORE"; }
trap cleanup EXIT
for i in $(seq 1 80); do curl -s localhost:4700/api/health >/dev/null && curl -s localhost:3000/ >/dev/null && break; sleep 0.5; done
W=http://localhost:3000; O='Origin: http://localhost:3000'; J='Content-Type: application/json'; AJ=$(mktemp); UJ=$(mktemp)
code(){ curl -s -o /dev/null -w '%{http_code}' "$@"; }
jq_(){ python3 -c "import sys,json;d=json.load(sys.stdin);print(eval(sys.argv[1]))" "$1"; }
ok "API health" "$(curl -s localhost:4700/api/health)" '{"status":"ok"}'
for p in / /resources /pricing /terms /privacy /login /signup /forgot-password /robots.txt /sitemap.xml; do ok "public page $p" "$(code $W$p)" 200; done
ok "dev layout page hidden in production" "$(code $W/dev/components)" 404; ok "unknown resource" "$(code $W/resources/nope)" 404
atleast "empty-catalog state shown" "$(curl -s $W/ | grep -c 'No resources published yet')" 1
ok "sitemap lists only static pages" "$(curl -s $W/sitemap.xml | grep -o '<loc>' | wc -l | tr -d ' ')" 3
ok "guest /admin redirects to login" "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' $W/admin)" "307 http://localhost:3000/login?next=/admin"
ok "admin login through the proxy" "$(curl -s -c $AJ -H "$J" -H "$O" -d "{\"email\":\"boss@example.com\",\"password\":\"$ADMIN_PASS\"}" $W/api/auth/login | jq_ "d['user']['role']")" admin
atleast "admin dashboard renders" "$(curl -s -b $AJ $W/admin | grep -c 'Live counts from the database')" 1
ok "user signup" "$(curl -s -c $UJ -H "$J" -H "$O" -d '{"name":"Ann","email":"ann@example.com","password":"password123"}' $W/api/auth/signup | jq_ "d['user']['role']")" user
atleast "non-admin sees 'Administrators only'" "$(curl -s -b $UJ $W/admin | grep -c 'Administrators only')" 1
ok "non-admin admin API is 403" "$(code -b $UJ -H "$O" $W/api/admin/dashboard)" 403; ok "guest admin API is 401" "$(code $W/api/admin/dashboard)" 401
ok "cross-origin write is rejected" "$(code -b $UJ -H 'Origin: https://evil.example' -H "$J" -d '{}' $W/api/auth/logout)" 403
P(){ curl -s -b $AJ -H "$J" -H "$O" -X "$1" -d "$3" $W/api/admin$2; }
CAT=$(P POST /categories '{"slug":"auth","name":"Auth"}' | jq_ "d['id']"); TAG=$(P POST /tags '{"slug":"login","name":"Login"}' | jq_ "d['id']")
LIC=$(P POST /licenses '{"licenseType":"commercial","version":"1.0","title":"Commercial","bodyMarkdown":"You may use this in your own products, not resell it."}' | jq_ "d['id']")
RID=$(P POST /resources "{\"title\":\"Web Smoke Login\",\"shortDescription\":\"A smoke test resource for the web app.\",\"longDescription\":\"A longer description for the smoke test resource.\",\"resourceType\":\"component\",\"accessType\":\"free\",\"categoryId\":\"$CAT\",\"tagIds\":[\"$TAG\"],\"licenseId\":\"$LIC\"}" | jq_ "d['resource']['id']")
UP=$(curl -s -w ' HTTP%{http_code}' -b $AJ -H "$O" -F licenseId=$LIC -F version=1.0.0 -F releaseNotes=first -F file=@"$ZIP" $W/api/admin/resources/$RID/versions)
ok "20 MB upload through the Next.js proxy" "${UP##* }" HTTP201
VID=$(echo "$UP" | sed 's/ HTTP[0-9]*$//' | jq_ "d['versionId']" 2>/dev/null)
PROV='{"origin":"ai_assisted_original","humanReviewed":true,"humanRefined":true,"thirdPartyAssets":[],"thirdPartyLicenseVerified":true,"checklist":{"rights":true,"ai_output_reviewed":true,"substantially_refined_and_tested":true,"no_third_party_template_copied":true,"third_party_assets_documented":true,"redistribution_rights_compatible":true,"license_present":true,"third_party_assets_file_present":true}}'
P PUT /versions/$VID/provenance "$PROV" >/dev/null; P POST /versions/$VID/provenance/review '{}' >/dev/null; P POST /versions/$VID/provenance/approve '{}' >/dev/null
ok "a draft is not public" "$(curl -s $W/api/resources | jq_ "d['total']")" 0
ok "publish" "$(P POST /resources/$RID/publish "{\"versionId\":\"$VID\"}" | jq_ "d['resource']['status']")" published
atleast "catalog shows it without code changes" "$(curl -s $W/resources | grep -c 'Web Smoke Login')" 1; atleast "search hit" "$(curl -s "$W/resources?q=smoke" | grep -c 'Web Smoke Login')" 1; atleast "search miss message" "$(curl -s "$W/resources?q=zzzz" | grep -c 'No resources match')" 1
atleast "guest sees sign-in prompt" "$(curl -s $W/resources/web-smoke-login | grep -c 'Sign in to continue')" 1; atleast "user sees the download button" "$(curl -s -b $UJ $W/resources/web-smoke-login | grep -c 'Download ZIP')" 1; atleast "sitemap now lists it" "$(curl -s $W/sitemap.xml | grep -c 'resources/web-smoke-login')" 1
DL=$(curl -s -b $UJ -H "$J" -H "$O" -H 'Idempotency-Key: smoke-idem-0001' -d '{}' $W/api/resources/web-smoke-login/download); URL=$(echo "$DL" | jq_ "d['download']['url']")
curl -s -o /tmp/smoke-dl.zip "$W$URL"; if cmp -s /tmp/smoke-dl.zip "$ZIP"; then echo "PASS  download through the proxy is byte-identical to the upload"; else echo "FAIL  download differs"; FAILS=$((FAILS+1)); fi
ok "guest cannot download" "$(code -H "$J" -H "$O" -d '{}' -X POST $W/api/resources/web-smoke-login/download)" 401
atleast "account page lists the download" "$(curl -s -b $UJ $W/account | grep -c 'Web Smoke Login')" 1
P POST /resources/$RID/slug '{"slug":"web-smoke-renamed"}' >/dev/null; ok "renamed slug redirects to the canonical URL" "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' $W/resources/web-smoke-login)" "308 http://localhost:3000/resources/web-smoke-renamed"
kill $API 2>/dev/null; sleep 1
ok "detail page survives an API outage" "$(code $W/resources/web-smoke-renamed)" 200; atleast "home shows an error state, not a crash" "$(curl -s $W/ | grep -c 'unavailable right now')" 1
ok "no secrets in logs" "$(grep -E "$ADMIN_PASS|password123" /tmp/smoke-api.log /tmp/smoke-web.log | wc -l | tr -d ' ')" 0
echo; if [ $FAILS -eq 0 ]; then echo "SMOKE: all checks passed"; else echo "SMOKE: $FAILS check(s) FAILED"; fi; exit $FAILS
