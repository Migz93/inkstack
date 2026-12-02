import assert from 'node:assert/strict';

export function csrfRequests(request) {
  async function fetch(url, options = {}) {
    const method = options.method ?? 'GET';
    const pathname = new URL(url, 'http://fixture.invalid').pathname;
    if (['GET', 'HEAD', 'OPTIONS'].includes(method) || pathname.startsWith('/api/firmware/v1/')) {
      return request.fetch(url, options);
    }
    const response = await request.get('/auth/csrf-token');
    assert(response.ok(), 'Fetch CSRF token');
    const { token } = await response.json();
    return request.fetch(url, { ...options, headers: { ...options.headers, 'X-CSRF-Token': token } });
  }

  return {
    fetch,
    get: (url, options) => fetch(url, { ...options, method: 'GET' }),
    post: (url, options) => fetch(url, { ...options, method: 'POST' }),
    put: (url, options) => fetch(url, { ...options, method: 'PUT' }),
  };
}
