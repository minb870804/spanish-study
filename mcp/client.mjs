import { randomUUID } from 'node:crypto';

export const DEFAULT_URL = 'https://asia-northeast3-minb-spanish-study.cloudfunctions.net/agentApi';

export function createClient({ baseUrl = DEFAULT_URL, token, fetcher = fetch }) {
  const root = `${baseUrl.replace(/\/$/, '')}/v1`;
  async function call(method, path, body) {
    // 추가(POST)는 requestKey 덕분에, 조회는 원래부터 다시 보내도 안전하다. 수정·삭제는 한 번만 보낸다.
    const attempts = method === 'GET' || method === 'POST' ? 3 : 1;
    let response;
    for (let i = 1; ; i++) {
      try {
        response = await fetcher(root + path, {
          method,
          headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(30_000)
        });
        break;
      } catch {
        if (i < attempts) continue;
        throw new Error(attempts === 1
          ? '서버 응답을 받지 못했습니다. 반영됐을 수도 있으니 목록을 다시 조회해 확인하세요.'
          : 'minb 서버에 연결하지 못했습니다. 네트워크를 확인해 주세요.');
      }
    }
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(json.error || `요청 실패 (${response.status})`);
    return json;
  }
  const eventPath = (date, id) => `/events/${encodeURIComponent(date)}/${encodeURIComponent(id)}`;
  const query = params => new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined)).toString();
  return {
    me: () => call('GET', '/me'),
    list: params => call('GET', `/events?${query(params)}`),
    changes: params => call('GET', `/changes?${query(params)}`),
    create: event => call('POST', '/events', { requestKey: randomUUID(), ...event }),
    update: (date, id, patch) => call('PATCH', eventPath(date, id), patch),
    remove: (date, id) => call('DELETE', eventPath(date, id))
  };
}
