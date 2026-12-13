# معمل الكيمياء — Chem Lab

سبورة لكتابة المعادلات الكيميائية: .NET 9 Web API + Angular 20.

## التشغيل

### مفتاح الـ AI
الـ AI الافتراضي هو **Gemini** (فيه نسخة مجانية). خد مفتاح من https://aistudio.google.com واحفظه في الجهاز (متحطوش في الكود):

```powershell
[Environment]::SetEnvironmentVariable("GEMINI_API_KEY", "المفتاح هنا", "User")
```

تقدر تغيّر المزوّد من `ChemLab.Api/appsettings.json` → `"Ai:Provider"`:
- `Gemini` (الافتراضي) — `GEMINI_API_KEY`، والموديل من `Ai:GeminiModel` و `Ai:GeminiThinking`.
  لو الحد المجاني للموديل خلص (5 طلبات في الدقيقة)، بيستخدم `Ai:GeminiFallbackModel` لوحده.
- `Ollama` — موديل على جهازك ببلاش (`ollama pull qwen2.5:7b`).
- `Anthropic` — Claude، بـ `ANTHROPIC_API_KEY` أو `ant auth login`.

```powershell
# 1) الـ API  (http://localhost:5080)
cd ChemLab.Api
dotnet run --launch-profile http

# 2) الواجهة (http://localhost:4200) — في ترمينال تاني
cd chem-lab-client
npm start
```

الواجهة بتكلم الـ API عن طريق `proxy.conf.json` (أي طلب `/api` بيروح لـ 5080).
قاعدة البيانات SQLite بتتعمل لوحدها في `ChemLab.Api/App_Data/chemlab.db`.

## المميزات
- جدول دوري كامل (118 عنصر) + أيونات ومركبات شائعة — اسحبها على السبورة أو دوس عليها.
- كيبورد رموز: `+ → ⇌ Δ ( ) [ ] · ↑ ↓ e⁻`، أرقام، حالات المادة، شحنات.
- الرقم بيتحدد لوحده: في أول المادة = معامل، بعد عنصر = رقم سفلي.
- كتابة بالكيبورد مباشرة على السبورة (`H`, `a`, `2`, `+`, `>`)، أو ✎ لكتابة السطر كنص (`2H2 + O2 -> 2H2O`).
- تحليل كل سطر: عدد الذرات في كل ناحية، الشحنة، الكتل المولية، وعلامة ✓ / ≠ / !.
- **وزن تلقائي** للمعادلة (حل جبري دقيق بالكسور).
- **التفاعلات بالـ AI (مفيش قائمة ثابتة)**: أي معادلة بتتبعت للـ AI (Gemini / Ollama / Claude)، وهو بيرجع التفاعل الصح بالنواتج والشروط
  (عامل حفاز فوق السهم، Δ / حرارة / ضغط تحته). المعاملات مش بتتاخد من الـ AI: كل اقتراح بيتوزن تاني بالحل الجبري عندنا،
  ولو مينفعش يتوزن بيترمي. الإجابات بتتحفظ في جدول `ReactionCache` عشان نفس التفاعل ميتسألش عنه تاني.
  لو كتبت المتفاعلات بس (`KClO3`) بيقترح النواتج، ولو المعادلة كاملة بيحط الشروط فوق وتحت السهم لوحده. دوس على السهم عشان تعدلها بإيدك.
- **اكتب التفاعل بالكلام**: في الخانة اللي فوق اكتب مثلاً "تفاعل المية" أو "تفاعلات الحديد"، والـ AI يجيب كل التفاعلات المعروفة
  (لحد 15) موزونة بشروطها. أول واحد بيتكتب على السبورة لوحده، و"اكتبهم كلهم" بيكتب الباقي.
- حفظ / فتح / مسح السبورات، تراجع وإعادة (Ctrl+Z / Ctrl+Y)، Ctrl+S للحفظ.

## الـ API
| Method | Route | الوصف |
|---|---|---|
| GET | `/api/elements` | الجدول الدوري |
| POST | `/api/chemistry/analyze` | `{ "equation": "Fe + O2 -> Fe2O3" }` تحليل + وزن |
| POST | `/api/chemistry/complete` | `{ "equation": "KClO3" }` اقتراحات الـ AI (نواتج + شروط) |
| POST | `/api/chemistry/describe` | `{ "text": "تفاعل المية" }` كل التفاعلات اللي بالوصف ده |
| GET | `/api/chemistry/molar-mass?formula=H2SO4` | الكتلة المولية |
| GET/POST | `/api/boards` | السبورات المحفوظة |
| GET/PUT/DELETE | `/api/boards/{id}` | سبورة واحدة |

## الرفع أونلاين (MonsterASP.NET)
الموقع كله بيشتغل كتطبيق واحد: الـ API بيقدّم صفحات Angular من `wwwroot`.

1. اعمل الباكدج:
   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\publish.ps1
   ```
   بيطلع `publish\ChemLab` (و `publish\ChemLab.zip`).
2. في لوحة تحكم MonsterASP: Websites → موقعك → **Scripting → Environment variables** → ضيف `GEMINI_API_KEY` بقيمة مفتاحك → Restart application.
3. **Deploy → FTP / SFTP access** (أو File manager): ارفع **محتويات** `publish\ChemLab` جوه `\wwwroot` على السيرفر.
   أو من Visual Studio: Deploy → فعّل WebDeploy → Download publish profile → Publish → Import profile.
4. افتح `https://<اسم-موقعك>.runasp.net`.

قاعدة البيانات بتتعمل لوحدها على السيرفر في `App_Data` (مش بتترفع من جهازك، ومش بتتفتح من المتصفح).