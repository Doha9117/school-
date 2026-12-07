// 전송 큐 검증: 가짜 서버로 (1) 정상 전송·중복 재전송·토큰·형식, (2) 서버가 죽어 있어도 진행되고 오류가 안 보이는지
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const { chromium } = require('playwright');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const received = [];
const mock = http.createServer((q, s) => {
  let b = ''; q.on('data', d => b += d); q.on('end', () => {
    received.push({ method: q.method, url: q.url, ct: q.headers['content-type'], body: b });
    s.writeHead(200, { 'Content-Type': 'text/plain' }); s.end('ok');
  });
});
const site = http.createServer((q, s) => {
  const p = q.url.split('?')[0];
  const f = path.join(root, p === '/' ? 'index.html' : p);
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] }); s.end(fs.readFileSync(f));
});
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); console.log('PASS  ' + m); };

async function flow(browser, sitePort, endpoint) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.CONFIG={ENDPOINT:${JSON.stringify(endpoint)},TOKEN:"tok123"};` }));
  await page.goto(`http://localhost:${sitePort}/?group=A`);
  await page.fill('#no', '31'); await page.click('[data-act=start]');
  await page.waitForSelector('form[data-form=pre]');
  await page.click('input[name=experience][value=none]+span'); await page.click('input[name=paid][value=no]+span'); await page.click('input[name=impulse][value="1"]+span');
  await page.click('button[type=submit]'); await page.click('[data-act=begin]');
  for (let i = 0; i < 40; i++) { await page.click('[data-act=pull]'); await page.waitForTimeout(380); }
  await page.waitForSelector('form[data-form=mid]');
  await page.click('input[name=regret_if_stop][value="2"]+span'); await page.click('input[name=reason][value="4"]+span');
  await page.click('form[data-form=mid] button[type=submit]');
  await page.click('[data-act=quit-ask]'); await page.click('[data-act=quit-yes]');
  await page.click('[data-act=to-post]');
  for (const k of ['scenario50', 'scenario10', 'want_top', 'regret', 'satisfaction']) await page.click(`input[name=${k}][value="3"]+span`);
  const t = Date.now();
  await page.click('form[data-form=post] button[type=submit]');
  await page.waitForFunction(() => document.body.innerText.includes('참여해 줘서'), null, { timeout: 15000 });
  const elapsed = Date.now() - t;
  const body = await page.evaluate(() => document.body.innerText);
  const queue = await page.evaluate(() => JSON.parse(localStorage.getItem('exp_queue') || '[]'));
  await ctx.close();
  return { elapsed, body, queue };
}

(async () => {
  await new Promise(r => mock.listen(0, r)); await new Promise(r => site.listen(0, r));
  const browser = await chromium.launch();
  try {
    const r1 = await flow(browser, site.address().port, `http://localhost:${mock.address().port}/exec`);
    const gets = received.filter(x => x.method === 'GET');
    ok(gets.length === 1 && gets[0].url.includes('action=exists') && gets[0].url.includes('no=31') && gets[0].url.includes('token=tok123'), '정상: 번호 중복 확인 GET 1회');
    const posts = received.filter(x => x.method === 'POST');
    ok(posts.length > 0 && posts.every(x => x.method === 'POST' && /^text\/plain/.test(x.ct) && x.url.includes('token=tok123')), '정상: POST, text/plain, token 쿼리');
    const events = posts.flatMap(x => JSON.parse(x.body));
    const ids = {}; events.forEach(e => ids[e.event_id] = (ids[e.event_id] || 0) + 1);
    const types2 = new Set(events.map(e => e.type));
    ok(['register', 'pre_survey', 'pull', 'mid_question', 'quit', 'post_survey', 'finish'].every(t => types2.has(t)), '정상: 모든 이벤트 종류 전송');
    ok(Object.keys(ids).length === 1 + 1 + 40 + 1 + 1 + 1 + 1 && Object.values(ids).every(c => c === 2), `정상: 이벤트 ${Object.keys(ids).length}건 모두 정확히 2번 전송(재전송), 서버가 event_id로 중복 제거`);
    ok(events.every(e => e.event_id && e.participant_no === '31' && e.grp === 'A' && e.type && e.client_time && 'payload' in e), '정상: 이벤트 필드 형식');
    ok(r1.queue.length === 0, '정상: 종료 화면 시점에 큐 비움');
    // 서버 없음(닫힌 포트)
    const r2 = await flow(browser, site.address().port, 'http://localhost:1/exec');
    ok(r2.body.includes('참여해 줘서') && !/오류|실패|error/i.test(r2.body), `서버 불통: 진행 계속, 오류 문구 없음 (대기 ${r2.elapsed}ms)`);
    ok(r2.queue.length > 0, '서버 불통: 미전송 이벤트는 큐에 남아 나중에 재시도');
  } finally { await browser.close(); mock.close(); site.close(); }
  console.log(`\n큐 검증 ${n}건 통과`);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
