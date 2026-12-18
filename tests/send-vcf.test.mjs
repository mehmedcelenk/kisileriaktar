import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../functions/api/send-vcf.js', import.meta.url), 'utf8');
const { onRequestPost } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

function makeRequest(body) {
  return new Request('https://rehbere.hiyel.studio/api/send-vcf', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://rehbere.hiyel.studio',
      'CF-Connecting-IP': '192.0.2.10',
    },
    body: JSON.stringify(body),
  });
}

function makeEnv(overrides = {}) {
  return {
    RESEND_API_KEY: 'test-key',
    RESEND_FROM_EMAIL: 'Rehber <rehber@example.com>',
    SEND_RATE_LIMITER: { limit: async () => ({ success: true }) },
    ...overrides,
  };
}

test('rejects JSON null as a bad request', async () => {
  const response = await onRequestPost({
    request: makeRequest(null),
    env: makeEnv(),
  });

  assert.equal(response.status, 400);
});

test('requires Resend configuration', async () => {
  const response = await onRequestPost({
    request: makeRequest(null),
    env: makeEnv({ RESEND_API_KEY: undefined }),
  });

  assert.equal(response.status, 503);
});

test('rejects an invalid recipient address', async () => {
  const response = await onRequestPost({
    request: makeRequest({ email: 'not-an-email', vcf: 'BEGIN:VCARD\r\nEND:VCARD\r\n' }),
    env: makeEnv(),
  });

  assert.equal(response.status, 400);
});

test('rejects oversized request bodies before sending email', async () => {
  const response = await onRequestPost({
    request: makeRequest({
      email: 'person@example.com',
      vcf: `BEGIN:VCARD\r\n${'X'.repeat(1_500_000)}\r\nEND:VCARD\r\n`,
    }),
    env: makeEnv(),
  });

  assert.equal(response.status, 413);
});

test('requires a configured Cloudflare rate limiter', async () => {
  const response = await onRequestPost({
    request: makeRequest({ email: 'person@example.com', vcf: 'BEGIN:VCARD\r\nEND:VCARD\r\n' }),
    env: makeEnv({ SEND_RATE_LIMITER: undefined }),
  });

  assert.equal(response.status, 503);
});

test('rejects cross-origin requests', async () => {
  const request = makeRequest({ email: 'person@example.com', vcf: 'BEGIN:VCARD\r\nEND:VCARD\r\n' });
  const headers = new Headers(request.headers);
  headers.set('Origin', 'https://attacker.example');
  const crossOriginRequest = new Request(request, { headers });

  const response = await onRequestPost({
    request: crossOriginRequest,
    env: makeEnv(),
  });

  assert.equal(response.status, 403);
});

test('limits requests by connecting IP', async () => {
  let rateLimitKey;
  const response = await onRequestPost({
    request: makeRequest({ email: 'person@example.com', vcf: 'BEGIN:VCARD\r\nEND:VCARD\r\n' }),
    env: makeEnv({
      SEND_RATE_LIMITER: {
        limit: async ({ key }) => {
          rateLimitKey = key;
          return { success: false };
        },
      },
    }),
  });

  assert.equal(response.status, 429);
  assert.equal(rateLimitKey, '192.0.2.10');
});

test('rejects incomplete vCards without sending email', async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return new Response('{}', { status: 200 });
  };

  try {
    const response = await onRequestPost({
      request: makeRequest({ email: 'person@example.com', vcf: 'BEGIN:VCARD\nVERSION:3.0' }),
      env: makeEnv(),
    });

    assert.equal(response.status, 400);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('sends a UTF-8 vCard attachment using the Resend API', async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return new Response('{}', { status: 200 });
  };

  const vcf = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Çağrı Öğrenci\r\nEND:VCARD\r\n';
  try {
    const response = await onRequestPost({
      request: makeRequest({ email: 'person@example.com', vcf }),
      env: makeEnv(),
    });

    assert.equal(response.status, 200);
    assert.equal(request.url, 'https://api.resend.com/emails');
    assert.equal(request.options.headers.Authorization, 'Bearer test-key');
    const payload = JSON.parse(request.options.body);
    assert.deepEqual(payload.to, ['person@example.com']);
    assert.equal(payload.from, 'Rehber <rehber@example.com>');
    assert.equal(payload.attachments[0].content_type, 'text/vcard');
    assert.equal(
      Buffer.from(payload.attachments[0].content, 'base64').toString('utf8'),
      vcf,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('returns a safe error when the email provider request fails', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('provider connection details');
  };

  try {
    const response = await onRequestPost({
      request: makeRequest({
        email: 'person@example.com',
        vcf: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Test\r\nEND:VCARD\r\n',
      }),
      env: makeEnv(),
    });

    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'E-posta sağlayıcısına ulaşılamadı.' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('returns a safe error when Resend rejects the message', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('private provider details', { status: 422 });

  try {
    const response = await onRequestPost({
      request: makeRequest({
        email: 'person@example.com',
        vcf: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Test\r\nEND:VCARD\r\n',
      }),
      env: makeEnv(),
    });

    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'E-posta sağlayıcısı mail gönderemedi.' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
