/* 뽑기 규칙과 상태 전이 (순수 로직).
 * 브라우저(app.js)와 node(tests/sim.js)가 같은 코드를 쓴다. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var START_POINTS = 1000;
  var COST = 10;
  var MAX_PULLS = 100;
  var MANDATORY = 40;      // 필수(체험) 구간
  var TOP_FROM = 61;       // 최고 등급이 나올 수 있는 첫 회차
  var TOP_RATE = 0.01;
  var CEILING = 80;        // 집단 A 확정 지급 기준
  var BONUS = 150;

  // 일반/희귀 고정 시퀀스: 10회 묶음마다 희귀 1개, 묶음 안 위치는 고정(두 집단 동일).
  var RARE_OFFSETS = [4, 9, 2, 7, 10, 5, 1, 8, 3, 6];
  var BASE_SEQ = (function () {
    var s = [];
    for (var b = 0; b < 10; b++) {
      for (var i = 1; i <= 10; i++) s.push(i === RARE_OFFSETS[b] ? 'rare' : 'normal');
    }
    return s;
  })();

  function newState(no, group) {
    return {
      v: 1, no: String(no), group: group, phase: 'pre',
      count: 0, points: START_POINTS, sinceTop: 0, topCount: 0, firstTop: null,
      history: [], midDone: false, ended: false, endReason: null
    };
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function canPull(st) {
    if (st.ended) return false;
    if (st.count >= MAX_PULLS) return false;
    if (st.points < COST) return false;
    if (st.count >= MANDATORY && !st.midDone) return false;
    return true;
  }

  function canQuit(st) {
    return !st.ended && st.count >= MANDATORY && st.midDone;
  }

  // 한 번 뽑는다. 결과는 여기서 확정되어 state에 기록된다(새로고침으로 다시 뽑을 수 없음).
  function doPull(st, rng) {
    if (!canPull(st)) return null;
    var s = clone(st);
    var n = s.count + 1;
    var since = s.sinceTop + 1;
    var grade;
    if (s.group === 'A' && since >= CEILING) grade = 'top';
    else if (n >= TOP_FROM && rng() < TOP_RATE) grade = 'top';
    else grade = BASE_SEQ[n - 1];

    s.count = n;
    s.points -= COST;
    s.history.push(grade);
    if (grade === 'top') {
      s.topCount += 1;
      if (s.firstTop === null) s.firstTop = n;
      s.sinceTop = 0;
    } else {
      s.sinceTop = since;
    }
    var needMid = false;
    if (n === MANDATORY && !s.midDone) { needMid = true; s.phase = 'mid'; }
    var quitReason = null;
    if (n >= MAX_PULLS) quitReason = 'max_pulls';
    else if (s.points < COST) quitReason = 'points_zero';
    if (quitReason) { s.ended = true; s.endReason = quitReason; }
    return {
      state: s,
      pull: { round: n, grade: grade, points_left: s.points, since_top: s.sinceTop },
      needMid: needMid,
      quitReason: quitReason
    };
  }

  function quitFree(st) {
    if (!canQuit(st)) return null;
    var s = clone(st);
    s.ended = true; s.endReason = 'free_quit';
    return s;
  }

  function finalScore(st) { return st.points + BONUS * st.topCount; }

  function untilCeiling(st) { return CEILING - st.sinceTop; }

  function finishPayload(st) {
    return {
      total_pulls: st.count,
      extra_pulls: Math.max(0, st.count - MANDATORY),
      top_count: st.topCount,
      first_top_round: st.firstTop,
      final_score: finalScore(st)
    };
  }

  return {
    START_POINTS: START_POINTS, COST: COST, MAX_PULLS: MAX_PULLS, MANDATORY: MANDATORY,
    TOP_FROM: TOP_FROM, TOP_RATE: TOP_RATE, CEILING: CEILING, BONUS: BONUS,
    BASE_SEQ: BASE_SEQ, newState: newState, canPull: canPull, canQuit: canQuit,
    doPull: doPull, quitFree: quitFree, finalScore: finalScore,
    untilCeiling: untilCeiling, finishPayload: finishPayload
  };
});
