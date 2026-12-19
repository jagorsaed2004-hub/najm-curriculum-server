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
pnpm seed          # يكتب إلى .data/
pnpm openapi       # يولّد openapi.yaml
```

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
