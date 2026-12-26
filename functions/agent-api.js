// AI 에이전트(Claude·코덱스 등)용 일정 API. 안내는 docs/agent-api.md.
//
// 키는 앱 설정의 'AI 연결'에서 만들고, 서버에는 SHA-256 값만 저장한다.
//   agentKeys/{키의 sha256}          { uid, keyId, label, write, createdAt, lastUsedAt }
//   agentAccounts/{uid}/logs/{id}    변경 기록(이전·이후 내용)
// 두 곳 모두 firestore.rules 에 없어 앱에서 직접 읽거나 쓸 수 없다.
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions');
const { getFirestore, FieldValue, FieldPath } = require('firebase-admin/firestore');
const { createHash, randomBytes } = require('node:crypto');
const { createSchedule, ApiError } = require('./agent-schedule');

const db = getFirestore();
const REGION = 'asia-northeast3';
const MAX_KEYS = 10;
const LAST_USED_STEP_MS = 10 * 60 * 1000;
const schedule = createSchedule({ db, FieldPath, FieldValue });
const keysCol = () => db.collection('agentKeys');
const hashKey = key => createHash('sha256').update(key).digest('hex');

async function authenticate(req) {
  const match = /^Bearer (minb_[A-Za-z0-9_-]{43})$/.exec(String(req.headers.authorization || ''));
  const snap = match && await keysCol().doc(hashKey(match[1])).get();
  if (!snap || !snap.exists) throw new ApiError(401, 'API 키가 없거나 끊긴 키입니다. minb 앱 설정의 AI 연결을 확인해 주세요.');
  const key = snap.data();
  if (Date.now() - (key.lastUsedAt || 0) > LAST_USED_STEP_MS) {
    // 그사이 끊긴 키를 되살리지 않도록 set 이 아니라 update 를 쓴다.
    await keysCol().doc(snap.id).update({ lastUsedAt: Date.now() }).catch(() => {});
  }
  return key;
}

async function route(req) {
  const key = await authenticate(req);
  const parts = String(req.path || '').split('/').filter(Boolean).map(p => { try { return decodeURIComponent(p); } catch (e) { throw new ApiError(400, '주소가 올바르지 않습니다.'); } });
  const { uid } = key;
  const [version, name, date, id] = parts;
  if (version !== 'v1') throw new ApiError(404, '없는 주소입니다.');
  if (req.method === 'GET' && parts.length === 2) {
    if (name === 'me') return { label: key.label, write: !!key.write, categories: await schedule.categories(uid), timeZone: 'Asia/Seoul' };
    if (name === 'events') return { events: await schedule.list(uid, req.query || {}) };
    if (name === 'changes') return { changes: await schedule.changes(uid, req.query.limit) };
  }
  const writes = { POST: parts.length === 2, PATCH: parts.length === 4, DELETE: parts.length === 4 };
  if (name !== 'events' || !writes[req.method]) throw new ApiError(404, '없는 주소입니다.');
  if (!key.write) throw new ApiError(403, '읽기 전용 키입니다.');
  if (req.method === 'POST') return { event: await schedule.create(uid, key, req.body) };
  if (req.method === 'PATCH') return { event: await schedule.update(uid, key, date, id, req.body) };
  return { deleted: await schedule.delete(uid, key, date, id) };
}

exports.agentApi = onRequest({ region: REGION, timeoutSeconds: 60, memory: '256MiB', maxInstances: 5 }, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    res.status(200).json(await route(req));
  } catch (error) {
    if (error instanceof ApiError) { res.status(error.status).json({ error: error.message }); return; }
    logger.error('Agent API failed', { message: error.message, code: error.code });
    res.status(500).json({ error: '서버에서 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.' });
  }
});

// ── 키 관리(앱 설정 화면) ──
function requireUid(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', '로그인이 필요합니다.');
  return request.auth.uid;
}

exports.agentKeyCreate = onCall({ region: REGION }, async request => {
  const uid = requireUid(request);
  const label = String((request.data && request.data.label) || '').trim();
  if (!label || label.length > 30) throw new HttpsError('invalid-argument', 'AI 이름은 1~30자로 입력해 주세요.');
  const existing = (await keysCol().where('uid', '==', uid).get()).docs;
  if (existing.length >= MAX_KEYS) throw new HttpsError('resource-exhausted', `키는 ${MAX_KEYS}개까지 만들 수 있어요.`);
  if (existing.some(d => d.get('label') === label)) throw new HttpsError('already-exists', '같은 이름의 연결이 이미 있어요.');
  const key = `minb_${randomBytes(32).toString('base64url')}`;
  const keyId = randomBytes(8).toString('hex');
  await keysCol().doc(hashKey(key)).set({ uid, keyId, label, write: (request.data && request.data.write) === true, createdAt: Date.now(), lastUsedAt: null });
  return { key };
});

exports.agentKeyList = onCall({ region: REGION }, async request => {
  const uid = requireUid(request);
  const docs = (await keysCol().where('uid', '==', uid).get()).docs.map(d => d.data());
  return { keys: docs.sort((a, b) => a.createdAt - b.createdAt).map(({ keyId, label, write, createdAt, lastUsedAt }) => ({ keyId, label, write, createdAt, lastUsedAt })) };
});

exports.agentKeyRevoke = onCall({ region: REGION }, async request => {
  const uid = requireUid(request);
  const keyId = String((request.data && request.data.keyId) || '');
  const docs = (await keysCol().where('uid', '==', uid).get()).docs.filter(d => d.get('keyId') === keyId);
  if (!docs.length) throw new HttpsError('not-found', '이미 끊긴 연결이에요.');
  await Promise.all(docs.map(d => d.ref.delete()));
  return { ok: true };
});
