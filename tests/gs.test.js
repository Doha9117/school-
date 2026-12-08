// node tests/gs.test.js — Code.gs 의 순수 함수 단위 테스트 (Apps Script 환경 없이 vm 으로 로드)
'use strict';
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = vm.createContext({ console });
vm.runInContext(fs.readFileSync(__dirname + '/../apps-script/Code.gs', 'utf8'), ctx);
const J = x => JSON.parse(JSON.stringify(x)); // vm 간 prototype 차이 제거
let n = 0, fails = 0;
function t(name, fn) { try { fn(); n++; console.log('PASS  ' + name); } catch (e) { fails++; console.log('FAIL  ' + name + '\n      ' + e.message); } }

const ev = (id, no, type, payload, grp) => ({ event_id: id, participant_no: no, grp: grp || 'A', type, client_time: '2026-12-07T01:00:00.000Z', payload: payload || {} });

t('parseBody: 배열 / 객체 / {token,events} / 깨진 JSON', () => {
  assert.strictEqual(ctx.parseBody('[{"event_id":"a"}]').events.length, 1);
  assert.strictEqual(ctx.parseBody('{"event_id":"a","type":"x"}').events.length, 1);
  const o = J(ctx.parseBody('{"token":"T","events":[{"event_id":"a"},{"event_id":"b"}]}'));
  assert.strictEqual(o.token, 'T'); assert.strictEqual(o.events.length, 2);
  assert.deepStrictEqual(J(ctx.parseBody('not json')), { events: [], token: '' });
  assert.deepStrictEqual(J(ctx.parseBody('')), { events: [], token: '' });
  assert.deepStrictEqual(J(ctx.parseBody('123')), { events: [], token: '' });
});

t('buildNewRows: 열 구성(7열, 순서)과 payload_json', () => {
  const rows = J(ctx.buildNewRows([ev('e1', 12, 'pull', { round: 1, grade: 'normal' })], {}, 'S'));
  assert.deepStrictEqual(rows, [['e1', 'S', '12', 'A', 'pull', '2026-12-07T01:00:00.000Z', '{"round":1,"grade":"normal"}']]);
});

t('buildNewRows: 기존 event_id·묶음 내부 중복 제거, 재전송해도 한 번만', () => {
  const existing = { e1: true };
  const batch = [ev('e1', 1, 'register'), ev('e2', 1, 'pre_survey'), ev('e2', 1, 'pre_survey'), ev('e3', 1, 'pull')];
  const rows = J(ctx.buildNewRows(batch, existing, 'S'));
  assert.deepStrictEqual(rows.map(r => r[0]), ['e2', 'e3']);
  const again = J(ctx.buildNewRows(batch, existing, 'S2')); // 같은 묶음 재전송(두 번째 전송)
  assert.strictEqual(again.length, 0);
});

t('buildNewRows: 형식이 틀린 이벤트는 버림', () => {
  const bad = [null, 5, {}, { event_id: 'x' }, ev('', 1, 'pull'), ev('y', 'abc', 'pull'), ev('z', 1, '')];
  assert.strictEqual(J(ctx.buildNewRows(bad, {}, 'S')).length, 0);
});

t('hasParticipant: 문자열/숫자 번호 일치', () => {
  const col = [['3'], [12], ['45']];
  assert.ok(ctx.hasParticipant(col, '12')); assert.ok(ctx.hasParticipant(col, 3));
  assert.ok(!ctx.hasParticipant(col, '1')); assert.ok(!ctx.hasParticipant(col, ''));
});

t('removeParticipantRows: 해당 번호만 모두 삭제', () => {
  const rows = [['a', 's', '1'], ['b', 's', 12], ['c', 's', '1'], ['d', 's', '2']];
  const r = J(ctx.removeParticipantRows(rows, '1'));
  assert.strictEqual(r.removed, 2); assert.deepStrictEqual(r.kept.map(x => x[0]), ['b', 'd']);
});

// 한 명의 전체 이벤트 흐름 만들기
function fullRun(no, grp, tops, total, score) {
  const e = [ev('r' + no, no, 'register', {}, grp), ev('p' + no, no, 'pre_survey', { experience: 'often', paid: 'yes', impulse: 4 }, grp)];
  for (let i = 1; i <= total; i++) e.push(ev(`pl${no}_${i}`, no, 'pull', { round: i, grade: tops.includes(i) ? 'top' : 'normal', points_left: 1000 - 10 * i, since_top: 0 }, grp));
  e.push(ev('m' + no, no, 'mid_question', { regret_if_stop: 4, reason: 2 }, grp));
  e.push(ev('q' + no, no, 'quit', { reason: 'free_quit' }, grp));
  e.push(ev('s' + no, no, 'post_survey', { scenario50: 5, scenario10: 2, want_top: 4, regret: 3, satisfaction: 2 }, grp));
  e.push(ev('f' + no, no, 'finish', { total_pulls: total, extra_pulls: Math.max(0, total - 40), top_count: tops.length, first_top_round: tops[0] ?? null, final_score: score }, grp));
  return e;
}

t('buildParticipants: 완료/진행 중, 필드 매핑, 번호순', () => {
  const events = [].concat(
    fullRun(2, 'B', [], 55, 450),
    fullRun(1, 'A', [80], 80, 350 + 150),
    [ev('r9', 9, 'register', {}, 'A'), ev('x1', 9, 'pull', { round: 1, grade: 'normal' }, 'A'), ev('x2', 9, 'pull', { round: 2, grade: 'top' }, 'A')]
  );
  const p = J(ctx.buildParticipants(events));
  assert.deepStrictEqual(p.map(r => r[0]), [1, 2, 9]);
  assert.deepStrictEqual(p[0], [1, 'A', '완료', 80, 40, 1, 80, 500, 4, 2, 5, 2, 4, 3, 2, '자주', '있음', 4]);
  assert.deepStrictEqual(p[1].slice(0, 8), [2, 'B', '완료', 55, 15, 0, '', 450]);
  assert.deepStrictEqual(p[2].slice(0, 8), [9, 'A', '진행 중', 2, 0, 1, 2, '']);
  assert.strictEqual(p[0].length, ctx.PARTICIPANT_HEADER.length);
});

t('buildParticipants: 같은 이벤트가 두 번 들어와도 한 번만 계산', () => {
  const e = fullRun(1, 'A', [], 40, 600);
  const p = J(ctx.buildParticipants(e.concat(e)));
  assert.strictEqual(p.length, 1); assert.strictEqual(p[0][3], 40);
});

t('buildRanking: 완료자만, 점수 내림차순, 동점 같은 순위(RANK.EQ)', () => {
  const parts = J(ctx.buildParticipants([].concat(fullRun(1, 'A', [], 40, 600), fullRun(2, 'B', [], 70, 700), fullRun(3, 'A', [], 60, 600),
    [ev('r9', 9, 'register', {}, 'A')])));
  const rk = J(ctx.buildRanking(parts));
  assert.deepStrictEqual(rk.map(r => r[1]), [2, 1, 3]);
  assert.deepStrictEqual(rk.map(r => r[3]), [700, 600, 600]);
  assert.strictEqual(rk[0][0], '=RANK.EQ(D2,$D$2:$D$4,0)');
});

t('buildChartData: 집단별 열에 분리', () => {
  const parts = J(ctx.buildParticipants([].concat(fullRun(1, 'A', [], 60, 1), fullRun(2, 'B', [], 45, 1))));
  assert.deepStrictEqual(J(ctx.buildChartData(parts)), [[4, 20, ''], [4, '', 5]]);
});

t('buildSummaryGrid: 직사각형, 수식 괄호 균형, 필수 항목 존재', () => {
  const g = J(ctx.buildSummaryGrid());
  assert.ok(g.every(r => r.length === g[0].length));
  g.flat().filter(v => typeof v === 'string' && v[0] === '=').forEach(f => {
    let d = 0; for (const c of f) { if (c === '(') d++; if (c === ')') d--; assert.ok(d >= 0, f); }
    assert.strictEqual(d, 0, f);
  });
  const text = g.flat().join('|');
  ['T.TEST(', ',2,3)', 'MEDIAN(', 'MAXIFS(', '표본이 작으면 참고용', '40회에서 멈춘 사람 비율', '시나리오(50회) 평균'].forEach(s => assert.ok(text.includes(s), s));
  assert.strictEqual(g.flat().filter(v => String(v).startsWith('=IFERROR(T.TEST(')).length, 2);
});

console.log(fails ? `\n실패 ${fails}건` : `\n${n}개 테스트 모두 통과`);
process.exit(fails ? 1 : 0);
