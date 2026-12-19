# Najm Curriculum Server — Phase 1

خادم منهج نجم: يحمّل حزم المحتوى، يتحقق منها، يولّد المهام، يبني حزم المستويات، ويتتبع التقدّم. تطبيق Unity يعرض المهام فقط.

## المتطلبات

- Node.js 22
- pnpm

لا حاجة لـ Docker في التطوير: **PGlite** (Postgres مضمّن) و**تخزين ملفات محلي** بنفس واجهة S3.

## التشغيل

```bash
pnpm install
pnpm validate content/ar_kg_demo
pnpm validate content/en_case_demo
pnpm test
pnpm seed --dev-media   # ينشر المنهجين + ملفات صوت/صورة مؤقتة لكل ID في .data/
pnpm dev                # يشغّل السيرفر على 0.0.0.0:8787 (اتركه شغّالاً)
pnpm smoke              # في ترمينال تاني: دورة كاملة عبر HTTP حقيقي (يجب أن تطبع SMOKE PASS)
pnpm openapi            # يولّد openapi.yaml
```

### الاتصال من Unity

| من أين | العنوان |
|---|---|
| محرر Unity على نفس الجهاز | `http://localhost:8787/v1` |
| محاكي Android | `http://10.0.2.2:8787/v1` |
| موبايل حقيقي على نفس الـ Wi-Fi | `http://<IP الجهاز>:8787/v1` (يطبعه `pnpm dev`) |

- روابط الملفات داخل الحزم تُبنى من `PUBLIC_BASE_URL` (الافتراضي: أول IP على الشبكة المحلية + `/files`).
- `pnpm seed` يرفض العمل والسيرفر شغّال (PGlite عملية واحدة فقط) — أوقف `pnpm dev` أولاً.
- متغيرات البيئة: `HOST`, `PORT`, `PUBLIC_BASE_URL`, `ADMIN_TOKEN` (افتراضي التطوير `dev-admin-token`), `NAJM_DATA_DIR` (افتراضي `.data`).
- للتطوير فقط: لا نشر عام في المرحلة الأولى. Docker + Postgres + S3 مؤجَّلة لما قبل أول نشر (الاختبار 29).

## التخطيط

```
src/domain/   منطق خالص (عقود، محتوى، مولّدات، مهام، تخطيط، تقدّم)
src/infra/    PGlite/Drizzle + تخزين محلي
src/api/      Fastify + خدمات
src/cli/      validate, seed, openapi
content/ examples/ tools/   من الحزمة، بلا تعديل على العقود/المحتوى
openapi.yaml  مولَّد ومُلتزم
```

## العقد والدستور

- `NAJM_CONTRACT.md` — عقد السلك مع Unity (لا يُغيَّر من طرفنا)
- `NAJM_CONTENT_CONSTITUTION.md` — نموذج المحتوى (يُستبدل فقط بملفكم)
