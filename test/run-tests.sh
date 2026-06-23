#!/usr/bin/env bash
# End-to-end logic test using the stub yt-dlp (no YouTube required).
set -u
cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT=3999
BASE="http://localhost:$PORT"
export PATH="$ROOT/test/fake-bin:$PATH"
export PORT

pass=0; fail=0
chk() { # chk "desc" expected actual
  if [ "$2" = "$3" ]; then echo "  PASS: $1"; pass=$((pass+1));
  else echo "  FAIL: $1 (expected [$2], got [$3])"; fail=$((fail+1)); fi
}

# Clean slate
rm -rf backend/downloads backend/saved backend/library.json backend/pending.json
mkdir -p backend/downloads backend/saved

# Start server
node backend/server.js >/tmp/nmtest.log 2>&1 &
SRV=$!
trap "kill $SRV 2>/dev/null" EXIT
sleep 1.5

echo "== status =="
curl -s "$BASE/api/status" | grep -q '"ytdlp":true' && echo "  PASS: status ytdlp true (stub on PATH)" && pass=$((pass+1)) || { echo "  FAIL: status"; fail=$((fail+1)); }

echo "== categorization: short (60s) =="
curl -s -X POST "$BASE/api/download" -H 'Content-Type: application/json' -d '{"url":"https://www.youtube.com/watch?v=shortvid&dur=60"}' >/dev/null
sleep 1
KIND=$(curl -s "$BASE/api/library" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const a=JSON.parse(d);const v=a.find(x=>x.youtubeId==="shortvid");console.log(v?v.kind:"none")})')
chk "60s video classified as short" "short" "$KIND"

echo "== categorization: long (200s) =="
curl -s -X POST "$BASE/api/download" -H 'Content-Type: application/json' -d '{"url":"https://www.youtube.com/watch?v=longvid&dur=200"}' >/dev/null
sleep 1
KIND=$(curl -s "$BASE/api/library" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const a=JSON.parse(d);const v=a.find(x=>x.youtubeId==="longvid");console.log(v?v.kind:"none")})')
chk "200s video classified as long" "long" "$KIND"

echo "== boundary: exactly 120s = long =="
curl -s -X POST "$BASE/api/download" -H 'Content-Type: application/json' -d '{"url":"https://www.youtube.com/watch?v=boundary&dur=120"}' >/dev/null
sleep 1
KIND=$(curl -s "$BASE/api/library" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const a=JSON.parse(d);const v=a.find(x=>x.youtubeId==="boundary");console.log(v?v.kind:"none")})')
chk "120s video classified as long" "long" "$KIND"

echo "== save: moves file to Saved =="
SID=$(curl -s "$BASE/api/library" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const a=JSON.parse(d);console.log(a.find(x=>x.youtubeId==="longvid").id)})')
SAVED=$(curl -s -X POST "$BASE/api/library/$SID/save" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const r=JSON.parse(d);console.log(r.item.saved+"|"+r.item.src)})')
chk "save marks saved=true and src under /saved" "true|/saved/$SID.mp4" "$SAVED"
[ -f "backend/saved/$SID.mp4" ] && echo "  PASS: file physically in backend/saved" && pass=$((pass+1)) || { echo "  FAIL: file not in saved"; fail=$((fail+1)); }

echo "== keep: resets watched/saved =="
KID=$(curl -s "$BASE/api/library" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const a=JSON.parse(d);console.log(a.find(x=>x.youtubeId==="shortvid").id)})')
KEPT=$(curl -s -X POST "$BASE/api/library/$KID/keep" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const r=JSON.parse(d);console.log(r.item.watched+"|"+r.item.saved)})')
chk "keep sets watched=false saved=false" "false|false" "$KEPT"

echo "== import-batch: enqueue + auto-download unseen =="
curl -s -X POST "$BASE/api/import-batch" -H 'Content-Type: application/json' -d '{"videos":[{"id":"feedA","title":"A","url":"https://www.youtube.com/watch?v=feedA&dur=30"},{"id":"feedB","title":"B","url":"https://www.youtube.com/watch?v=feedB&dur=300"}]}' >/dev/null
sleep 2
CNT=$(curl -s "$BASE/api/library" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const a=JSON.parse(d);console.log(a.filter(x=>x.youtubeId==="feedA"||x.youtubeId==="feedB").length)})')
chk "both feed videos auto-downloaded" "2" "$CNT"

echo "== delete-replace: removes + pulls a pending replacement =="
# Seed a pending video so replace has something to fetch
echo '[{"id":"replacer","title":"R","url":"https://www.youtube.com/watch?v=replacer&dur=45"}]' > backend/pending.json
DID=$(curl -s "$BASE/api/library" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const a=JSON.parse(d);console.log(a.find(x=>x.youtubeId==="feedA").id)})')
curl -s -X POST "$BASE/api/library/$DID/delete-replace" >/dev/null
sleep 2
GONE=$(curl -s "$BASE/api/library" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const a=JSON.parse(d);console.log(a.some(x=>x.id==="'"$DID"'")?"present":"gone")})')
chk "deleted video removed from library" "gone" "$GONE"
REP=$(curl -s "$BASE/api/library" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const a=JSON.parse(d);console.log(a.some(x=>x.youtubeId==="replacer")?"yes":"no")})')
chk "replacement downloaded from pending" "yes" "$REP"

echo "== storage cap: halts downloads at 5GB =="
# Seed a giant entry so usage >= 5GB
node -e 'const fs=require("fs");const p="backend/library.json";const a=JSON.parse(fs.readFileSync(p));a.unshift({id:"big",title:"big",duration:300,kind:"long",filename:"big.mp4",src:"/videos/big.mp4",filesize:5*1024*1024*1024,saved:false,watched:false,origin:"youtube"});fs.writeFileSync(p,JSON.stringify(a,null,2))'
FULL=$(curl -s "$BASE/api/storage" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{console.log(JSON.parse(d).full)})')
chk "storage reports full" "true" "$FULL"
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/download" -H 'Content-Type: application/json' -d '{"url":"https://www.youtube.com/watch?v=blocked&dur=30"}')
chk "download rejected with 507 when full" "507" "$CODE"
# import-batch should report storageFull and not download
curl -s -X POST "$BASE/api/import-batch" -H 'Content-Type: application/json' -d '{"videos":[{"id":"afterfull","url":"https://www.youtube.com/watch?v=afterfull&dur=30"}]}' >/dev/null
sleep 1.5
BLOCKED=$(curl -s "$BASE/api/library" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const a=JSON.parse(d);console.log(a.some(x=>x.youtubeId==="afterfull")?"downloaded":"blocked")})')
chk "auto-download blocked while full" "blocked" "$BLOCKED"

echo
echo "RESULTS: $pass passed, $fail failed"
[ "$fail" = "0" ]
