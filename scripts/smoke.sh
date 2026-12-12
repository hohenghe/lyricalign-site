#!/usr/bin/env bash
# 本地冒烟测试：对 wrangler dev 起的 127.0.0.1:8787 跑一遍关键路径。
# 用法：bash scripts/smoke.sh
set -u
BASE="${BASE:-http://127.0.0.1:8787}"
# 本地 .dev.vars 里的密码优先，免得每次跑之前还要手动 export。
if [ -z "${PW:-}" ] && [ -f .dev.vars ]; then
  PW=$(awk -F= '/^ADMIN_PASSWORD=/{sub(/^ADMIN_PASSWORD=/,"");print}' .dev.vars)
fi
PW="${PW:-test-123456}"
TMP=".tmp-smoke"   # 相对路径：Windows 版 curl 认相对路径，不认 /e/... 这类 MSYS 绝对路径
mkdir -p "$TMP"

# Windows 上 curl 的 argv 可能按 ANSI 编码传中文（见 AGENTS 第 9 节第 2 条），
# 所以中文表单值一律先写文件，再用 -F "field=<file" 送，避免测出假乱码。
say() { printf '%s' "$2" > "$TMP/$1"; }
say subject.txt '时间轴整体偏了 12 秒'
say body.txt 'Hotel California Live 版本，前奏结束后第一句晚了大概 12 秒。'
say subject-mz.txt '伪装成 txt 的 exe'
say subject-exe.txt '直接传 exe'
say body-long.txt '这是一段够长的问题描述用于测试。'
say subject-short.txt '短'
say body-short.txt '太短了'
say reply.json '{"body":"已经在 v0.2.3 修好了，谢谢反馈。"}'
PASS=0; FAIL=0

ok()   { PASS=$((PASS+1)); printf '  \033[32mPASS\033[0m %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  \033[31mFAIL\033[0m %s\n' "$1"; }
is()   { [ "$2" = "$3" ] && ok "$1 ($2)" || bad "$1  期望 $3，得到 $2"; }

echo "== 静态页 =="
for p in / /index.html /download.html /feedback.html /ticket.html /admin /admin/ /admin/traffic.html /admin/pages.html /admin/tickets.html /docs.html; do
  c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE$p")
  is "GET $p" "$c" 200
done
c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/nope.html"); is "GET /nope.html" "$c" 404

echo "== 提交工单 =="
printf 'this is a normal log line\nsecond line\n' > "$TMP/good.log"
RESP=$(curl -s -X POST "$BASE/api/tickets" \
  -H "CF-Connecting-IP: 10.77.$RANDOM.$RANDOM" \
  -F "kind=bug" -F "subject=<$TMP/subject.txt" \
  -F "body=<$TMP/body.txt" \
  -F "contact=test@example.com" -F "platform=smoke" \
  -F "files=@$TMP/good.log;type=text/plain")
TID=$(printf '%s' "$RESP" | sed -n 's/.*"id":"\(LA-[0-9]\{6\}-[A-Z0-9]\{4,8\}\)".*/\1/p')
if [ -n "$TID" ]; then ok "创建工单 → $TID"; else bad "创建工单：$RESP"; fi

echo "== 拒绝非法附件 =="
printf 'MZ\x90\x00\x03\x00\x00\x00' > "$TMP/fake.txt"
R=$(curl -s -X POST "$BASE/api/tickets" -F "kind=bug" -F "subject=<$TMP/subject-mz.txt" -F "body=<$TMP/body-long.txt" -F "files=@$TMP/fake.txt;type=text/plain")
echo "$R" | grep -q "bad_file" && ok "MZ 伪装的 .txt 被拒" || bad "MZ 伪装未拦截：$R"

printf 'binary' > "$TMP/a.exe"
R=$(curl -s -X POST "$BASE/api/tickets" -F "kind=bug" -F "subject=<$TMP/subject-exe.txt" -F "body=<$TMP/body-long.txt" -F "files=@$TMP/a.exe")
echo "$R" | grep -q "bad_file" && ok ".exe 被拒" || bad ".exe 未拦截：$R"

printf 'I am plain text\n' > "$TMP/ok.log"
R=$(curl -s -X POST "$BASE/api/tickets" -F "kind=idea" -F "subject=<$TMP/subject-short.txt" -F "body=<$TMP/body-short.txt" -F "files=@$TMP/ok.log")
echo "$R" | grep -q "subject_short\|body_short" && ok "标题/正文过短被拒" || bad "长度校验失效：$R"

echo "== 查询工单 =="
if [ -n "$TID" ]; then
  R=$(curl -s "$BASE/api/ticket/$TID")
  echo "$R" | grep -q '"ok":true' && ok "凭工单号查询" || bad "查询失败：$R"
  echo "$R" | grep -q 'test@example.com' && bad "查询结果泄漏了联系邮箱" || ok "查询不返回联系邮箱"
  c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/ticket/$TID/att/0")
  is "下载附件 0" "$c" 200
  curl -s "$BASE/api/ticket/$TID/att/0" -o "$TMP/att.txt"
  grep -q "normal log line" "$TMP/att.txt" && ok "附件内容一致" || bad "附件内容不对"
fi
c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/ticket/LA-000000-ZZZZ"); is "不存在的工单" "$c" 404
c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/ticket/bad-id"); is "非法工单号" "$c" 400

echo "== 管理端鉴权 =="
R=$(curl -s "$BASE/api/status")
if echo "$R" | grep -q 'ticket_email\|resend_key\|mail_from'; then bad "/api/status 仍在泄漏配置细节：$R"; else ok "/api/status 已脱敏"; fi
c=$(curl -s -o /dev/null -w '%{http_code}' -H 'Cookie: la_admin=%' "$BASE/admin/api/me"); is "畸形 Cookie 不再 500" "$c" 401
c=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/tickets" -H 'Content-Type: multipart/form-data; boundary=zz' --data-binary 'not-a-form'); is "畸形 multipart" "$c" 400
c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/dl/%zz"); is "非法文件名编码" "$c" 400
c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/files/..%2Fsecret"); is "R2 静态路径穿越" "$c" 400
c=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/files/x.png"); is "R2 静态文件拒绝 POST" "$c" 405
c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/admin/api/tickets"); is "未登录访问列表" "$c" 401
c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/admin/api/analytics/overview"); is "未登录访问分析" "$c" 401
SMOKE_IP="10.66.$RANDOM.$RANDOM"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "CF-Connecting-IP: $SMOKE_IP" -X POST "$BASE/admin/api/login" -H 'content-type: application/json' -d '{"password":"wrong"}')
is "错误密码" "$c" 401
COOKIE="$TMP/cookie.txt"; rm -f "$COOKIE"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "CF-Connecting-IP: $SMOKE_IP" -c "$COOKIE" -X POST "$BASE/admin/api/login" -H 'content-type: application/json' -d "{\"password\":\"$PW\"}")
is "正确密码登录" "$c" 200
# 注意：cookie 带 Secure，http:// 下 curl 不会自动回传，必须手动塞 Cookie 头
TOK=$(awk '/la_admin/{print $7}' "$COOKIE")
CB="Cookie: la_admin=$TOK"
c=$(curl -s -o /dev/null -w '%{http_code}' -H "$CB" "$BASE/admin/api/tickets"); is "登录后取列表" "$c" 200
c=$(curl -s -o /dev/null -w '%{http_code}' -H "$CB" "$BASE/admin/api/stats"); is "取统计" "$c" 200
for ep in overview pages sources; do
  R=$(curl -s -H "$CB" "$BASE/admin/api/analytics/$ep?days=7")
  echo "$R" | grep -q '"ok":true' && ok "分析接口 /$ep" || bad "分析接口 /$ep：$R"
done

if [ -n "$TID" ]; then
  c=$(curl -s -o /dev/null -w '%{http_code}' -H "$CB" -X POST "$BASE/admin/api/ticket/$TID/reply" -H 'content-type: application/json' --data-binary @"$TMP/reply.json")
  is "回复工单" "$c" 200
  R=$(curl -s "$BASE/api/ticket/$TID")
  echo "$R" | grep -q '"author":"admin"' && ok "用户侧能看到回复（author=admin）" || bad "用户侧看不到回复：$R"
  echo "$R" | grep -q '"status":"replied"' && ok "状态变为 replied" || bad "状态没更新"
  c=$(curl -s -o /dev/null -w '%{http_code}' -H "$CB" -X POST "$BASE/admin/api/ticket/$TID/status" -H 'content-type: application/json' -d '{"status":"closed"}')
  is "关闭工单" "$c" 200
fi

echo "== 统计埋点 =="
c=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/beacon" -H 'content-type: application/json' -d '{"path":"/index.html"}')
is "beacon" "$c" 200
R=$(curl -s -H "$CB" "$BASE/admin/api/stats?days=3")
echo "$R" | grep -q '"totals"' && ok "统计数据可读" || bad "统计不可读：$R"

echo "== 访问判定 =="
# 服务端记录是异步的（Worker waitUntil），稍等再查。
curl -s -o /dev/null -A 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' \
  -H "CF-Connecting-IP: 10.55.$RANDOM.$RANDOM" "$BASE/docs.html"
sleep 1
R=$(curl -s -H "$CB" "$BASE/admin/api/analytics/sources?days=7")
echo "$R" | grep -q 'Google 爬虫' && ok "Googlebot 识别为机器人" || bad "Googlebot 未被识别：$R"
echo "$R" | grep -q '"eventsReady":true' && ok "访问明细表可用" || bad "访问明细表不可用（先执行 schema.sql）"
R=$(curl -s -H "$CB" "$BASE/admin/api/analytics/overview?days=7")
echo "$R" | grep -q '"series"' && ok "访问曲线可读" || bad "访问曲线不可读：$R"

echo "== 安装包下载 =="
c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/dl/LyricAlign-Setup-0.2.2.exe")
[ "$c" = "200" ] || [ "$c" = "404" ] && ok "下载路由可达（$c，本地桶没放包时 404 正常）" || bad "下载路由 $c"
c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/dl/..%2Fsecret.exe"); is "路径穿越" "$c" 400
c=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/dl/LyricAlign-Setup-0.2.2.exe"); is "POST 下载" "$c" 405

echo
printf '结果：\033[32m%d 通过\033[0m / \033[31m%d 失败\033[0m\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ] || exit 1
