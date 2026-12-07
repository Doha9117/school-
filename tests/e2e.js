// 브라우저 종단 테스트 (테스트 모드: config.js 의 ENDPOINT 가 비어 있어야 함)
// 사용: node tests/e2e.js   (playwright 필요, 정적 서버는 스스로 띄움)
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const { chromium } = require('playwright');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, s) => {
  const p = q.url.split('?')[0];
  const f = path.join(root, p === '/' ? 'index.html' : p);
  if (!f.startsWith(root) || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'text/plain' }); s.end(fs.readFileSync(f));
});
const BANNED = ['천장', '매몰', 'pity', '가설', '집단', 'group'];
let checks = 0;
function ok(cond, msg) { checks++; assert.ok(cond, msg); console.log('PASS  ' + msg); }

async function runGroup(browser, port, group, quitAt) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const url = `http://localhost:${port}/?group=${group}`;
  const text = () => page.evaluate(() => document.body.innerText);
  const noBanned = async (label) => { const t = await text(); BANNED.forEach(w => assert.ok(!t.includes(w), `${label}: 금지어 '${w}' 노출`)); };
  const log = () => page.evaluate(() => JSON.parse(localStorage.getItem('exp_testlog') || '[]'));
  const st = () => page.evaluate(() => JSON.parse(localStorage.getItem('exp_state_' + localStorage.getItem('exp_current'))));
  const pull = async () => { await page.click('[data-act=pull]'); await page.waitForTimeout(380); };

  await page.goto(url);
  ok((await text()).includes('테스트 모드'), `[${group}] 테스트 모드 표시`);
  await page.fill('#no', '7'); await page.click('[data-act=start]');
  await page.waitForSelector('form[data-form=pre]'); await noBanned('pre');
  await page.click('input[name=experience][value=often]+span'); await page.click('input[name=paid][value=no]+span'); await page.click('input[name=impulse][value="4"]+span');
  await page.click('button[type=submit]');
  await page.waitForSelector('[data-act=begin]'); await noBanned('intro');
  ok((await text()).includes('1,000포인트로 시작하고, 뽑기 1회에 10포인트'), `[${group}] 안내 문구`);
  await page.click('[data-act=begin]');
  await page.waitForSelector('[data-act=pull]'); await noBanned('play');
  const t0 = await text();
  ok(group === 'A' ? t0.includes('확정까지 80회 남음') : !t0.includes('확정까지'), `[${group}] 진행 바 ${group === 'A' ? '있음' : '없음'}`);
  ok(!t0.includes('그만하기'), `[${group}] 40회 전 종료 버튼 없음`);

  for (let i = 1; i <= 10; i++) await pull();
  const before = await st();
  await page.reload(); await page.waitForSelector('[data-act=pull]');
  const after = await st();
  ok(before.count === 10 && JSON.stringify(before) === JSON.stringify(after) && (await text()).includes('10회'), `[${group}] 새로고침 후 진행 복원(10회, 결과 동일)`);
  await page.goBack().catch(() => {}); await page.waitForTimeout(200);
  ok(page.url().startsWith(url.split('?')[0]), `[${group}] 뒤로가기 막힘`);

  for (let i = 11; i <= 39; i++) await pull();
  ok(!(await text()).includes('그만하기') && (await page.$('.overlay')) === null, `[${group}] 39회까지 종료 버튼·팝업 없음`);
  await pull(); // 40회
  await page.waitForSelector('form[data-form=mid]');
  ok((await page.$$('form[data-form=mid]')).length === 1, `[${group}] 40회 직후 팝업 1개`);
  await noBanned('mid');
  ok(await page.$eval('[data-act=pull]', b => b.disabled), `[${group}] 팝업 중 뽑기 불가`);
  await page.click('form[data-form=mid] button[type=submit]');
  ok((await page.$('form[data-form=mid]')) !== null && (await page.innerText('#ferr')).length > 0, `[${group}] 미응답이면 닫히지 않음`);
  await page.reload(); await page.waitForSelector('form[data-form=mid]');
  ok(true, `[${group}] 팝업 중 새로고침해도 다시 표시`);
  await page.click('input[name=regret_if_stop][value="5"]+span'); await page.click('input[name=reason][value="1"]+span');
  await page.click('form[data-form=mid] button[type=submit]');
  await page.waitForTimeout(200);
  ok((await page.$('form[data-form=mid]')) === null && (await text()).includes('그만하기'), `[${group}] 응답 후 팝업 닫힘, 자유 구간 시작`);
  await page.reload(); await page.waitForTimeout(300);
  ok((await page.$('form[data-form=mid]')) === null, `[${group}] 새로고침해도 팝업 다시 안 뜸`);

  let s = await st();
  while (s.count < quitAt) { await pull(); s = await st(); }
  if (quitAt < 100) {
    await page.click('[data-act=quit-ask]'); await page.click('[data-act=quit-yes]');
  } else {
    await page.click('[data-act=to-result]');
  }
  await page.waitForSelector('[data-act=to-post]');
  const res = await text();
  const fin = await st();
  ok(res.includes('내 최종 점수') && !res.includes('순위'), `[${group}] 결과 화면: 점수만, 순위 없음`);
  await page.click('[data-act=to-post]');
  await page.waitForSelector('form[data-form=post]'); await noBanned('post');
  for (const n of ['scenario50', 'scenario10', 'want_top', 'regret', 'satisfaction']) await page.click(`input[name=${n}][value="3"]+span`);
  await page.click('form[data-form=post] button[type=submit]');
  await page.waitForFunction(() => document.body.innerText.includes('참여해 줘서'));
  ok((await text()).includes('원하시면 오늘 데이터를 지워 드릴 수 있어요'), `[${group}] 공개 화면`);
  await page.reload(); await page.waitForTimeout(300);
  ok((await text()).includes('참여해 줘서'), `[${group}] 공개 화면 새로고침 복원`);

  const ev = await log();
  const cnt = t => ev.filter(e => e.type === t).length;
  ok(cnt('register') === 1 && cnt('pre_survey') === 1 && cnt('mid_question') === 1 && cnt('quit') === 1 && cnt('post_survey') === 1 && cnt('finish') === 1, `[${group}] 이벤트: register/pre/mid/quit/post/finish 각 1건`);
  ok(cnt('pull') === fin.count, `[${group}] pull 이벤트 ${cnt('pull')}건 = 뽑은 횟수 ${fin.count}`);
  ok(ev.every(e => e.event_id && e.participant_no === '7' && e.grp === group && e.client_time && e.payload), `[${group}] 공통 필드`);
  ok(new Set(ev.map(e => e.event_id)).size === ev.length, `[${group}] event_id 고유`);
  const f = ev.find(e => e.type === 'finish').payload;
  ok(f.final_score === fin.points + 150 * fin.topCount && f.total_pulls === fin.count && f.extra_pulls === fin.count - 40, `[${group}] finish 점수/횟수 일치 (점수 ${f.final_score})`);
  const q = ev.find(e => e.type === 'quit').payload;
  ok(q.reason === (quitAt < 100 ? 'free_quit' : 'max_pulls'), `[${group}] quit 사유 ${q.reason}`);
  ok(errors.length === 0, `[${group}] 페이지 오류 없음 ${errors.join(';')}`);
  await ctx.close();
}

(async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const browser = await chromium.launch();
  try {
    const c = await browser.newContext(); const p = await c.newPage();
    for (const q of ['', '?group=C', '?group=a']) {
      await p.goto(`http://localhost:${port}/${q}`);
      const t = await p.evaluate(() => document.body.innerText);
      ok(t.includes('링크가 올바르지 않아요') && !t.includes('번호'), `잘못된 링크(${q || '파라미터 없음'}) 차단`);
    }
    await c.close();
    await runGroup(browser, port, 'A', 48);
    await runGroup(browser, port, 'B', 100);
  } finally { await browser.close(); server.close(); }
  console.log(`\n브라우저 검증 ${checks}건 통과`);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
