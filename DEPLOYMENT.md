# E-posta gönderimini etkinleştirme

Uygulama `.vcf` dosyasını Cloudflare Pages Function üzerinden Resend'e iletir. Dosya uygulamada depolanmaz; e-posta sağlayıcıları gönderim sırasında içeriği işler ve alıcı posta kutusunda saklanabilir.

Resend seçildi çünkü kullanıcıların kendi adreslerine gönderim yapması gerekiyor. Cloudflare Email Service'in ücretsiz planı yalnızca doğrulanmış alıcılara gönderir; başka adresler için Workers Paid gerekir. Resend'in [ücretsiz planı](https://resend.com/pricing) şu anda günde 100 e-postaya kadar gönderimi kapsar. GitHub Student Pack bu akış için gerekli değil.

## 1. Resend gönderici adresi

1. Resend'de bir API anahtarı oluştur. Dosya eki gönderimi Resend [attachment API](https://resend.com/docs/dashboard/emails/attachments) üzerinden yapılır.
2. Gönderici olarak kullanacağın alan adını Resend'e ekleyip doğrula. Resend'in verdiği DNS kayıtlarını Cloudflare DNS'e ekle.
3. Doğrulama tamamlanınca `rehber@hiyel.studio` gibi doğrulanmış bir gönderici adresi kullan.

Resend'in deneme göndericisi, doğrulanmamış bir adresten tüm kullanıcılara gönderim için yeterli değildir.

## 2. Cloudflare Pages ayarları

Pages projesinin **Settings → Variables and Secrets** bölümünde Production ortamı için:

- `RESEND_API_KEY`: Resend API anahtarını **secret** olarak ekle.
- `RESEND_FROM_EMAIL`: Doğrulanmış gönderici adresini, örneğin `Öğrenci Rehberi <rehber@hiyel.studio>`, **text variable** olarak ekle.

Function, bu sırları `context.env` üzerinden okur. Anahtarı HTML'e, GitHub'a veya Wrangler değişken dosyasına koyma.
Preview dağıtımlarında gerçek e-posta göndermeyi açacaksan ayrı Resend anahtarı kullan; production anahtarını preview ortamına kopyalama.

## 3. İstek sınırı

`wrangler.toml`, mevcut Pages projesinin Cloudflare'dan indirilen ayarlarını içerir ve `SEND_RATE_LIMITER` binding'ini tanımlar. Bu dosya Pages projesinin yapılandırma kaynağı olur. Wrangler 4.36.0 veya üstü gerekir.

Cloudflare rate limit yaklaşık olarak her Cloudflare lokasyonunda IP başına dakikada 10 gönderim sınırlar. Preview ortamında gönderim açılmayacaksa oraya Resend anahtarı ekleme; Function gönderimi kapalı tutar.
Detaylar: [Pages Functions yapılandırması](https://developers.cloudflare.com/pages/functions/wrangler-configuration/) ve [Rate Limiting API](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).

## 4. Çalıştırma ve kontrol

Pages dağıtımından sonra örnek listeyle bir e-posta gönder. E-posta içindeki `ogrenciler_rehber.vcf` ekini açıp kişi kayıtlarını kontrol et. API anahtarı, doğrulanmış gönderici veya rate-limit binding'i eksikse Function gönderim yapmaz; kullanıcıya hata gösterir.

Endpoint testleri:

```sh
node --test tests/send-vcf.test.mjs
```
