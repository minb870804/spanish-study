// AI 일정 API(functions/agent-api.js)를 실제 Firestore 에뮬레이터(127.0.0.1:8080, demo-minb)에서 확인한다.
// 앱의 저장 코드(js/day-months.js)로 만든 문서를 API가 고치고, 그 결과를 다시 앱 코드로 읽는다.
// 실행: MINB_SDK=<firebase-admin@13.10.0 설치 폴더> node tests/agent-api.cjs
const guard = require('./emulator-guard.cjs'); // 어떤 SDK 보다 먼저
const path = require('node:path');
const Module = require('node:module');
const assert = require('node:assert/strict');
const { test, before, beforeEach, after } = require('node:test');
const root = process.env.MINB_ROOT || path.join(__dirname, '..');
const sdkRequire = Module.createRequire(path.join(path.resolve(process.env.MINB_SDK), 'package.json'));
const DayMonths = require(path.join(root, 'js', 'day-months.js'));
const { monthEvents } = require(path.join(root, 'functions', 'gcal-events.js'));

let db, gcf, api, gcal;
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }

before(async () => {
  await guard.selfCheck();
  gcf = sdkRequire('@google-cloud/firestore');
  db = new gcf.Firestore({ projectId: guard.PROJECT, host: guard.HOST, port: guard.PORT, ssl: false, customHeaders: { Authorization: 'Bearer owner' } });
  const fakes = {
    'firebase-functions/v2/https': { onCall: (o, fn) => fn, onRequest: (o, fn) => fn, HttpsError },
    'firebase-functions/v2/firestore': { onDocumentWritten: (o, fn) => fn },
    'firebase-functions/v2/scheduler': { onSchedule: (o, fn) => fn },
    'firebase-functions': { logger: { info() {}, warn() {}, error: (...a) => console.error(...a) } },
    'firebase-admin/firestore': { getFirestore: () => db, FieldValue: gcf.FieldValue, FieldPath: gcf.FieldPath }
  };
  const original = Module._load;
  Module._load = function (request, ...rest) { return fakes[request] || original.call(this, request, ...rest); };
  try { api = require(path.join(root, 'functions', 'agent-api.js')); gcal = require(path.join(root, 'functions', 'gcal.js')); } finally { Module._load = original; }
});
after(() => db.terminate());

const DAY = '2099-03-10';
const stored = (...todos) => DayMonths.toStored({ todos, notes: { etc: '하루 메모' } });
const todo = (id, extra = {}) => ({ id, text: id, done: false, by: 'A', visibility: 'private', cat: 'wk', catName: '업무', catColor: '#6a4fb6', time: '', location: '', ...extra });
let key, readKey;

beforeEach(async () => {
  await fetch(`http://${guard.EMULATOR}/emulator/v1/projects/${guard.PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await db.doc('users/A').set({ spaceId: 'S', dayStorage: 2, diary: '비밀 일기', personalRecurring: [{ id: 'r1', text: '운동', days: [2], startDate: '2099-03-01' }] });
  await db.doc('users/B').set({ spaceId: 'S', dayStorage: 2 });
  await db.doc('spaces/S').set({ members: ['A', 'B'], dayStorage: 2, recurring: [] });
  await db.doc('users/A/dayMonths/2099-03').set({ entries: { [DAY]: { ...stored(todo('t1', { time: '10:00', endTime: '11:00' }), todo('t2')), recDone: { r1: true } } } });
  await db.doc('users/B/dayMonths/2099-03').set({ entries: { [DAY]: stored(todo('b1')) } });
  await db.doc('spaces/S/dayMonths/2099-03').set({ entries: { [DAY]: stored(todo('s1', { visibility: 'shared' })) } });
  key = (await api.agentKeyCreate({ auth: { uid: 'A' }, data: { label: '클로드', write: true } })).key;
  readKey = (await api.agentKeyCreate({ auth: { uid: 'A' }, data: { label: '피클' } })).key;
});

async function http(method, url, body, token = key) {
  const u = new URL(url, 'http://x');
  let status, json;
  const res = { set() {}, status(s) { status = s; return res; }, json(j) { json = JSON.parse(JSON.stringify(j)); } };
  await api.agentApi({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), body, headers: token ? { authorization: `Bearer ${token}` } : {} }, res);
  return { status, ...json };
}
const month = async (m = '2099-03') => (await db.doc(`users/A/dayMonths/${m}`).get()).data()?.entries || {};
const appDay = async (d = DAY) => DayMonths.fromStored((await month(d.slice(0, 7)))[d]);
const logs = async () => (await db.collection('agentAccounts/A/logs').get()).docs.map(d => d.data());

test('키: 원문은 저장하지 않고, 없는·끊긴 키는 막고, 남의 키는 못 끊는다', async () => {
  const docs = (await db.collection('agentKeys').get()).docs;
  assert.equal(docs.length, 2);
  assert.ok(!JSON.stringify(docs.map(d => [d.id, d.data()])).includes(key));
  assert.equal((await http('GET', '/v1/me', undefined, null)).status, 401);
  assert.equal((await http('GET', '/v1/me', undefined, 'minb_' + 'x'.repeat(43))).status, 401);
  const me = await http('GET', '/v1/me');
  assert.equal(me.write, true); assert.deepEqual(me.categories, ['운동', '자기계발', '업무', '기타']);
  const { keys } = await api.agentKeyList({ auth: { uid: 'A' } });
  assert.ok(keys[0].lastUsedAt && !('uid' in keys[0]));
  await assert.rejects(api.agentKeyRevoke({ auth: { uid: 'B' }, data: { keyId: keys[0].keyId } }), { code: 'not-found' });
  await api.agentKeyRevoke({ auth: { uid: 'A' }, data: { keyId: keys[0].keyId } });
  assert.equal((await http('GET', '/v1/me')).status, 401);
  await assert.rejects(api.agentKeyCreate({ data: { label: 'x' } }), { code: 'unauthenticated' });
  await assert.rejects(api.agentKeyCreate({ auth: { uid: 'A' }, data: { label: '피클' } }), { code: 'already-exists' });
});

test('조회: 개인·공유·반복을 보여 주고 남의 개인 일정과 일기는 빠진다', async () => {
  const { events } = await http('GET', `/v1/events?from=${DAY}&to=${DAY}`, undefined, readKey);
  assert.deepEqual(events.map(e => [e.id, e.scope, !!e.recurring, e.done]).sort(), [['r1', 'personal', true, true], ['s1', 'shared', false, false], ['t1', 'personal', false, false], ['t2', 'personal', false, false]]);
  assert.ok(!JSON.stringify(events).includes('비밀') && !JSON.stringify(events).includes('메모'));
  assert.equal((await http('GET', `/v1/events?from=${DAY}&to=${DAY}&q=T1`)).events.length, 1);
  await db.doc('spaces/S').update({ members: ['B'] });
  assert.equal((await http('GET', `/v1/events?from=${DAY}&to=${DAY}&scope=shared`)).events.length, 0);
  for (const q of ['', '?from=2099-02-30&to=2099-03-01', '?from=2099-03-02&to=2099-03-01', '?from=2098-01-01&to=2099-12-31', `?from=${DAY}&to=${DAY}&scope=x`]) assert.equal((await http('GET', '/v1/events' + q)).status, 400);
});

test('기간 일정은 중간 날짜만 조회해도 보인다', async () => {
  await http('POST', '/v1/events', { text: '여행', date: '2099-04-29', endDate: '2099-05-02' });
  const { events } = await http('GET', '/v1/events?from=2099-05-01&to=2099-05-01&scope=personal');
  assert.deepEqual(events.map(e => [e.text, e.date, e.endDate]), [['여행', '2099-04-29', '2099-05-02']]);
});

test('추가: 앱과 같은 모양, 기존 일정·메모 보존, 같은 요청은 한 번만', async () => {
  const body = { text: ' 병원\n예약 ', date: DAY, time: '14:00', category: '업무', requestKey: 'same-request-1' };
  const a = await http('POST', '/v1/events', body), b = await http('POST', '/v1/events', body);
  assert.equal(a.status, 200); assert.equal(a.event.id, b.event.id);
  const day = await appDay();
  assert.deepEqual(day.todos.map(t => t.text), ['t1', 't2', '병원 예약']);
  assert.deepEqual(day.notes, { etc: '하루 메모' }); assert.deepEqual(day.recDone, { r1: true });
  const t = day.todos[2];
  assert.equal(t.by, 'A'); assert.equal(t.visibility, 'private'); assert.equal(t.catColor, '#6a4fb6');
  assert.equal(t.remindAtMs, Date.parse(`${DAY}T08:00:00+09:00`));
  assert.equal((await logs()).length, 1);
  assert.equal(Object.keys(monthEvents('user:A', await month())).length, 3);
  const fresh = await http('POST', '/v1/events', { text: '새 달', date: '2099-07-01', reminderTime: null });
  assert.equal(fresh.status, 200);
  assert.equal((await appDay('2099-07-01')).todos[0].remindAtMs, undefined);
});

test('수정·완료·날짜 이동: 달이 바뀌어도 한 곳에만 남고 알림도 따라간다', async () => {
  await http('PATCH', `/v1/events/${DAY}/t1`, { reminderTime: '09:00', done: true, notes: '준비물' });
  let day = await appDay();
  assert.deepEqual(day.todos.map(t => t.id), ['t1', 't2']);
  assert.equal(day.todos[0].doneBy, 'A'); assert.equal(day.todos[0].endTime, '11:00');
  const moved = await http('PATCH', `/v1/events/${DAY}/t1`, { date: '2099-04-01', done: false });
  assert.equal(moved.event.date, '2099-04-01');
  assert.deepEqual((await appDay()).todos.map(t => t.id), ['t2']);
  const t = (await appDay('2099-04-01')).todos[0];
  assert.equal(t.remindAtMs, Date.parse('2099-04-01T09:00:00+09:00')); assert.equal(t.doneAt, undefined);
  await http('PATCH', `/v1/events/${DAY}/t2`, { date: '2099-03-11' });
  assert.deepEqual((await appDay()).todos, []);
  assert.deepEqual((await appDay('2099-03-11')).todos.map(x => x.id), ['t2']);
  const past = await http('PATCH', '/v1/events/2099-04-01/t1', { date: '2020-01-01' });
  assert.equal(past.event.reminderTime, undefined);
});

test('기간 일정을 옮기면 길이가 유지되고 null이면 하루 일정이 된다', async () => {
  const { event } = await http('POST', '/v1/events', { text: '출장', date: '2099-03-30', endDate: '2099-04-01' });
  const moved = await http('PATCH', `/v1/events/2099-03-30/${event.id}`, { date: '2099-04-05' });
  assert.equal(moved.event.endDate, '2099-04-07');
  const one = await http('PATCH', `/v1/events/2099-04-05/${event.id}`, { endDate: null });
  assert.equal(one.event.endDate, undefined);
});

test('삭제: 그 일정만 지우고 내용은 기록에 남는다', async () => {
  const r = await http('DELETE', `/v1/events/${DAY}/t1`);
  assert.equal(r.deleted.text, 't1');
  assert.deepEqual((await month())[DAY].todoOrder, ['t2']);
  assert.deepEqual((await appDay()).todos.map(t => t.id), ['t2']);
  assert.equal((await http('DELETE', `/v1/events/${DAY}/t1`)).status, 404);
  const { changes } = await http('GET', '/v1/changes');
  assert.equal(changes[0].action, 'delete'); assert.equal(changes[0].agent, '클로드'); assert.equal(changes[0].before.time, '10:00');
});

test('권한: 읽기 전용 키, 공유·반복·남의 일정은 못 바꾼다', async () => {
  const before = JSON.stringify([(await db.doc('spaces/S/dayMonths/2099-03').get()).data(), (await db.doc('users/B/dayMonths/2099-03').get()).data(), await month()]);
  assert.equal((await http('POST', '/v1/events', { text: 'x', date: DAY }, readKey)).status, 403);
  assert.equal((await http('DELETE', `/v1/events/${DAY}/t1`, undefined, readKey)).status, 403);
  for (const id of ['s1', 'b1', 'r1', '__proto__', 'constructor']) {
    assert.equal((await http('PATCH', `/v1/events/${DAY}/${id}`, { text: 'x' })).status, 404);
    assert.equal((await http('DELETE', `/v1/events/${DAY}/${id}`)).status, 404);
  }
  assert.equal(JSON.stringify([(await db.doc('spaces/S/dayMonths/2099-03').get()).data(), (await db.doc('users/B/dayMonths/2099-03').get()).data(), await month()]), before);
  assert.equal((await logs()).length, 0);
});

test('잘못된 입력은 400이고 아무것도 쓰지 않는다', async () => {
  const cases = [null, {}, { text: 'x' }, { text: '', date: DAY }, { text: 'x', date: '2099-13-01' }, { text: 'x', date: DAY, time: '25:00' }, { text: 'x', date: DAY, endTime: '10:00' },
    { text: 'x', date: DAY, time: '10:00', endTime: '09:00' }, { text: 'x', date: DAY, endDate: '2099-03-01' }, { text: 'x', date: DAY, visibility: 'shared' }, { text: 'x', date: DAY, category: '없음' },
    { text: 'x', date: '2020-01-01', reminderTime: '09:00' }, { text: 'x', date: DAY, allDay: true, time: '10:00' }, { text: 'x', date: DAY, requestKey: '../a' }];
  for (const body of cases) assert.equal((await http('POST', '/v1/events', body)).status, 400, JSON.stringify(body));
  assert.equal((await http('PATCH', `/v1/events/${DAY}/t1`, {})).status, 400);
  assert.equal((await logs()).length, 0);
  await db.doc('users/A').update({ dayStorage: 1 });
  assert.equal((await http('POST', '/v1/events', { text: 'x', date: DAY })).status, 409);
});

test('동시에 추가해도 모두 남는다', async () => {
  const results = await Promise.all([1, 2, 3, 4].map(n => http('POST', '/v1/events', { text: `동시${n}`, date: DAY })));
  assert.ok(results.every(r => r.status === 200));
  assert.equal((await appDay()).todos.length, 6);
  assert.equal((await month())[DAY].todoOrder.length, 6);
});

test('구글 캘린더 매일 맞춤: 살아 있는 연결에만 요청 시각을 적는다', async () => {
  await db.doc('googleCalendarLinks/A').set({ refreshToken: 't', status: 'active', syncRequestedAt: 1 });
  await db.doc('googleCalendarLinks/B').set({ refreshToken: 't', status: 'broken', syncRequestedAt: 1 });
  await gcal.gcalDailyResync();
  assert.ok((await db.doc('googleCalendarLinks/A').get()).get('syncRequestedAt') > 1);
  assert.equal((await db.doc('googleCalendarLinks/B').get()).get('syncRequestedAt'), 1);
});

test('보안 규칙: 로그인한 앱에서도 키와 변경 기록에 직접 접근할 수 없다', async () => {
  const token = [{ alg: 'none' }, { sub: 'A', user_id: 'A', aud: guard.PROJECT, iss: `https://securetoken.google.com/${guard.PROJECT}`, iat: 1, exp: 4102444800 }]
    .map(p => Buffer.from(JSON.stringify(p)).toString('base64url')).join('.') + '.';
  const base = `http://${guard.EMULATOR}/v1/projects/${guard.PROJECT}/databases/(default)/documents`;
  const get = p => fetch(`${base}/${p}`, { headers: { Authorization: `Bearer ${token}` } }).then(r => r.status);
  assert.equal(await get('users/A'), 200); // 같은 토큰으로 내 문서는 읽힌다(검사가 실제로 동작하는지 확인)
  const id = (await db.collection('agentKeys').get()).docs[0].id;
  await db.doc('agentAccounts/A/logs/x').set({ at: 1 });
  assert.equal(await get(`agentKeys/${id}`), 403);
  assert.equal(await get('agentAccounts/A/logs/x'), 403);
});
