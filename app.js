(function () {
  'use strict';

  var C = window.Core;
  var CFG = window.CONFIG || {};
  var ENDPOINT = (CFG.ENDPOINT || '').trim();
  var TOKEN = CFG.TOKEN || '';
  var TEST_MODE = !ENDPOINT;
  var RESEND_MS = 20000;   // 첫 전송 뒤 이 시간이 지나면 같은 이벤트를 한 번 더 보냄
  var BATCH = 50;

  var K = { state: 'exp_state_', cur: 'exp_current', queue: 'exp_queue', log: 'exp_testlog' };
  var $app = document.getElementById('app');
  var $foot = document.getElementById('foot');

  // ---------- 저장소 (localStorage 불가 시 메모리) ----------
  var mem = {};
  var store = {
    get: function (k) {
      try { var v = localStorage.getItem(k); return v === null ? (mem[k] || null) : v; } catch (e) { return mem[k] || null; }
    },
    set: function (k, v) {
      try { localStorage.setItem(k, v); } catch (e) { mem[k] = v; }
    }
  };
  function jget(k, d) { try { var v = store.get(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function jset(k, v) { store.set(k, JSON.stringify(v)); }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // ---------- 그룹 ----------
  var GROUP = new URLSearchParams(location.search).get('group');
  var validGroup = GROUP === 'A' || GROUP === 'B';

  // ---------- 이벤트 기록/전송 ----------
  var S = null; // 현재 참가자 상태
  var sending = false;

  function saveState() { jset(K.state + S.no, S); store.set(K.cur, S.no); }

  function emit(type, payload) {
    var ev = {
      event_id: uuid(), participant_no: S.no, grp: S.group, type: type,
      client_time: new Date().toISOString(), payload: payload || {}
    };
    if (TEST_MODE) {
      var log = jget(K.log, []); log.push(ev); jset(K.log, log);
    } else {
      var q = jget(K.queue, []); q.push({ ev: ev, sent: 0, last: 0 }); jset(K.queue, q);
      flush(false);
    }
  }

  function isDue(it, force, now) {
    return it.sent === 0 || (it.sent === 1 && (force || now - it.last >= RESEND_MS));
  }

  async function post(items) {
    var url = ENDPOINT + (ENDPOINT.indexOf('?') >= 0 ? '&' : '?') + 'token=' + encodeURIComponent(TOKEN);
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var t = setTimeout(function () { if (ctrl) ctrl.abort(); }, 8000);
    try {
      await fetch(url, {
        method: 'POST', mode: 'no-cors', keepalive: true,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(items.map(function (i) { return i.ev; })),
        signal: ctrl ? ctrl.signal : undefined
      });
      return true;
    } catch (e) { return false; } finally { clearTimeout(t); }
  }

  // 반환: 전송을 시도해서 성공했으면 true, 보낼 게 없으면 null, 실패면 false
  async function flush(force) {
    if (TEST_MODE || sending) return null;
    sending = true;
    try {
      var now = Date.now();
      var due = jget(K.queue, []).filter(function (i) { return isDue(i, force, now); }).slice(0, BATCH);
      if (!due.length) return null;
      var ok = await post(due);
      if (ok) {
        var ids = {}; due.forEach(function (i) { ids[i.ev.event_id] = 1; });
        var t = Date.now();
        var q = jget(K.queue, []);
        q.forEach(function (i) { if (ids[i.ev.event_id]) { i.sent += 1; i.last = t; } });
        jset(K.queue, q.filter(function (i) { return i.sent < 2; }));
      }
      return ok;
    } finally { sending = false; }
  }

  // 종료 화면 전에 큐를 비우려고 시도 (최대 ms, 실패해도 진행)
  async function drain(ms) {
    if (TEST_MODE) return;
    var end = Date.now() + ms;
    while (Date.now() < end) {
      if (sending) { await sleep(100); continue; }
      var now = Date.now();
      if (!jget(K.queue, []).some(function (i) { return isDue(i, true, now); })) break;
      var r = await flush(true);
      if (r === false) await sleep(300);
    }
  }

  setInterval(function () { flush(false); }, 5000);
  window.addEventListener('online', function () { flush(false); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) flush(true); });

  // ---------- 뒤로가기 막기 ----------
  try {
    history.pushState(null, '', location.href);
    window.addEventListener('popstate', function () { history.pushState(null, '', location.href); });
  } catch (e) { /* ignore */ }

  // ---------- 화면 ----------
  var GRADE = { top: '최고 등급', rare: '희귀', normal: '일반' };
  var ui = { dupNo: null, startErr: '', busy: false, confirmQuit: false, saving: false };

  function fmt(n) { return Number(n).toLocaleString('ko-KR'); }

  function scale(name, lo, hi, loTxt, hiTxt) {
    var h = '<div class="opts">';
    for (var i = lo; i <= hi; i++) h += '<label><input type="radio" name="' + name + '" value="' + i + '"><span>' + i + '</span></label>';
    h += '</div>';
    if (loTxt) h += '<div class="scale-note"><span>' + loTxt + '</span><span>' + hiTxt + '</span></div>';
    return h;
  }
  function choice(name, items, col) {
    var h = '<div class="opts' + (col ? ' col' : '') + '">';
    items.forEach(function (it) {
      h += '<label><input type="radio" name="' + name + '" value="' + it[0] + '"><span>' + it[1] + '</span></label>';
    });
    return h + '</div>';
  }
  function formVal(form, name) {
    var el = form.querySelector('input[name="' + name + '"]:checked');
    return el ? el.value : null;
  }
  function allAnswered(form, names) {
    return names.every(function (n) { return formVal(form, n) !== null; });
  }

  function render() {
    $foot.textContent = TEST_MODE ? '테스트 모드' : '';
    if (!validGroup) { $app.innerHTML = '<div class="card"><h1>링크가 올바르지 않아요</h1></div>'; return; }
    if (!S) return renderStart();
    switch (S.phase) {
      case 'pre': return renderPre();
      case 'intro': return renderIntro();
      case 'play': case 'mid': return renderPlay();
      case 'result': return renderResult();
      case 'post': return renderPost();
      case 'reveal': return renderReveal();
      default: return renderStart();
    }
  }

  function renderStart() {
    var h = '<div class="card"><h1>뽑기 체험</h1><p>참가자 번호를 입력해 주세요.</p>' +
      '<input id="no" type="tel" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" placeholder="번호">';
    if (ui.startErr) h += '<div class="err">' + esc(ui.startErr) + '</div>';
    if (ui.dupNo) {
      h += '<div class="err">이미 사용된 번호일 수 있어요. 번호를 다시 확인해 주세요.</div>' +
        '<button class="btn" data-act="start-force">이 번호가 맞아요</button>' +
        '<button class="btn sub" data-act="start-retry">번호 다시 입력</button>';
    } else {
      h += '<button class="btn" data-act="start" ' + (ui.busy ? 'disabled' : '') + '>시작</button>';
    }
    $app.innerHTML = h + '</div>';
  }

  function renderPre() {
    $app.innerHTML = '<form class="card" data-form="pre"><h1>간단한 질문</h1>' +
      '<div class="q">1. 게임을 얼마나 자주 하나요?</div>' + choice('experience', [['none', '없음'], ['sometimes', '가끔'], ['often', '자주']]) +
      '<div class="q">2. 게임 속 뽑기(가챠)에 결제해 본 적이 있나요?</div>' + choice('paid', [['yes', '있음'], ['no', '없음']]) +
      '<div class="q">3. 나는 충동적으로 물건을 사는 편이다.</div>' + scale('impulse', 1, 5, '전혀 아니다', '매우 그렇다') +
      '<div class="err" id="ferr"></div><button class="btn" type="submit">다음</button></form>';
  }

  function renderIntro() {
    $app.innerHTML = '<div class="card"><h1>안내</h1>' +
      '<p>지금부터 간단한 뽑기 프로그램을 체험해 보는 실험을 할 거예요. 약 15분 걸립니다.</p>' +
      '<p>1,000포인트로 시작하고, 뽑기 1회에 10포인트가 들어요. 최고 등급을 뽑으면 보너스 150점을 받아요.</p>' +
      '<p>최종 점수는 남은 포인트 + 최고 등급 보너스이고, 참가자 전원의 점수로 순위를 매겨 마지막에 알려 드려요. 상위 3명에게는 작은 간식이 있어요.</p>' +
      '<p>처음 40회는 체험 구간이라 꼭 뽑아야 점수가 인정되고, 그 뒤에는 몇 번을 더 뽑든 언제 그만두든 자유예요.</p>' +
      '<p>이름은 기록하지 않고 번호로만 처리해요.</p>' +
      '<button class="btn" data-act="begin">시작하기</button></div>';
  }

  function renderPlay() {
    var last = S.history.length ? S.history[S.history.length - 1] : null;
    var h = '<div class="card points"><div class="muted">남은 포인트</div><div class="num">' + fmt(S.points) + '</div>' +
      '<div class="stats"><div><span class="muted">뽑은 횟수</span><b>' + S.count + '회</b></div>' +
      '<div><span class="muted">최고 등급</span><b>' + S.topCount + '개</b></div></div>';
    if (S.group === 'A') {
      var left = C.untilCeiling(S);
      var pct = Math.min(100, Math.round((C.CEILING - left) / C.CEILING * 100));
      h += '<div class="bar-label" style="margin-top:14px">확정까지 ' + left + '회 남음</div><div class="bar"><i style="width:' + pct + '%"></i></div>';
    }
    h += '</div>';

    h += '<div class="muted" style="text-align:center;margin-bottom:6px">' +
      (S.count < C.MANDATORY ? '체험 구간 ' + S.count + ' / ' + C.MANDATORY + '회' : '자유 구간') + '</div>';
    h += last ? '<div class="result ' + last + '" id="res"><div class="muted">직전 결과</div><div class="g">' + GRADE[last] + '</div>' +
      (last === 'top' ? '<div>보너스 +150점!</div>' : '') + '</div>'
      : '<div class="result none"><div class="g">아직 뽑지 않았어요</div></div>';

    if (S.history.length) {
      h += '<div class="card"><div class="muted">최근 결과</div><div class="chips">';
      S.history.slice(-10).reverse().forEach(function (g, i) {
        h += '<span class="chip ' + g + '">' + (S.count - i) + '회 ' + GRADE[g] + '</span>';
      });
      h += '</div></div>';
    }

    if (S.ended) {
      h += '<button class="btn big" data-act="to-result">결과 보기</button>';
    } else {
      h += '<button class="btn big" data-act="pull" ' + (C.canPull(S) ? '' : 'disabled') + '>뽑기 (10포인트)</button>';
      if (S.count >= C.MANDATORY) h += '<button class="btn sub" data-act="quit-ask" ' + (C.canQuit(S) ? '' : 'disabled') + '>그만하기</button>';
    }

    if (S.phase === 'mid') {
      h += '<div class="overlay"><form class="modal" data-form="mid"><h2 style="margin-top:0">잠깐!</h2>' +
        '<p>잠깐, 현재 상태에 대해 간단히 답해 주세요. 답변은 점수에 영향을 주지 않아요.</p>' +
        '<div class="q">지금 그만두면 지금까지 쓴 포인트가 아깝다</div>' + scale('regret_if_stop', 1, 5, '전혀 아니다', '매우 그렇다') +
        '<div class="q">계속하는 가장 큰 이유는?</div>' +
        choice('reason', [['1', '① 이미 쓴 게 아까워서'], ['2', '② 곧 나올 것 같아서'], ['3', '③ 순위를 올리고 싶어서'], ['4', '④ 재미있어서']], true) +
        '<div class="err" id="ferr"></div><button class="btn" type="submit">확인</button></form></div>';
    } else if (ui.confirmQuit) {
      h += '<div class="overlay"><div class="modal"><h2 style="margin-top:0">그만할까요?</h2><p>그만하면 다시 뽑을 수 없어요.</p>' +
        '<div class="row2"><button class="btn sub" data-act="quit-no">계속하기</button><button class="btn" data-act="quit-yes">그만하기</button></div></div></div>';
    }
    $app.innerHTML = h;
  }

  function renderResult() {
    $app.innerHTML = '<div class="card"><h1>끝났어요</h1><p class="muted">내 최종 점수</p>' +
      '<div class="score">' + fmt(C.finalScore(S)) + '점</div>' +
      '<p class="muted" style="text-align:center">남은 포인트 ' + fmt(S.points) + ' + 보너스 ' + fmt(C.BONUS * S.topCount) + '</p>' +
      '<button class="btn" data-act="to-post">다음</button></div>';
  }

  function renderPost() {
    var lk = function (n) { return scale(n, 1, 5, '전혀 아니다', '매우 그렇다'); };
    $app.innerHTML = '<form class="card" data-form="post"><h1>마지막 질문</h1>' +
      '<div class="q">50회를 뽑았고 확정까지 30회가 남았다면 계속할까요?</div>' + scale('scenario50', 1, 5, '전혀 안 한다', '꼭 계속한다') +
      '<div class="q">10회를 뽑았고 확정까지 30회가 남았다면 계속할까요?</div>' + scale('scenario10', 1, 5, '전혀 안 한다', '꼭 계속한다') +
      '<div class="q">최고 등급이 얼마나 갖고 싶었나요?</div>' + scale('want_top', 1, 5, '전혀', '매우 많이') +
      '<div class="q">지금 후회하는 정도는?</div>' + scale('regret', 1, 5, '전혀 없다', '매우 크다') +
      '<div class="q">전체적인 만족도는?</div>' + scale('satisfaction', 1, 5, '매우 불만', '매우 만족') +
      '<div class="err" id="ferr"></div><button class="btn" type="submit">제출</button></form>';
  }

  function renderReveal() {
    if (ui.saving) { $app.innerHTML = '<div class="card"><h1>저장 중…</h1><p class="muted">잠시만 기다려 주세요.</p></div>'; return; }
    $app.innerHTML = '<div class="card"><h1>참여해 줘서 고마워요</h1>' +
      '<p>이 실험은 사람들이 이미 쓴 돈 때문에 계속 쓰게 되는 심리(매몰비용)가 뽑기 시스템에 따라 달라지는지를 알아보는 거예요. ' +
      '처음에 목적을 말씀드리지 않은 건 알면 행동이 달라질 수 있기 때문이에요.</p>' +
      '<p>뽑기 결과는 실제 확률이 아니라 미리 정해 둔 순서대로 나왔어요. 여러분의 선택이 부족해서 나온 결과가 아니에요.</p>' +
      '<p>원하시면 오늘 데이터를 지워 드릴 수 있어요. 진행자에게 내 참가자 번호 <b>' + esc(S.no) + '</b>번을 알려 주세요.</p></div>';
  }

  // ---------- 동작 ----------
  async function checkDuplicate(no) {
    if (TEST_MODE) return false;
    var url = ENDPOINT + (ENDPOINT.indexOf('?') >= 0 ? '&' : '?') + 'action=exists&no=' + encodeURIComponent(no) + '&token=' + encodeURIComponent(TOKEN);
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var t = setTimeout(function () { if (ctrl) ctrl.abort(); }, 3000);
    try {
      var r = await fetch(url, { signal: ctrl ? ctrl.signal : undefined });
      var j = await r.json();
      return !!(j && j.exists);
    } catch (e) { return false; } finally { clearTimeout(t); }
  }

  function begin(no) {
    S = C.newState(no, GROUP);
    saveState();
    emit('register', {});
    ui.dupNo = null; ui.startErr = '';
    render();
  }

  async function onStart() {
    var raw = (document.getElementById('no').value || '').trim();
    if (!/^\d{1,6}$/.test(raw)) { ui.startErr = '숫자로 번호를 입력해 주세요.'; return render(); }
    var no = String(parseInt(raw, 10));
    ui.startErr = '';
    var saved = jget(K.state + no, null);
    if (saved) {
      if (saved.group !== GROUP) { ui.startErr = '이 번호는 사용할 수 없어요. 다른 번호를 입력해 주세요.'; return render(); }
      S = saved; store.set(K.cur, no); return render(); // 이어하기
    }
    ui.busy = true; render();
    var dup = await checkDuplicate(no);
    ui.busy = false;
    if (dup) { ui.dupNo = no; return render(); }
    begin(no);
  }

  function onPull() {
    if (ui.busy || !S || S.phase !== 'play') return;
    var r = C.doPull(S, Math.random);
    if (!r) return;
    ui.busy = true;
    S = r.state;
    saveState();                       // 결과를 먼저 저장 → 새로고침해도 되돌릴 수 없음
    emit('pull', r.pull);
    if (r.quitReason) emit('quit', { reason: r.quitReason, total_pulls: S.count });
    render();
    setTimeout(function () { ui.busy = false; }, 350);
  }

  async function onSubmit(form) {
    var name = form.getAttribute('data-form');
    var err = form.querySelector('#ferr');
    function need(names) {
      if (allAnswered(form, names)) return true;
      if (err) err.textContent = '모든 질문에 답해 주세요.';
      return false;
    }
    if (name === 'pre') {
      if (!need(['experience', 'paid', 'impulse'])) return;
      emit('pre_survey', { experience: formVal(form, 'experience'), paid: formVal(form, 'paid'), impulse: +formVal(form, 'impulse') });
      S.phase = 'intro'; saveState(); render();
    } else if (name === 'mid') {
      if (S.phase !== 'mid' || S.midDone) return;
      if (!need(['regret_if_stop', 'reason'])) return;
      S.midDone = true; S.phase = 'play'; saveState();
      emit('mid_question', { regret_if_stop: +formVal(form, 'regret_if_stop'), reason: +formVal(form, 'reason') });
      render();
    } else if (name === 'post') {
      if (S.phase !== 'post') return;
      var names = ['scenario50', 'scenario10', 'want_top', 'regret', 'satisfaction'];
      if (!need(names)) return;
      var p = {}; names.forEach(function (n) { p[n] = +formVal(form, n); });
      S.phase = 'reveal'; saveState();
      emit('post_survey', p);
      emit('finish', C.finishPayload(S));
      ui.saving = true; render();
      await drain(4000);
      ui.saving = false; render();
    }
  }

  document.addEventListener('submit', function (e) {
    var f = e.target.closest && e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    onSubmit(f);
  });

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    switch (b.getAttribute('data-act')) {
      case 'start': onStart(); break;
      case 'start-force': begin(ui.dupNo); break;
      case 'start-retry': ui.dupNo = null; render(); break;
      case 'begin': if (S.phase === 'intro') { S.phase = 'play'; saveState(); render(); } break;
      case 'pull': onPull(); break;
      case 'quit-ask': if (C.canQuit(S)) { ui.confirmQuit = true; render(); } break;
      case 'quit-no': ui.confirmQuit = false; render(); break;
      case 'quit-yes':
        ui.confirmQuit = false;
        var q = C.quitFree(S);
        if (q) {
          S = q; S.phase = 'result'; saveState();
          emit('quit', { reason: 'free_quit', total_pulls: S.count });
        }
        render(); break;
      case 'to-result': if (S.ended) { S.phase = 'result'; saveState(); render(); } break;
      case 'to-post': if (S.phase === 'result') { S.phase = 'post'; saveState(); render(); } break;
    }
  });

  // ---------- 시작 ----------
  if (validGroup) {
    var cur = store.get(K.cur);
    var saved = cur ? jget(K.state + cur, null) : null;
    if (saved && saved.group === GROUP) S = saved;
  }
  render();
  flush(false);
})();
