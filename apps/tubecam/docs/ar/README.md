<p align="center">
  <img src="../assets/banner.svg" alt="TubeCAM - برنامج CAM ثلاثي الأبعاد لماكينات تقطيع المواسير بالليزر 5 محاور" width="100%" />
</p>

<p align="center">
  <strong>Language:</strong>
  <a href="../../README.md">English</a> |
  <a href="./README.md">العربية</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/tests-105%2F105%20passing-16a34a?style=flat-square" alt="Tests" />
  <img src="https://img.shields.io/badge/Android%20APK-3.8%20MiB-e03110?style=flat-square&logo=android&logoColor=white" alt="Android APK" />
  <img src="https://img.shields.io/badge/PC%20Offline-3.4%20MiB%20zip-2563eb?style=flat-square" alt="PC Offline" />
  <img src="https://img.shields.io/badge/posts-Starfire%20.cnc%20%7C%20FSCUT%20.nc-0f172a?style=flat-square" alt="Controllers" />
  <img src="https://img.shields.io/badge/CAD%20kernel-OpenCascade%20WASM-f97316?style=flat-square" alt="OpenCascade" />
  <img src="https://img.shields.io/badge/license-MIT-475569?style=flat-square" alt="License" />
</p>

<div dir="rtl">

# TubeCAM — تصميم وتوليد كود G-code لماكينات تقطيع المواسير بالليزر (5 محاور)

**حوّل تصميم الماسورة أو ملف `STEP` من SolidWorks إلى كود تشغيل G-code مفحوص وآمن لماكينات الليزر 5 محاور — بالكامل بدون إنترنت على أندرويد أو كمبيوتر (Windows / Linux / macOS).**

بدون اشتراكات، بدون تسجيل دخول، ومصمم خصيصًا لورش التصنيع في مصر والعالم العربي على كنترول **Starfire** (`SF-2100C/S`، `SF-2200S`، `SF-2300S`) و **FSCUT / CypCut** (`M03`/`M05`).

<p align="center">
  <img src="../assets/ui-showcase.svg" alt="واجهات تطبيق TubeCAM على أندرويد" width="100%" />
</p>

## لماذا TubeCAM؟

- **سريع وعملي داخل الورشة:** اختر قطاع الماسورة (دائري، مربع، مستطيل)، أضف الشطفات (`Miter` / `Saddle`) والفتحات، راجع المحاكاة، ثم احفظ ملف `.cnc` أو `.nc` مباشرة داخل `Downloads/TubeCAM/` لنقله بفلاشة USB.
- **جاهز لمقاسات السوق المصري (بار 6 متر):** إعدادات جاهزة بضغطة واحدة لخطوط `2 kW` (الأثاث والبوابات)، `3 kW` (الورش العامة)، `6 kW` (الإنشاءات الثقيلة)، وإعداد `FSCUT / TubesT`، مع تسعير استرشادي بالجنيه المصري (`VAT 14%`) وقائمة قص CSV لإكسيل أو واتساب.
- **فحص أمان حتمي قبل التصدير:** يمنع البرنامج تصدير أي كود يحتوي على حركة سريعة والليزر شغال، أو حركة `X/A` والرأس مائل (`B ≠ 0`)، أو دخول منطقة فكوك الظرف (`chuckKeepOut`).
- **محرك OpenCascade حقيقي بدون إنترنت:** استورد ملفات `STEP` و `IGES` و `BREP` محليًا، وحمّل ملف `.stl` حقيقي للظرف أو الرأس لمشاهدته يدور في العرض ثلاثي الأبعاد.

## البدء السريع

### على أندرويد

حمّل أحدث ملف `tubecam-apk` من **Actions → TubeCAM APK** وثبّته على أندرويد 10 أو أحدث.

### على الكمبيوتر (بدون إنترنت)

```bash
cd apps/tubecam
npm ci --include=optional --ignore-scripts
npm test
node build.mjs --with-occt
python3 -m http.server 8080 --directory dist
```

ثم افتح `http://127.0.0.1:8080/index.html` في المتصفح.

## تنبيه أمان مهم قبل التشغيل الفعلي

- **لا يدعم التطبيق** قراءة ملفات SolidWorks الأصلية `.sldprt` مباشرة (صدّرها بصيغة `STEP AP214/AP242`)، ولا يحتوي على محاكاة حرارية `CFD/FEA` أو ملفات `.zx`/`.lxds` المشفّرة.
- **إلزامي قبل إشعال الليزر:** نفّذ دائمًا **تشغيل تجريبي واحد بلوك ببلوك بدون ليزر على سرعة 25%** باستخدام [STARFIRE_SHOP_FLOOR_CHECKLIST.md](../STARFIRE_SHOP_FLOOR_CHECKLIST.md) للتأكد من أكواد `M` واتجاه محور الميل `+B / -B`.

## روابط مفيدة

- [النسخة الإنجليزية الكاملة](../../README.md)
- [الداتا شيت التفاعلي (`datasheet.html`)](../datasheet.html)
- [مرجع المعادلات الهندسية (`MATH_REFERENCE.md`)](../MATH_REFERENCE.md)
- [الهيكل المعماري (`ARCHITECTURE.md`)](../ARCHITECTURE.md)
- [سجل التحديثات (`CHANGELOG.md`)](../../CHANGELOG.md)

</div>
