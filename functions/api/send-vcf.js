const MAX_REQUEST_BYTES = 1_500_000;
const MAX_VCF_BYTES = 1_000_000;

export async function onRequestPost(context) {
  const { request, env } = context;

  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
    return json({ error: 'Sunucu e-posta ayarları tamamlanmamış.' }, 503);
  }
  if (!env.SEND_RATE_LIMITER) {
    return json({ error: 'Sunucu istek sınırı yapılandırılmamış.' }, 503);
  }

  const origin = request.headers.get('Origin');
  if (!origin || origin !== new URL(request.url).origin) {
    return json({ error: 'İstek kaynağı doğrulanamadı.' }, 403);
  }

  try {
    const { success } = await env.SEND_RATE_LIMITER.limit({
      key: request.headers.get('CF-Connecting-IP') || 'unknown',
    });
    if (!success) {
      return json({ error: 'Çok sık gönderim denendi. Bir dakika sonra tekrar dene.' }, 429);
    }
  } catch {
    console.error('Cloudflare rate limiter unavailable');
    return json({ error: 'Gönderim güvenlik kontrolü şu anda çalışmıyor.' }, 503);
  }

  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > MAX_REQUEST_BYTES) {
    return json({ error: 'Rehber dosyası çok büyük.' }, 413);
  }

  let body;
  try {
    body = JSON.parse(await readRequestBody(request));
  } catch (error) {
    if (error instanceof RangeError) {
      return json({ error: 'Rehber dosyası çok büyük.' }, 413);
    }
    return json({ error: 'Geçersiz istek.' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Geçersiz istek.' }, 400);
  }

  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const vcf = typeof body.vcf === 'string' ? body.vcf : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: 'Geçerli bir e-posta adresi gir.' }, 400);
  }
  const bytes = new TextEncoder().encode(vcf);
  const cardStarts = vcf.match(/^BEGIN:VCARD\r?$/gm) || [];
  const cardEnds = vcf.match(/^END:VCARD\r?$/gm) || [];
  if (
    bytes.byteLength > MAX_VCF_BYTES ||
    !vcf.startsWith('BEGIN:VCARD\r\n') ||
    !vcf.endsWith('END:VCARD\r\n') ||
    cardStarts.length === 0 ||
    cardStarts.length !== cardEnds.length
  ) {
    return json({ error: 'Geçerli bir rehber dosyası oluşturulamadı.' }, 400);
  }

  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const content = btoa(binary);

  let response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.RESEND_FROM_EMAIL,
        to: [email],
        subject: 'Öğrenci Rehberi Dosyan Hazır',
        text: 'Merhaba, ekteki ogrenciler_rehber.vcf dosyasını açıp kişileri telefona aktarabilirsin.',
        attachments: [{
          filename: 'ogrenciler_rehber.vcf',
          content,
          content_type: 'text/vcard',
        }],
      }),
    });
  } catch {
    console.error('Resend API request failed');
    return json({ error: 'E-posta sağlayıcısına ulaşılamadı.' }, 502);
  }

  if (!response.ok) {
    console.error('Resend API rejected email', response.status);
    return json({ error: 'E-posta sağlayıcısı mail gönderemedi.' }, 502);
  }

  return json({ ok: true }, 200);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

async function readRequestBody(request) {
  if (!request.body) return '';

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_REQUEST_BYTES) {
      await reader.cancel();
      throw new RangeError('Request body too large');
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
