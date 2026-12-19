# Najm Curriculum Server — Phase 1

خادم منهج نجم: يحمّل حزم المحتوى، يتحقق منها، يولّد المهام، ويبني حزم المستويات التي يعرضها تطبيق Unity.

هذه المرحلة تغطي طبقة النطاق حتى المخطّط ومدقّق الحزم. واجهة HTTP وقاعدة البيانات تأتي في الكتلة التالية.

## المتطلبات

- Node.js 22
- pnpm

## التشغيل المحلي

```bash
pnpm install
pnpm validate content/ar_kg_demo
pnpm validate content/en_case_demo
pnpm test
```

`pnpm validate` يطبع ملخص الحزمة ثم `PASS`، أو قائمة الأخطاء ويخرج بالرمز 1.

## المحتوى

- `content/ar_kg_demo` و `content/en_case_demo` — حزم تجريبية (لا تُغيَّر)
- `examples/level_packs/` — شكل حزمة المستوى
- `NAJM_CONTRACT.md` — عقد السلك مع Unity
- `NAJM_CONTENT_CONSTITUTION.md` — نموذج المحتوى

## التخطيط الحالي

```
src/domain/     منطق خالص (عقود، محتوى، مولّدات، مهام، تخطيط)
src/cli/        validate
tests/          اختبارات القبول 1–3
```
