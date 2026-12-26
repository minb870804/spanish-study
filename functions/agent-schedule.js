// AI 연결(agent-api.js)이 쓰는 일정 읽기·쓰기. 앱(js/day-months.js, js/todo-editor.js)과 같은 저장 규칙을 따른다.
//  - 개인 일정만 추가·수정·삭제한다. 공유 일정과 반복 일정은 읽기만 한다. 일기·메모는 다루지 않는다.
//  - 바꾸는 할 일 칸과 순서 목록만 쓰므로 앱에서 동시에 고친 다른 할 일은 그대로 남는다.
//  - 모든 변경은 같은 transaction 안에서 agentAccounts/{uid}/logs 에 이전·이후 내용을 남긴다.
const { createHash, randomUUID } = require('node:crypto');
const { ruleMatchesKey } = require('./recurring-eve');

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_STORAGE_VERSION = 2;
const MAX_RANGE_DAYS = 366;
const MAX_PERIOD_DAYS = 366;
const DEFAULT_REMINDER = '08:00';
const DEFAULT_CATS = [
  { id: 'ex', name: '운동', color: '#2e7d32' },
  { id: 'st', name: '자기계발', color: '#1565c0' },
  { id: 'wk', name: '업무', color: '#6a4fb6' },
  { id: 'etc', name: '기타', color: '#70757f' }
];
const REMINDER_FIELDS = ['reminderTime', 'remindAtMs', 'reminderSentAt', 'reminderSkippedAt'];
const EDIT_FIELDS = ['text', 'date', 'endDate', 'time', 'endTime', 'allDay', 'location', 'notes', 'important', 'category', 'reminderTime', 'done'];

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = message => { throw new ApiError(400, message); };
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (obj, key) => isMap(obj) && Object.prototype.hasOwnProperty.call(obj, key);

// ── 날짜·값 검사 ──
const toMs = key => Date.parse(`${key}T00:00:00Z`);
const addDays = (key, n) => new Date(toMs(key) + n * DAY_MS).toISOString().slice(0, 10);
const dayDiff = (a, b) => Math.round((toMs(b) - toMs(a)) / DAY_MS);
const kstKey = now => new Date(now + 9 * 3600e3).toISOString().slice(0, 10);

function dateOf(value, name) {
  const ok = typeof value === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(toMs(value)) && new Date(toMs(value)).toISOString().slice(0, 10) === value;
  return ok ? value : bad(`${name}은(는) 2026-01-31 같은 실제 날짜여야 합니다.`);
}
function timeOf(value, name) {
  if (value === null || value === '') return '';
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : bad(`${name}은(는) 09:30 같은 24시간 형식이어야 합니다.`);
}
function textOf(value, name, max) {
  if (value === null) return '';
  if (typeof value !== 'string') bad(`${name}은(는) 글자여야 합니다.`);
  const text = value.trim();
  return text.length <= max ? text : bad(`${name}은(는) ${max}자까지입니다.`);
}
const boolOf = (value, name) => (typeof value === 'boolean' ? value : bad(`${name}은(는) true 또는 false여야 합니다.`));

function readInput(raw, allowed) {
  if (!isMap(raw)) bad('요청 본문이 올바르지 않습니다.');
  const unknown = Object.keys(raw).filter(k => !allowed.includes(k));
  if (unknown.length) bad(`알 수 없는 항목입니다: ${unknown.join(', ').slice(0, 100)}`);
  const out = {};
  if ('text' in raw) {
    out.text = textOf(raw.text, '제목', 500).replace(/\s*\n\s*/g, ' ').replace(/[\t ]+/g, ' ');
    if (!out.text) bad('제목을 입력해 주세요.');
  }
  if ('date' in raw) out.date = dateOf(raw.date, '날짜');
  if ('endDate' in raw) out.endDate = raw.endDate === null ? null : dateOf(raw.endDate, '종료일');
  if ('time' in raw) out.time = timeOf(raw.time, '시작 시간');
  if ('endTime' in raw) out.endTime = timeOf(raw.endTime, '종료 시간');
  if ('allDay' in raw) out.allDay = boolOf(raw.allDay, 'allDay');
  if ('location' in raw) out.location = textOf(raw.location, '장소', 300);
  if ('notes' in raw) out.notes = textOf(raw.notes, '메모', 5000);
  if ('important' in raw) out.important = boolOf(raw.important, 'important');
  if ('done' in raw) out.done = boolOf(raw.done, 'done');
  if ('category' in raw) out.category = textOf(raw.category, '분류', 50);
  if ('reminderTime' in raw) out.reminderTime = timeOf(raw.reminderTime, '알림 시간');
  return out;
}

// ── 할 일 만들기·고치기 (순수 함수) ──
function categoryOf(user, wanted) {
  const cats = Array.isArray(user.personalCategories) && user.personalCategories.length ? user.personalCategories : DEFAULT_CATS;
  if (!wanted) return cats.find(c => c.id === 'etc') || cats[0];
  return cats.find(c => c.id === wanted) || cats.find(c => c.name === wanted)
    || bad(`없는 분류입니다. 쓸 수 있는 분류: ${cats.map(c => c.name).join(', ')}`);
}
const setCategory = (todo, cat) => Object.assign(todo, { cat: cat.id, catName: cat.name, catColor: cat.color });

const remindAt = (key, time) => Date.parse(`${key}T${time}:00+09:00`);
function setReminder(todo, key, time) {
  Object.assign(todo, { reminderTime: time, remindAtMs: remindAt(key, time), reminderSentAt: null, reminderSkippedAt: null });
}
const clearReminder = todo => REMINDER_FIELDS.forEach(f => delete todo[f]);

function setPeriod(todo, key, endKey) {
  if (endKey && endKey < key) bad('종료일이 시작일보다 빠를 수 없습니다.');
  if (endKey && dayDiff(key, endKey) > MAX_PERIOD_DAYS) bad(`기간 일정은 ${MAX_PERIOD_DAYS}일까지입니다.`);
  if (endKey && endKey > key) { todo.startDate = key; todo.endDate = endKey; } else { delete todo.startDate; delete todo.endDate; }
}
function checkTimes(todo) {
  if (todo.endTime && !todo.time) bad('종료 시간을 넣으려면 시작 시간이 필요합니다.');
  if (todo.endTime && !todo.endDate && todo.endTime < todo.time) bad('종료 시간이 시작 시간보다 빠를 수 없습니다.');
}

function buildTodo(input, { uid, user, id, now }) {
  if (!input.text) bad('제목을 입력해 주세요.');
  if (!input.date) bad('날짜를 입력해 주세요.');
  if (input.allDay && (input.time || input.endTime)) bad('종일 일정에는 시간을 넣을 수 없습니다.');
  const todo = {
    id, text: input.text, done: false, by: uid, assignee: uid, important: !!input.important, visibility: 'private',
    createdAt: now, createdDate: input.date, moveCount: 0,
    time: input.time || '', location: input.location || ''
  };
  if (input.endTime) todo.endTime = input.endTime;
  if (input.allDay) todo.allDay = true;
  if (input.notes) todo.notes = input.notes;
  setCategory(todo, categoryOf(user, input.category));
  setPeriod(todo, input.date, input.endDate);
  checkTimes(todo);
  // 알림을 안 정했으면 앱과 같이 당일 오전 8시(이미 지났으면 없음). null·'' 이면 알림 없음.
  if (input.reminderTime) {
    if (remindAt(input.date, input.reminderTime) <= now) bad('알림은 지금보다 뒤 시각이어야 합니다.');
    setReminder(todo, input.date, input.reminderTime);
  } else if (input.reminderTime === undefined && remindAt(input.date, DEFAULT_REMINDER) > now) setReminder(todo, input.date, DEFAULT_REMINDER);
  return todo;
}

function editTodo(current, input, { uid, user, key, now }) {
  const todo = JSON.parse(JSON.stringify(current));
  const target = input.date || key;
  if (input.allDay && (input.time || input.endTime)) bad('종일 일정에는 시간을 넣을 수 없습니다.');
  for (const f of ['text', 'location', 'notes', 'important']) if (f in input) todo[f] = input[f];
  if (input.category) setCategory(todo, categoryOf(user, input.category));
  if (input.allDay) Object.assign(todo, { allDay: true, time: '', endTime: '' });
  else {
    if ('allDay' in input || input.time) todo.allDay = false;
    if ('time' in input) { todo.time = input.time; if (!input.time) todo.endTime = ''; }
    if ('endTime' in input) todo.endTime = input.endTime;
  }
  if ('endDate' in input) setPeriod(todo, target, input.endDate);
  else if (target !== key && todo.endDate) setPeriod(todo, target, addDays(todo.endDate, dayDiff(key, target)));
  if (['time', 'endTime', 'endDate', 'date', 'allDay'].some(f => f in input)) checkTimes(todo);
  if ('reminderTime' in input) {
    if (!input.reminderTime) clearReminder(todo);
    else {
      if (remindAt(target, input.reminderTime) <= now) bad('알림은 지금보다 뒤 시각이어야 합니다.');
      setReminder(todo, target, input.reminderTime);
    }
  } else if (target !== key && todo.reminderTime) {
    // 옮긴 날짜의 알림 시각이 이미 지났으면 서버가 곧바로 알림을 보내 버리므로 알림을 지운다.
    if (remindAt(target, todo.reminderTime) > now) setReminder(todo, target, todo.reminderTime); else clearReminder(todo);
  }
  if ('done' in input && input.done !== !!todo.done) {
    todo.done = input.done;
    if (input.done) Object.assign(todo, { doneBy: uid, doneAt: now, doneDate: kstKey(now) });
    else ['doneBy', 'doneAt', 'doneDate'].forEach(f => delete todo[f]);
  }
  return { todo, target };
}

// 밖으로 보내는 모양. 내부 필드(만든 사람 uid, 색 등)는 뺀다.
function present(todo, date, scope, extra = {}) {
  const out = { id: String(todo.id || ''), date, scope, text: String(todo.text || ''), done: !!todo.done };
  if (todo.startDate && todo.endDate > todo.startDate) out.endDate = todo.endDate;
  if (todo.allDay || !todo.time) out.allDay = true; else { out.time = todo.time; if (todo.endTime) out.endTime = todo.endTime; }
  for (const f of ['location', 'notes', 'reminderTime']) if (todo[f]) out[f] = todo[f];
  if (todo.catName) out.category = todo.catName;
  if (todo.important) out.important = true;
  return { ...out, ...extra };
}

function todosOf(day) {
  if (!isMap(day)) return [];
  if (Array.isArray(day.todos)) return day.todos.map((t, i) => [t && t.id ? String(t.id) : `legacy_${i}`, t]).filter(([, t]) => isMap(t));
  return isMap(day.todos) ? Object.entries(day.todos).filter(([, t]) => isMap(t)) : [];
}

function createSchedule({ db, FieldPath, FieldValue, now = Date.now }) {
  const userRef = uid => db.collection('users').doc(uid);
  const monthRef = (uid, key) => userRef(uid).collection('dayMonths').doc(key.slice(0, 7));
  const logsCol = uid => db.collection('agentAccounts').doc(uid).collection('logs');

  async function entriesOf(ownerRef, owner, legacyField, to) {
    if ((owner.dayStorage || 0) < DAY_STORAGE_VERSION) return owner[legacyField] || {};
    const out = {};
    for (const doc of (await ownerRef.collection('dayMonths').get()).docs) {
      if (doc.id <= to.slice(0, 7)) Object.assign(out, (doc.data() || {}).entries || {});
    }
    return out;
  }

  async function list(uid, { from, to, scope = 'all', q = '' }) {
    from = dateOf(from, 'from'); to = dateOf(to, 'to');
    if (to < from) bad('to는 from보다 빠를 수 없습니다.');
    if (dayDiff(from, to) >= MAX_RANGE_DAYS) bad(`한 번에 ${MAX_RANGE_DAYS}일까지 조회할 수 있습니다.`);
    if (!['all', 'personal', 'shared'].includes(scope)) bad('scope는 all, personal, shared 중 하나입니다.');
    const user = (await userRef(uid).get()).data() || {};
    const sources = [];
    if (scope !== 'shared') sources.push(['personal', userRef(uid), user, 'personalDays', user.personalRecurring]);
    if (scope !== 'personal' && user.spaceId) {
      const ref = db.collection('spaces').doc(user.spaceId);
      const space = (await ref.get()).data() || {};
      // 나간 공간의 일정은 보여 주지 않는다.
      if (Array.isArray(space.members) && space.members.includes(uid)) sources.push(['shared', ref, space, 'days', space.recurring]);
    }
    const items = [];
    for (const [side, ref, owner, field, rules] of sources) {
      const entries = await entriesOf(ref, owner, field, to);
      for (const [key, day] of Object.entries(entries)) {
        for (const [id, todo] of todosOf(day)) {
          const end = todo.startDate && todo.endDate > key ? todo.endDate : key; // 기간 일정은 시작일 칸에 저장된다
          if (key <= to && end >= from) items.push(present({ ...todo, id }, key, side));
        }
      }
      for (const rule of Array.isArray(rules) ? rules : []) {
        if (!isMap(rule)) continue;
        for (let key = from; key <= to; key = addDays(key, 1)) {
          if (!ruleMatchesKey(rule, key)) continue;
          const done = !!((entries[key] || {}).recDone || {})[rule.id];
          items.push(present({ ...rule, startDate: null, endDate: null, done }, key, side, { recurring: true }));
        }
      }
    }
    const word = String(q || '').trim().toLowerCase();
    return items
      .filter(i => !word || `${i.text} ${i.location || ''} ${i.notes || ''}`.toLowerCase().includes(word))
      .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')) || a.text.localeCompare(b.text));
  }

  // ── 쓰기 도우미 ──
  function writable(user) {
    if (!user) throw new ApiError(404, '사용자 정보를 찾을 수 없습니다.');
    if ((user.dayStorage || 0) < DAY_STORAGE_VERSION) throw new ApiError(409, '일정 저장 방식이 아직 바뀌지 않았습니다. minb 앱을 한 번 연 뒤 다시 시도해 주세요.');
  }
  function dayIn(snap, key) {
    const entries = (snap.exists && (snap.data() || {}).entries) || {};
    const day = own(entries, key) ? entries[key] : {};
    if (Array.isArray(day.todos)) throw new ApiError(409, '이 날짜는 예전 형식이라 API로 고칠 수 없습니다. 앱에서 고쳐 주세요.');
    return { todos: day.todos || {}, order: Array.isArray(day.todoOrder) ? day.todoOrder : Object.keys(day.todos || {}).sort() };
  }
  const orderPath = key => new FieldPath('entries', key, 'todoOrder');
  const todoPath = (key, id) => new FieldPath('entries', key, 'todos', id);
  // 문서가 있으면 해당 칸만 고치고, 없는 달이면 새로 만든다.
  function put(tx, ref, snap, key, day, todo) {
    const order = [...day.order.filter(id => id !== todo.id), todo.id];
    if (snap.exists) tx.update(ref, todoPath(key, todo.id), todo, orderPath(key), order);
    else tx.set(ref, { entries: { [key]: { todos: { [todo.id]: todo }, todoOrder: order } } });
  }
  function remove(tx, ref, key, day, id) {
    tx.update(ref, todoPath(key, id), FieldValue.delete(), orderPath(key), day.order.filter(x => x !== id));
  }
  function log(tx, uid, agent, action, before, after) {
    const at = now();
    tx.set(logsCol(uid).doc(`${at.toString(36)}-${randomUUID()}`), { at, agent: agent.label, keyId: agent.keyId, action, before: before || null, after: after || null });
  }
  function found(day, id) {
    if (!own(day.todos, id)) throw new ApiError(404, '그 날짜에 해당 개인 일정이 없습니다. 목록을 다시 조회해 주세요. 공유·반복 일정은 고칠 수 없습니다.');
    return day.todos[id];
  }

  async function create(uid, agent, raw) {
    const { requestKey, ...rest } = isMap(raw) ? raw : {};
    if (requestKey !== undefined && !(typeof requestKey === 'string' && /^[\w-]{8,100}$/.test(requestKey))) bad('requestKey 형식이 올바르지 않습니다.');
    const input = readInput(rest, EDIT_FIELDS.filter(f => f !== 'done'));
    if (!input.date) bad('날짜를 입력해 주세요.');
    // 같은 requestKey로 다시 보내면 같은 id가 되어 두 번 만들어지지 않는다.
    const id = 'a' + createHash('sha256').update(`${agent.keyId}|${requestKey || randomUUID()}`).digest('hex').slice(0, 20);
    return db.runTransaction(async tx => {
      const ref = monthRef(uid, input.date);
      const user = (await tx.get(userRef(uid))).data();
      const snap = await tx.get(ref);
      writable(user);
      const day = dayIn(snap, input.date);
      if (own(day.todos, id)) return present(day.todos[id], input.date, 'personal');
      const todo = buildTodo(input, { uid, user, id, now: now() });
      put(tx, ref, snap, input.date, day, todo);
      log(tx, uid, agent, 'create', null, { date: input.date, todo });
      return present(todo, input.date, 'personal');
    });
  }

  async function update(uid, agent, key, id, raw) {
    key = dateOf(key, '날짜');
    const input = readInput(raw, EDIT_FIELDS);
    if (!Object.keys(input).length) bad('바꿀 항목이 없습니다.');
    return db.runTransaction(async tx => {
      const ref = monthRef(uid, key);
      const targetRef = monthRef(uid, input.date || key);
      const sameDoc = targetRef.path === ref.path;
      const user = (await tx.get(userRef(uid))).data();
      const snap = await tx.get(ref);
      const targetSnap = sameDoc ? snap : await tx.get(targetRef);
      writable(user);
      const day = dayIn(snap, key);
      const current = found(day, id);
      const { todo, target } = editTodo(current, input, { uid, user, key, now: now() });
      if (target === key) tx.update(ref, todoPath(key, id), todo);
      else {
        const targetDay = dayIn(targetSnap, target);
        if (own(targetDay.todos, id)) throw new ApiError(409, '옮길 날짜에 같은 일정이 이미 있습니다.');
        remove(tx, ref, key, day, id);
        put(tx, targetRef, targetSnap, target, targetDay, { ...todo, id });
      }
      log(tx, uid, agent, 'update', { date: key, todo: current }, { date: target, todo });
      return present({ ...todo, id }, target, 'personal');
    });
  }

  async function del(uid, agent, key, id) {
    key = dateOf(key, '날짜');
    return db.runTransaction(async tx => {
      const ref = monthRef(uid, key);
      const user = (await tx.get(userRef(uid))).data();
      const snap = await tx.get(ref);
      writable(user);
      const day = dayIn(snap, key);
      const current = found(day, id);
      remove(tx, ref, key, day, id);
      log(tx, uid, agent, 'delete', { date: key, todo: current }, null);
      return present({ ...current, id }, key, 'personal');
    });
  }

  async function changes(uid, limit = 20) {
    const n = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const snap = await logsCol(uid).orderBy('at', 'desc').limit(n).get();
    const show = side => (side && side.todo ? present(side.todo, side.date, 'personal') : null);
    return snap.docs.map(d => d.data()).map(l => ({ at: new Date(l.at).toISOString(), agent: l.agent, action: l.action, before: show(l.before), after: show(l.after) }));
  }

  async function categories(uid) {
    const user = (await userRef(uid).get()).data() || {};
    return (Array.isArray(user.personalCategories) && user.personalCategories.length ? user.personalCategories : DEFAULT_CATS).map(c => c.name);
  }

  return { list, create, update, delete: del, changes, categories };
}

module.exports = { createSchedule, ApiError };
