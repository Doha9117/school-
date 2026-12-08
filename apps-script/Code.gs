/**
 * 뽑기 실험 기록용 Google Apps Script (스프레드시트에 연결된 스크립트로 붙여 넣기)
 *  - 웹앱: doPost(이벤트 저장), doGet(번호 중복 확인)
 *  - 메뉴: 실험 도구 > 요약 갱신 / 차트 만들기 / 참가자 번호로 삭제
 * 파일 아래쪽의 "순수 함수" 부분은 시트/네트워크에 의존하지 않아 node로 테스트할 수 있다.
 */

// config.js 의 TOKEN 과 같은 값으로 바꾸세요.
var SECRET_TOKEN = '12345qwert';
var SHEET_EVENTS = 'events';

var EVENT_HEADER = ['event_id', 'server_time', 'participant_no', 'grp', 'type', 'client_time', 'payload_json'];
var PARTICIPANT_HEADER = ['번호', '집단', '상태', '총 뽑기', '40회 이후 추가 뽑기', '최고 등급 개수', '첫 최고 등급 회차', '최종 점수',
  '40회 아깝다(1~5)', '계속하는 이유(1~4)', '시나리오(50회)', '시나리오(10회)', '최고 등급 원함', '후회', '만족도',
  '게임 경험', '결제 경험', '충동구매 성향'];
var SHEET_PARTICIPANTS = 'participants';
var SHEET_SUMMARY = 'summary';
var SHEET_RANKING = 'ranking';
var SHEET_CHARTDATA = 'chart_data';
var RANGE_END = 1000; // summary 수식이 참조하는 participants 마지막 행

// ===================== 웹앱 =====================

function doPost(e) {
  try {
    var body = (e && e.postData && e.postData.contents) || '';
    var parsed = parseBody(body);
    var token = (e && e.parameter && e.parameter.token) || parsed.token || '';
    if (String(token) !== String(SECRET_TOKEN)) return textOk_();

    var lock = LockService.getScriptLock();
    lock.waitLock(25000);
    try {
      var sheet = ensureEventsSheet_();
      var last = sheet.getLastRow();
      var existing = {};
      if (last > 1) {
        sheet.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { existing[String(r[0])] = true; });
      }
      var now = new Date().toISOString();
      var rows = buildNewRows(parsed.events, existing, now);
      if (rows.length) {
        var range = sheet.getRange(last + 1, 1, rows.length, EVENT_HEADER.length);
        range.setNumberFormat('@'); // 날짜/숫자 자동 변환 방지
        range.setValues(rows);
      }
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    console.error(err);
  }
  return textOk_();
}

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (p.action === 'exists') {
      if (String(p.token || '') !== String(SECRET_TOKEN)) return jsonOut_({ ok: false });
      var sheet = ensureEventsSheet_();
      var last = sheet.getLastRow();
      var nos = last > 1 ? sheet.getRange(2, 3, last - 1, 1).getValues() : [];
      return jsonOut_({ ok: true, exists: hasParticipant(nos, p.no) });
    }
  } catch (err) {
    console.error(err);
  }
  return textOk_();
}

function textOk_() { return ContentService.createTextOutput('ok'); }
function jsonOut_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function ensureEventsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_EVENTS) || ss.insertSheet(SHEET_EVENTS);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, EVENT_HEADER.length).setValues([EVENT_HEADER]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

// ===================== 메뉴 =====================

function onOpen() {
  SpreadsheetApp.getUi().createMenu('실험 도구')
    .addItem('요약 갱신', 'refreshSummary')
    .addItem('차트 만들기', 'makeCharts')
    .addSeparator()
    .addItem('참가자 번호로 삭제', 'deleteParticipant')
    .addToUi();
}

function readEvents_() {
  var sh = ensureEventsSheet_();
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, EVENT_HEADER.length).getValues().map(rowToEvent);
}

function getOrCreate_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function refreshSummary() {
  var events = readEvents_();
  var parts = buildParticipants(events);

  var sp = getOrCreate_(SHEET_PARTICIPANTS);
  sp.clearContents();
  sp.getRange(1, 1, 1, PARTICIPANT_HEADER.length).setValues([PARTICIPANT_HEADER]).setFontWeight('bold');
  if (parts.length) sp.getRange(2, 1, parts.length, PARTICIPANT_HEADER.length).setValues(parts);
  sp.setFrozenRows(1);

  var ss = getOrCreate_(SHEET_SUMMARY);
  ss.clearContents(); // 차트는 유지
  var grid = buildSummaryGrid();
  ss.getRange(1, 1, grid.length, grid[0].length).setValues(grid);
  ss.getRange(1, 1).setFontWeight('bold').setFontSize(13);
  ss.getRange(3, 1, 1, 3).setFontWeight('bold');
  ss.getRange(SUMMARY_LAYOUT.ratioRows[0], 2, 4, 2).setNumberFormat('0.0%');
  ss.getRange(SUMMARY_LAYOUT.stopRatioRow, 2, 1, 2).setNumberFormat('0.0%');
  ss.getRange(SUMMARY_LAYOUT.chartRatio[0], 6, 5, 2).setNumberFormat('0.0%');
  ss.setColumnWidth(1, 260);

  var sr = getOrCreate_(SHEET_RANKING);
  sr.clearContents();
  var rk = buildRanking(parts);
  sr.getRange(1, 1, 1, 4).setValues([['순위', '번호', '집단', '최종 점수']]).setFontWeight('bold');
  if (rk.length) sr.getRange(2, 1, rk.length, 4).setValues(rk);

  var sc = getOrCreate_(SHEET_CHARTDATA);
  sc.clearContents();
  var cd = buildChartData(parts);
  sc.getRange(1, 1, 1, 3).setValues([['아깝다 점수', 'A집단 추가 뽑기', 'B집단 추가 뽑기']]);
  if (cd.length) sc.getRange(2, 1, cd.length, 3).setValues(cd);

  SpreadsheetApp.getActiveSpreadsheet().toast('요약을 갱신했어요 (참가자 ' + parts.length + '명)', '실험 도구', 4);
}

function makeCharts() {
  refreshSummary();
  var ss = getOrCreate_(SHEET_SUMMARY);
  ss.getCharts().forEach(function (c) { ss.removeChart(c); });
  var L = SUMMARY_LAYOUT;
  var colors = ['#3a5bd9', '#e8590c'];

  ss.insertChart(ss.newChart().setChartType(Charts.ChartType.COLUMN)
    .addRange(ss.getRange(L.chartExtra[0], 5, 2, 3)).setNumHeaders(1)
    .setOption('title', '집단별 평균 추가 뽑기 (40회 이후)').setOption('colors', colors)
    .setPosition(3, 9, 0, 0).setOption('width', 420).setOption('height', 280).build());

  var cd = getOrCreate_(SHEET_CHARTDATA);
  var n = Math.max(2, cd.getLastRow());
  ss.insertChart(ss.newChart().setChartType(Charts.ChartType.SCATTER)
    .addRange(cd.getRange(1, 1, n, 3)).setNumHeaders(1)
    .setOption('title', '아깝다 점수 vs 추가 뽑기').setOption('colors', colors)
    .setOption('hAxis', { title: '아깝다 점수(1~5)', minValue: 0, maxValue: 6 })
    .setOption('vAxis', { title: '추가 뽑기 횟수' })
    .setPosition(18, 9, 0, 0).setOption('width', 420).setOption('height', 300).build());

  ss.insertChart(ss.newChart().setChartType(Charts.ChartType.COLUMN)
    .addRange(ss.getRange(L.chartRatio[0], 5, 5, 3)).setNumHeaders(1)
    .setOption('title', '계속하는 이유 ①~④ 집단별 비율').setOption('colors', colors)
    .setOption('vAxis', { format: 'percent', minValue: 0 })
    .setPosition(34, 9, 0, 0).setOption('width', 420).setOption('height', 280).build());

  ss.insertChart(ss.newChart().setChartType(Charts.ChartType.COLUMN)
    .addRange(ss.getRange(L.chartScenario[0], 5, 3, 3)).setNumHeaders(1)
    .setOption('title', '시나리오 문항 평균 (1~5)').setOption('colors', colors)
    .setOption('vAxis', { minValue: 1, maxValue: 5 })
    .setPosition(49, 9, 0, 0).setOption('width', 420).setOption('height', 280).build());
}

function deleteParticipant() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt('참가자 번호로 삭제', '삭제할 참가자 번호를 입력하세요.', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var no = String(res.getResponseText()).trim();
  if (!no) return;
  var sh = ensureEventsSheet_();
  var last = sh.getLastRow();
  var data = last > 1 ? sh.getRange(2, 1, last - 1, EVENT_HEADER.length).getValues() : [];
  var r = removeParticipantRows(data, no);
  if (!r.removed) { ui.alert('번호 ' + no + ' 의 기록이 없어요.'); return; }
  var ok = ui.alert('삭제 확인', '번호 ' + no + ' 의 기록 ' + r.removed + '줄을 모두 삭제할까요? 되돌릴 수 없어요.', ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    sh.getRange(2, 1, Math.max(1, last - 1), EVENT_HEADER.length).clearContent();
    if (r.kept.length) {
      var range = sh.getRange(2, 1, r.kept.length, EVENT_HEADER.length);
      range.setNumberFormat('@');
      range.setValues(r.kept);
    }
  } finally {
    lock.releaseLock();
  }
  refreshSummary();
  ui.alert('번호 ' + no + ' 의 기록 ' + r.removed + '줄을 삭제했어요.');
}

// ===================== 순수 함수 (node 테스트 대상) =====================

/** 요청 본문 → {events:[...], token:''}. 배열, 단일 객체, {token, events:[...]} 모두 허용. 실패하면 빈 결과. */
function parseBody(contents) {
  var out = { events: [], token: '' };
  var data;
  try { data = JSON.parse(contents); } catch (err) { return out; }
  if (Array.isArray(data)) { out.events = data; return out; }
  if (data && typeof data === 'object') {
    if (data.token !== undefined) out.token = String(data.token);
    if (Array.isArray(data.events)) out.events = data.events;
    else if (data.event_id !== undefined) out.events = [data];
  }
  return out;
}

/** 이벤트 한 건의 형식 검사. 올바르면 정리된 객체, 아니면 null. */
function normalizeEvent(ev) {
  if (!ev || typeof ev !== 'object') return null;
  var id = ev.event_id;
  if (typeof id !== 'string' || !id || id.length > 100) return null;
  if (typeof ev.type !== 'string' || !ev.type || ev.type.length > 40) return null;
  var no = String(ev.participant_no === undefined || ev.participant_no === null ? '' : ev.participant_no).trim();
  if (!/^\d{1,9}$/.test(no)) return null;
  var payload = ev.payload && typeof ev.payload === 'object' ? ev.payload : {};
  return {
    event_id: id,
    participant_no: no,
    grp: ev.grp === 'A' || ev.grp === 'B' ? ev.grp : '',
    type: ev.type,
    client_time: String(ev.client_time || ''),
    payload: payload
  };
}

function eventToRow(ev, serverTime) {
  return [ev.event_id, serverTime, ev.participant_no, ev.grp, ev.type, ev.client_time, JSON.stringify(ev.payload || {})];
}

/** 이미 있는 event_id(existingIds 객체)와 이번 묶음 안의 중복을 건너뛰고 새 행만 만든다. existingIds 는 갱신된다. */
function buildNewRows(events, existingIds, serverTime) {
  var rows = [];
  (events || []).forEach(function (raw) {
    var ev = normalizeEvent(raw);
    if (!ev || existingIds[ev.event_id]) return;
    existingIds[ev.event_id] = true;
    rows.push(eventToRow(ev, serverTime));
  });
  return rows;
}

function hasParticipant(noRows, no) {
  var want = String(no === undefined || no === null ? '' : no).trim();
  if (!want) return false;
  for (var i = 0; i < noRows.length; i++) {
    if (String(noRows[i][0]).trim() === want) return true;
  }
  return false;
}

function rowToEvent(row) {
  var payload = {};
  try { payload = JSON.parse(row[6] || '{}'); } catch (err) { payload = {}; }
  return {
    event_id: String(row[0]), server_time: String(row[1]), participant_no: String(row[2]), grp: String(row[3]),
    type: String(row[4]), client_time: String(row[5]), payload: payload
  };
}

function removeParticipantRows(rows, no) {
  var want = String(no).trim();
  var kept = [], removed = 0;
  rows.forEach(function (r) {
    if (String(r[2]).trim() === want) removed++; else kept.push(r);
  });
  return { kept: kept, removed: removed };
}

var LABEL_EXP = { none: '없음', sometimes: '가끔', often: '자주' };
var LABEL_PAID = { yes: '있음', no: '없음' };

/** 이벤트 목록 → participants 시트 행들 (번호 오름차순). */
function buildParticipants(events) {
  var by = {};
  var seen = {};
  events.forEach(function (ev) {
    if (seen[ev.event_id]) return; // 방어적 중복 제거
    seen[ev.event_id] = true;
    var no = String(ev.participant_no);
    var p = by[no] || (by[no] = { no: no, grp: '', pulls: {}, pre: null, mid: null, post: null, finish: null });
    if (ev.grp && !p.grp) p.grp = ev.grp;
    var pl = ev.payload || {};
    switch (ev.type) {
      case 'pre_survey': p.pre = pl; break;
      case 'pull': if (pl.round) p.pulls[pl.round] = pl; break;
      case 'mid_question': p.mid = pl; break;
      case 'post_survey': p.post = pl; break;
      case 'finish': p.finish = pl; break;
    }
  });
  return Object.keys(by).sort(function (a, b) { return Number(a) - Number(b); }).map(function (no) {
    var p = by[no];
    var rounds = Object.keys(p.pulls).map(Number);
    var maxRound = rounds.length ? Math.max.apply(null, rounds) : 0;
    var tops = rounds.filter(function (r) { return p.pulls[r].grade === 'top'; }).sort(function (a, b) { return a - b; });
    var f = p.finish;
    var total = f ? f.total_pulls : maxRound;
    var extra = f ? f.extra_pulls : Math.max(0, maxRound - 40);
    var topCount = f ? f.top_count : tops.length;
    var firstTop = f ? f.first_top_round : (tops.length ? tops[0] : null);
    var pre = p.pre || {}, mid = p.mid || {}, post = p.post || {};
    return [
      Number(no), p.grp, f ? '완료' : '진행 중', total, extra, topCount, valOrBlank_(firstTop), f ? f.final_score : '',
      valOrBlank_(mid.regret_if_stop), valOrBlank_(mid.reason), valOrBlank_(post.scenario50), valOrBlank_(post.scenario10),
      valOrBlank_(post.want_top), valOrBlank_(post.regret), valOrBlank_(post.satisfaction),
      LABEL_EXP[pre.experience] || '', LABEL_PAID[pre.paid] || '', valOrBlank_(pre.impulse)
    ];
  });
}

function valOrBlank_(v) { return v === undefined || v === null ? '' : v; }

/** 완료한 참가자만, 최종 점수 내림차순. 순위는 RANK.EQ 수식(동점 같은 순위). */
function buildRanking(partRows) {
  var done = partRows.filter(function (r) { return r[2] === '완료' && r[7] !== ''; })
    .sort(function (a, b) { return b[7] - a[7] || a[0] - b[0]; });
  var n = done.length;
  return done.map(function (r, i) {
    return ['=RANK.EQ(D' + (i + 2) + ',$D$2:$D$' + (n + 1) + ',0)', r[0], r[1], r[7]];
  });
}

/** 산점도용: [아깝다, A집단 추가 뽑기, B집단 추가 뽑기] (완료한 참가자). */
function buildChartData(partRows) {
  var out = [];
  partRows.forEach(function (r) {
    if (r[2] !== '완료' || r[8] === '') return;
    out.push([r[8], r[1] === 'A' ? r[4] : '', r[1] === 'B' ? r[4] : '']);
  });
  return out;
}

// ---- summary 시트 (수식) ----
var SUMMARY_LAYOUT = {
  stopRatioRow: 18, ratioRows: [24, 27],
  chartExtra: [3, 4], chartRatio: [6, 10], chartScenario: [12, 14]
};

function pr_(letter) { return SHEET_PARTICIPANTS + '!$' + letter + '$2:$' + letter + '$' + RANGE_END; }

function buildSummaryGrid() {
  var G = function (g) { return '(' + pr_('B') + '="' + g + '")*(' + pr_('C') + '="완료")'; };
  var rows = [];
  var width = 7;
  function put(r, c, v) { while (rows.length < r) rows.push(new Array(width).fill('')); rows[r - 1][c - 1] = v; }
  function perGroup(r, label, fn) { put(r, 1, label); put(r, 2, fn('A')); put(r, 3, fn('B')); }
  var wrapDash = function (f) { return '=IFERROR(' + f + ',"-")'; };

  put(1, 1, '집단 비교 요약 (통계는 "완료"한 참가자 기준)');
  put(2, 1, '"요약 갱신"을 누르면 최신 데이터로 다시 계산돼요.');
  put(3, 1, '항목'); put(3, 2, 'A집단'); put(3, 3, 'B집단');
  perGroup(4, '인원(전체)', function (g) { return '=COUNTIF(' + pr_('B') + ',"' + g + '")'; });
  perGroup(5, '인원(완료)', function (g) { return '=COUNTIFS(' + pr_('B') + ',"' + g + '",' + pr_('C') + ',"완료")'; });

  var metrics = [['총 뽑기', 'D'], ['추가 뽑기(40회 이후)', 'E'], ['최종 점수', 'H'], ['아깝다(40회, 1~5)', 'I']];
  var meanRow = {};
  var r = 6;
  metrics.forEach(function (m) {
    var L = m[1];
    meanRow[L] = r;
    perGroup(r++, m[0] + ' 평균', function (g) { return wrapDash('AVERAGEIFS(' + pr_(L) + ',' + pr_('B') + ',"' + g + '",' + pr_('C') + ',"완료")'); });
    perGroup(r++, m[0] + ' 중앙값', function (g) { return wrapDash('MEDIAN(FILTER(' + pr_(L) + ',' + G(g) + '))'); });
    perGroup(r++, m[0] + ' 최댓값', function (g) { return wrapDash('MAXIFS(' + pr_(L) + ',' + pr_('B') + ',"' + g + '",' + pr_('C') + ',"완료")'); });
  });
  // r == 18
  perGroup(SUMMARY_LAYOUT.stopRatioRow, '40회에서 멈춘 사람 비율(추가 뽑기 0)', function (g) {
    return wrapDash('COUNTIFS(' + pr_('B') + ',"' + g + '",' + pr_('C') + ',"완료",' + pr_('E') + ',0)/COUNTIFS(' + pr_('B') + ',"' + g + '",' + pr_('C') + ',"완료")');
  });

  var reasons = ['① 이미 쓴 게 아까워서', '② 곧 나올 것 같아서', '③ 순위를 올리고 싶어서', '④ 재미있어서'];
  reasons.forEach(function (t, i) {
    perGroup(20 + i, '이유 ' + t + ' (개수)', function (g) {
      return '=COUNTIFS(' + pr_('B') + ',"' + g + '",' + pr_('C') + ',"완료",' + pr_('J') + ',' + (i + 1) + ')';
    });
    perGroup(SUMMARY_LAYOUT.ratioRows[0] + i, '이유 ' + t + ' (비율)', function (g) {
      var col = g === 'A' ? 'B' : 'C';
      return wrapDash(col + (20 + i) + '/' + col + '5');
    });
  });

  perGroup(29, '시나리오(50회) 평균', function (g) { return wrapDash('AVERAGEIFS(' + pr_('K') + ',' + pr_('B') + ',"' + g + '",' + pr_('C') + ',"완료")'); });
  perGroup(30, '시나리오(10회) 평균', function (g) { return wrapDash('AVERAGEIFS(' + pr_('L') + ',' + pr_('B') + ',"' + g + '",' + pr_('C') + ',"완료")'); });

  var ttest = function (L) {
    return '=IFERROR(T.TEST(FILTER(' + pr_(L) + ',' + G('A') + '),FILTER(' + pr_(L) + ',' + G('B') + '),2,3),"표본 부족")';
  };
  put(32, 1, '추가 뽑기 t검정 p값 (양측, Welch)'); put(32, 2, ttest('E'));
  put(33, 1, '아깝다 점수 t검정 p값 (양측, Welch)'); put(33, 2, ttest('I'));
  put(34, 1, '※ 표본이 작으면 참고용입니다. p값만으로 결론 내리지 말고 분포(차트)도 함께 보세요.');

  // 차트용 작은 표 (E:G)
  var ce = SUMMARY_LAYOUT.chartExtra[0];
  put(ce, 5, ''); put(ce, 6, 'A집단'); put(ce, 7, 'B집단');
  put(ce + 1, 5, '평균 추가 뽑기'); put(ce + 1, 6, '=B' + meanRow.E); put(ce + 1, 7, '=C' + meanRow.E);
  var cr = SUMMARY_LAYOUT.chartRatio[0];
  put(cr, 5, '이유 비율'); put(cr, 6, 'A집단'); put(cr, 7, 'B집단');
  ['①', '②', '③', '④'].forEach(function (t, i) {
    put(cr + 1 + i, 5, '이유 ' + t);
    put(cr + 1 + i, 6, '=B' + (SUMMARY_LAYOUT.ratioRows[0] + i));
    put(cr + 1 + i, 7, '=C' + (SUMMARY_LAYOUT.ratioRows[0] + i));
  });
  var cs = SUMMARY_LAYOUT.chartScenario[0];
  put(cs, 5, '시나리오 평균'); put(cs, 6, 'A집단'); put(cs, 7, 'B집단');
  put(cs + 1, 5, '50회 뽑고 30회 남음'); put(cs + 1, 6, '=B29'); put(cs + 1, 7, '=C29');
  put(cs + 2, 5, '10회 뽑고 30회 남음'); put(cs + 2, 6, '=B30'); put(cs + 2, 7, '=C30');

  rows.forEach(function (row) { while (row.length < width) row.push(''); });
  return rows;
}
