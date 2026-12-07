// node tests/sim.js — 뽑기 규칙 시뮬레이션 검증 (core.js 를 앱과 공유)
'use strict';
const C = require('../core.js');

let fails = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  [' + detail + ']' : ''));
  if (!ok) fails++;
}

// 시드 가능한 난수 (mulberry32)
function rngFrom(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 끝까지 플레이한다. stopAt: 자유 구간에서 멈출 회차(기본 100까지).
function play(group, rng, stopAt) {
  let st = C.newState(1, group);
  st.phase = 'play';
  const pulls = [];
  while (true) {
    if (st.count >= C.MANDATORY && !st.midDone) { st.midDone = true; st.phase = 'play'; }
    if (stopAt && st.count >= stopAt) { st = C.quitFree(st) || st; break; }
    const r = C.doPull(st, rng);
    if (!r) break;
    st = r.state;
    pulls.push(r.pull);
  }
  return { st, pulls };
}

const N = 20000;

// (1) 1~60회 최고 등급 0회
{
  let bad = 0;
  for (const g of ['A', 'B']) for (let i = 0; i < N / 5; i++) {
    const { pulls } = play(g, rngFrom(i * 7 + 1));
    if (pulls.slice(0, 60).some(p => p.grade === 'top')) bad++;
  }
  // 극단: 난수가 항상 0이어도 60회까지는 안 나와야 한다
  for (const g of ['A', 'B']) {
    const { pulls } = play(g, () => 0);
    if (pulls.slice(0, 60).some(p => p.grade === 'top')) bad++;
    if (pulls[60].grade !== 'top') bad++; // 61회는 난수 0이면 나온다
  }
  check('(1) 1~60회 최고 등급 0회', bad === 0, 'violations=' + bad);
}

// (2) A는 마지막 최고 등급 이후 80회 이내에 항상 최고 등급
{
  let bad = 0, hit80 = 0;
  for (let i = 0; i < N; i++) {
    const { pulls } = play('A', rngFrom(i + 99));
    let last = 0;
    for (const p of pulls) {
      if (p.grade === 'top') { if (p.round - last === 80 && p.round === 80) hit80++; last = p.round; }
      else if (p.round - last >= 80) bad++;
    }
  }
  // 난수가 절대 안 맞는 경우: 80회째 확정, 이후 80회 더 가기 전에 100회 종료
  const never = play('A', () => 0.999999);
  const tops = never.pulls.filter(p => p.grade === 'top').map(p => p.round);
  check('(2) A: 80회 이내 확정', bad === 0 && JSON.stringify(tops) === '[80]',
    'violations=' + bad + ', 난수 최악 시 최고 등급 회차=' + JSON.stringify(tops) + ', 80회 확정으로 나온 런=' + hit80);
  // 최고 등급 뒤에는 카운트 초기화 (일찍 나왔다면 +80 안에서 다시 계산)
  const early = play('A', (() => { let k = 0; return () => (++k === 1 ? 0 : 0.999999); })());
  const t2 = early.pulls.filter(p => p.grade === 'top').map(p => p.round);
  check('(2b) A: 최고 등급 후 카운트 0으로 초기화', t2[0] === 61 && early.pulls[60].since_top === 0 && t2.length === 1, 'tops=' + JSON.stringify(t2));
}

// (3) B의 61~100회 최고 등급 기대 개수 ≈ 0.4
{
  let sum = 0, sumA = 0;
  const M = 60000;
  for (let i = 0; i < M; i++) {
    const { pulls } = play('B', rngFrom(i * 3 + 5));
    sum += pulls.slice(60).filter(p => p.grade === 'top').length;
  }
  for (let i = 0; i < 20000; i++) {
    sumA += play('A', rngFrom(i * 3 + 5)).pulls.slice(60).filter(p => p.grade === 'top').length;
  }
  const mean = sum / M;
  check('(3) B 61~100회 최고 등급 평균 ≈ 0.40', Math.abs(mean - 0.4) < 0.015, '평균=' + mean.toFixed(4) + ' (이론값 0.4000), 참고: A 평균=' + (sumA / 20000).toFixed(4));
}

// (4) 두 집단의 일반·희귀 시퀀스가 동일
{
  let bad = 0;
  // 같은 회차별 난수를 쓰면 최고 등급이 아닌 칸은 두 집단이 항상 같아야 한다
  for (let i = 0; i < 20000; i++) {
    const seed = i + 7;
    const mk = () => { const r = rngFrom(seed); return () => r(); };
    const a = play('A', mk()).pulls, b = play('B', mk()).pulls;
    const len = Math.min(a.length, b.length);
    for (let k = 0; k < len; k++) {
      if (a[k].grade !== 'top' && b[k].grade !== 'top' && a[k].grade !== b[k].grade) bad++;
    }
  }
  const rare = C.BASE_SEQ.reduce((m, g, k) => { const b = Math.floor(k / 10); m[b] = (m[b] || 0) + (g === 'rare' ? 1 : 0); return m; }, []);
  const okBlocks = rare.every(x => x === 1) && C.BASE_SEQ.length === 100;
  check('(4) 일반·희귀 시퀀스 동일 / 10회마다 희귀 1개', bad === 0 && okBlocks, 'mismatch=' + bad + ', 블록별 희귀=' + rare.join(''));
}

// (5)(6) 보너스는 최고 등급마다 한 번씩, 점수 계산
{
  let bad = 0, withMulti = 0;
  for (let i = 0; i < 20000; i++) {
    const g = i % 2 ? 'A' : 'B';
    const rng = rngFrom(i * 11 + 3);
    const stopAt = [null, 40, 55, 70, 100][i % 5];
    const { st, pulls } = play(g, rng, stopAt);
    const tops = pulls.filter(p => p.grade === 'top').length;
    const expected = (1000 - 10 * pulls.length) + 150 * tops;
    if (st.topCount !== tops) bad++;
    if (C.finalScore(st) !== expected) bad++;
    if (C.finishPayload(st).final_score !== expected) bad++;
    if (tops > 1) withMulti++;
  }
  // 최고 등급이 3번 나오는 극단 케이스 (난수 항상 0 → 61~100회 매 회 최고 등급)
  const all = play('B', () => 0);
  const t = all.pulls.filter(p => p.grade === 'top').length;
  const okAll = t === 40 && C.finalScore(all.st) === 0 + 150 * 40;
  check('(5) 보너스 = 최고 등급마다 정확히 한 번', bad === 0 && okAll, 'violations=' + bad + ', 2개 이상 뽑은 런=' + withMulti + ', 극단(40개) 점수=' + C.finalScore(all.st));
  // (6) 수기 계산 예시
  const s = C.newState(1, 'B'); s.points = 380; s.topCount = 2; s.count = 62;
  check('(6) 점수 = 남은 포인트 + 150×개수', C.finalScore(s) === 680, '380 + 300 = ' + C.finalScore(s));
}

// 추가 규칙 검증: 40회 전 종료 불가 / 40회 후 mid 응답 전 뽑기 불가 / 100회 자동 종료
{
  let st = C.newState(1, 'A'); st.phase = 'play';
  let ok = true;
  for (let i = 0; i < 39; i++) { st = C.doPull(st, Math.random).state; if (C.canQuit(st)) ok = false; }
  const r40 = C.doPull(st, Math.random); st = r40.state;
  ok = ok && r40.needMid && !C.canQuit(st) && C.doPull(st, Math.random) === null && C.quitFree(st) === null;
  st.midDone = true; st.phase = 'play';
  ok = ok && C.canQuit(st);
  const end = play('B', rngFrom(1));
  ok = ok && end.st.count === 100 && end.st.ended && end.st.endReason === 'max_pulls' && end.st.points === 0 && C.doPull(end.st, Math.random) === null;
  check('(7) 40회 전 종료 불가 / 40회 후 응답 전 뽑기 불가 / 100회 자동 종료', ok);
}

console.log(fails ? '\n실패 ' + fails + '건' : '\n모든 검증 통과');
process.exit(fails ? 1 : 0);
