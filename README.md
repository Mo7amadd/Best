# Best

<details open>
<summary><b>English</b></summary>

A fast, private proxy client for Windows and macOS, built on Xray, sing-box and (optionally) mihomo.

![Best](docs/screenshots/servers-en.png)

**Download:** [Releases](../../releases/latest)

- `Best-Setup-vX.Y.Z.exe`: installer for all users (Program Files)
- `Best-vX.Y.Z-portable.zip`: portable copy (all data stays in its `data` folder)
- `Best-vX.Y.Z-mac-arm64.dmg` / `-mac-x64.dmg`: Mac with Apple Silicon / Intel (see [macOS](#macos))

**Everything is included:** the Xray and sing-box cores come inside the installer, the portable copy and the Mac dmg, so there is nothing else to download. The optional mihomo core installs with one click on the *Updates* page.

The SHA-256 of each file is shown next to it on the release page. Best checks it before it installs an update.

**If Windows shows a blue warning:** Best has no paid code-signing certificate, so SmartScreen may say *Windows protected your PC* the first time you open the installer. Press *More info*, then *Run anyway*. Download Best only from this page; to be sure of a file, run `Get-FileHash` on it in PowerShell and compare the result with the SHA-256 on the release page.

![Adding servers, testing them and connecting to the fastest](docs/screenshots/demo-en.webp)

### What it does

- **Three cores, chosen for you.** Xray, sing-box and (optionally) mihomo. For each server, Best picks a core that can actually run it.
- **Every common link and subscription.** VLESS (REALITY, XHTTP, Vision, VLESS Encryption), VMess, Trojan, Shadowsocks (including 2022), Hysteria2, TUIC, WireGuard (also .conf files), MASQUE, AnyTLS, Naive, SOCKS and HTTP. Subscriptions can be plain links, base64, Clash / mihomo YAML, Xray JSON or SIP008.
- **OpenVPN files** (Windows and macOS). Open a `.ovpn` file or drop it on the window. Best asks for the user name and password when the server needs them, and never runs commands written in the file.
- **Subscriptions with a device limit.** Panels such as 3x-ui and Remnawave can limit how many devices use one subscription; Best sends the device ID (HWID) they ask for. It is made up and different for each panel, not your hardware ID, and your computer's name is not sent.
- **System proxy or TUN.** In TUN mode all apps go through the tunnel, DNS included. If the core stops, traffic stays blocked instead of leaking.
- **Routing.** Global, "my country direct" (for any country), direct, plus ad blocking and your own rules for sites, apps or countries.
- **Tests.** Real delay, UDP and download speed. "Use fastest" picks the best server, and server groups switch on their own when one goes down.
- **Private by design.** Configs from subscriptions are cleaned before they run. Local ports listen on 127.0.0.1 only, sharing on the LAN always needs a password, and backups are encrypted.
- English, Русский, فارسی (right to left) and 中文, with several themes.

### macOS

Best for macOS 12 (Monterey) and newer, on Apple Silicon (M1 and later) and Intel Macs. It looks and works the same as on Windows, TUN included.

- `Best-vX.Y.Z-mac-arm64.dmg`: Apple Silicon (M1, M2, M3, M4 and later)
- `Best-vX.Y.Z-mac-x64.dmg`: Intel
- `Best-vX.Y.Z-mac-arm64.zip` / `-mac-x64.zip`: used by Best's own updates

Not sure which Mac you have? Apple menu › *About This Mac*: "Chip" means Apple Silicon, "Processor … Intel" means Intel.

Open the dmg and drag Best to *Applications*. Best has no paid Apple signature, so the first time macOS will not open it: press *Done*, then press *Open Anyway* in *System Settings › Privacy & Security*. The dmg has a short guide with these steps.

TUN on macOS uses a small helper service that runs as root. Best installs it the first time you turn TUN on (macOS asks for your password once), and the helper can be removed in the settings. Best itself never runs as root.

### Android

Best for Android runs on Android 7.0 and newer. Its releases are tagged `android-v…` on the [Releases](../../releases) page; the one marked *Latest* there is for Windows and macOS.

- `Best-android-vX.Y.Z-arm64-v8a.apk`: almost every phone
- `Best-android-vX.Y.Z-armeabi-v7a.apk`: older 32-bit phones
- `Best-android-vX.Y.Z-x86_64.apk` / `-x86.apk`: emulators such as BlueStacks
- `Best-android-vX.Y.Z-universal.apk`: all of the above in one larger file

Every common link and subscription, routing, and encrypted backups (to a file or your own WebDAV server). VPN for every app or only the ones you choose, or proxy only. Xray, with sing-box for TUIC, AnyTLS, Naive and OpenVPN files. When the server stops answering, Best moves to a working one of the same subscription, and a leak test shows whether anything goes around the tunnel. A quick-settings tile, home-screen widgets in three sizes, QR codes, and updates from GitHub that are checked against their SHA-256 before they install.

To build it you need JDK 17, the Android SDK (platform 35) and Node.js 20 or newer. In the `android` folder, `node scripts/fetch-libs.mjs` and `node scripts/fetch-singbox.mjs` download the Xray library and sing-box (each checked by SHA-256), then `gradlew assembleDebug` builds the app.

### Build from source (developers only)

Only needed if you want to change the code yourself. To use Best, just download it above.

You need Windows 10 / 11 (64-bit), [Node.js](https://nodejs.org) 20 or newer and Git.

```
git clone https://github.com/Mo7amadd/Best.git
cd Best
npm install
```

The core programs are not kept in the repository. Download them from their own release pages and unpack:

- [Xray-core](https://github.com/XTLS/Xray-core/releases) (`Xray-windows-64.zip`): copy `xray.exe`, `geoip.dat`, `geosite.dat` and `LICENSE` to `resources\cores\xray`
- [sing-box](https://github.com/SagerNet/sing-box/releases) (`sing-box-…-windows-amd64.zip`): copy `sing-box.exe`, `libcronet.dll` and `LICENSE` to `resources\cores\sing-box`

Best 1.0.8 ships Xray 26.12.22 and sing-box 1.14.10.

- `npm start` runs Best.
- `npm test` runs the unit and fuzz tests. `npm run test:ui`, `test:perf` and `test:soak` drive the app itself.
- `npm run dist` builds the installer and the portable copy in `dist`.
- On a Mac (macOS 12 or newer with the Xcode Command Line Tools), `npm run dist:mac` downloads the macOS cores (each checked by SHA-256), builds the TUN helper and makes the dmg and zip files in `dist`.

### License

Best is free software under the [GNU General Public License v3.0 or later](LICENSE). The licenses of the components it ships are listed in [THIRD-PARTY-NOTICES](build/THIRD-PARTY-NOTICES.txt).

</details>

<details>
<summary><b>Русский</b></summary>

Быстрый и приватный прокси-клиент для Windows и macOS на основе ядер Xray и sing-box. Ядро mihomo можно установить дополнительно.

![Best](docs/screenshots/servers-ru.png)

**Скачать:** в разделе [Releases](../../releases/latest)

- `Best-Setup-vX.Y.Z.exe`: установка для всех пользователей (в Program Files)
- `Best-vX.Y.Z-portable.zip`: портативная версия (все данные хранятся в папке `data` рядом с программой)
- `Best-vX.Y.Z-mac-arm64.dmg` / `-mac-x64.dmg`: Mac с Apple Silicon / Intel (см. раздел macOS ниже)

**Всё уже внутри:** ядра Xray и sing-box входят в установщик, портативную версию и dmg для Mac, больше ничего скачивать не нужно. Дополнительное ядро mihomo ставится в один клик на странице *Обновления*.

Контрольная сумма SHA-256 каждого файла указана на странице релиза. Best проверяет её перед установкой обновления.

**Если Windows показывает синее предупреждение:** у Best нет платного сертификата подписи, поэтому при первом запуске установщика SmartScreen может написать «Система Windows защитила ваш компьютер». Нажмите «Подробнее», затем «Выполнить в любом случае». Скачивайте Best только с этой страницы; чтобы проверить файл, выполните для него `Get-FileHash` в PowerShell и сравните результат с SHA-256 на странице релиза.

![Добавление серверов, проверка и подключение к самому быстрому](docs/screenshots/demo-ru.webp)

### Возможности

- **Три ядра, Best выбирает сам.** Xray, sing-box и (по желанию) mihomo. Для каждого сервера Best выбирает ядро, которое действительно может его запустить.
- **Все распространённые ссылки и подписки.** VLESS (REALITY, XHTTP, Vision, VLESS Encryption), VMess, Trojan, Shadowsocks (включая 2022), Hysteria2, TUIC, WireGuard (и файлы .conf), MASQUE, AnyTLS, Naive, SOCKS и HTTP. Подписки: обычные ссылки, base64, YAML Clash / mihomo, JSON Xray или SIP008.
- **Файлы OpenVPN** (Windows и macOS). Откройте файл `.ovpn` или перетащите его в окно. Best спросит имя пользователя и пароль, если они нужны серверу, и никогда не выполняет команды из файла.
- **Подписки с лимитом устройств.** Панели вроде 3x-ui и Remnawave могут ограничивать число устройств на одну подписку; Best присылает нужный им ID устройства (HWID). Он придуманный и свой для каждой панели, это не настоящий ID оборудования, а имя компьютера не отправляется.
- **Системный прокси или TUN.** В режиме TUN через туннель идут все программы, включая DNS. Если ядро останавливается, трафик блокируется, а не уходит напрямую.
- **Маршрутизация.** Глобальный режим, «моя страна напрямую» (для любой страны), напрямую, а также блокировка рекламы и свои правила для сайтов, приложений и стран.
- **Проверки.** Реальная задержка, UDP и скорость загрузки. «Самый быстрый» выбирает лучший сервер, а группы серверов сами переключаются, если сервер перестаёт работать.
- **Приватность.** Конфигурации из подписок очищаются перед запуском. Локальные порты открыты только на 127.0.0.1, доступ из локальной сети всегда требует пароль, резервные копии шифруются.
- English, Русский, فارسی (справа налево) и 中文, несколько тем оформления.

### macOS

Best для macOS 12 (Monterey) и новее, на Mac с Apple Silicon (M1 и новее) и Intel. Выглядит и работает так же, как в Windows, включая TUN.

- `Best-vX.Y.Z-mac-arm64.dmg`: Apple Silicon (M1, M2, M3, M4 и новее)
- `Best-vX.Y.Z-mac-x64.dmg`: Intel
- `Best-vX.Y.Z-mac-arm64.zip` / `-mac-x64.zip`: для обновлений внутри Best

Не знаете, какой у вас Mac? Меню Apple › *Об этом Mac*: «Чип» означает Apple Silicon, «Процессор … Intel» означает Intel.

Откройте dmg и перетащите Best в *Applications*. У Best нет платной подписи Apple, поэтому в первый раз macOS не откроет его: нажмите *Готово*, затем *Всё равно открыть* в *Системные настройки › Конфиденциальность и безопасность*. В dmg есть короткая инструкция с этими шагами.

TUN в macOS работает через небольшую вспомогательную службу с правами root. Best устанавливает её при первом включении TUN (macOS один раз спросит пароль), удалить её можно в настройках. Сам Best никогда не работает с правами root.

### Android

Best для Android работает на Android 7.0 и новее. Его выпуски помечены тегом `android-v…` на странице [Releases](../../releases); выпуск с отметкой *Latest* там — для Windows и macOS.

- `Best-android-vX.Y.Z-arm64-v8a.apk`: почти все телефоны
- `Best-android-vX.Y.Z-armeabi-v7a.apk`: старые 32-битные телефоны
- `Best-android-vX.Y.Z-x86_64.apk` / `-x86.apk`: эмуляторы, например BlueStacks
- `Best-android-vX.Y.Z-universal.apk`: всё вместе в одном файле побольше

Все распространённые ссылки и подписки, маршрутизация и зашифрованные резервные копии (в файл или на свой сервер WebDAV). VPN для всех приложений или только для выбранных, либо только прокси. Xray, а для TUIC, AnyTLS, Naive и файлов OpenVPN — sing-box. Если сервер перестал отвечать, Best переходит на рабочий сервер той же подписки, а проверка утечек показывает, идёт ли что-то мимо туннеля. Плитка быстрых настроек, виджеты на главном экране в трёх размерах, QR-коды и обновления с GitHub, которые проверяются по SHA-256 перед установкой.

Для сборки нужны JDK 17, Android SDK (платформа 35) и Node.js 20 или новее. В папке `android` команды `node scripts/fetch-libs.mjs` и `node scripts/fetch-singbox.mjs` скачивают библиотеку Xray и sing-box (каждый файл проверяется по SHA-256), затем `gradlew assembleDebug` собирает приложение.

### Сборка из исходного кода (только для разработчиков)

Это нужно, только если вы хотите сами менять код. Чтобы пользоваться Best, просто скачайте его выше.

Нужны Windows 10 / 11 (64-бит), [Node.js](https://nodejs.org) 20 или новее и Git.

```
git clone https://github.com/Mo7amadd/Best.git
cd Best
npm install
```

Программы ядер не хранятся в репозитории. Скачайте их со страниц релизов и распакуйте:

- [Xray-core](https://github.com/XTLS/Xray-core/releases) (`Xray-windows-64.zip`): скопируйте `xray.exe`, `geoip.dat`, `geosite.dat` и `LICENSE` в `resources\cores\xray`
- [sing-box](https://github.com/SagerNet/sing-box/releases) (`sing-box-…-windows-amd64.zip`): скопируйте `sing-box.exe`, `libcronet.dll` и `LICENSE` в `resources\cores\sing-box`

В Best 1.0.8 входят Xray 26.12.22 и sing-box 1.14.10.

- `npm start` запускает Best.
- `npm test` запускает модульные и фазз-тесты. `npm run test:ui`, `test:perf` и `test:soak` проверяют само приложение.
- `npm run dist` собирает установщик и портативную версию в папке `dist`.
- На Mac (macOS 12 или новее с Xcode Command Line Tools) `npm run dist:mac` скачивает ядра для macOS (каждое проверяется по SHA-256), собирает вспомогательную службу TUN и создаёт файлы dmg и zip в папке `dist`.

### Лицензия

Best — свободная программа под лицензией [GNU General Public License v3.0 или новее](LICENSE). Лицензии входящих в неё компонентов перечислены в [THIRD-PARTY-NOTICES](build/THIRD-PARTY-NOTICES.txt).

</details>

<details>
<summary><b>فارسی</b></summary>

<div dir="rtl">

برنامه‌ی Best یک پروکسی سریع و امن برای ویندوز و مک است که با هسته‌های Xray و sing-box کار می‌کند. هسته‌ی mihomo را هم می‌توان به‌دلخواه نصب کرد.

![Best](docs/screenshots/servers-fa.png)

**دانلود:** از بخش [Releases](../../releases/latest)

- نصب برای همه‌ی کاربرها (در Program Files): <code dir="ltr">Best-Setup-vX.Y.Z.exe</code>
- نسخه‌ی پرتابل، همه‌ی داده‌ها کنار خود برنامه در پوشه‌ی <code dir="ltr">data</code> می‌ماند: <code dir="ltr">Best-vX.Y.Z-portable.zip</code>
- مک با Apple Silicon یا اینتل (بخش مک پایین‌تر): <code dir="ltr">Best-vX.Y.Z-mac-arm64.dmg</code> یا <code dir="ltr">-mac-x64.dmg</code>

**همه‌چیز همراه برنامه است:** هسته‌های Xray و sing-box داخل نصب‌کننده، نسخه‌ی پرتابل و dmg مک هستند و لازم نیست چیز دیگری دانلود کنید. هسته‌ی اختیاری mihomo هم با یک کلیک در صفحه‌ی *به‌روزرسانی* نصب می‌شود.

هش SHA-256 هر فایل در صفحه‌ی نسخه کنار آن آمده است و Best پیش از نصب هر به‌روزرسانی آن را بررسی می‌کند.

**اگر ویندوز پنجره‌ی آبی هشدار نشان داد:** ‏Best گواهی امضای پولی ندارد؛ برای همین بار اول که نصب‌کننده را باز می‌کنید، شاید SmartScreen بنویسد «Windows protected your PC». روی «More info» و بعد «Run anyway» بزنید. Best را فقط از همین صفحه دانلود کنید. برای مطمئن شدن از فایل، در PowerShell دستور <code dir="ltr">Get-FileHash</code> را روی آن اجرا کنید و جواب را با SHA-256 صفحه‌ی نسخه مقایسه کنید.

![اضافه کردن سرورها، تست و اتصال به سریع‌ترین](docs/screenshots/demo-fa.webp)

### امکانات

- **سه هسته، بدون دردسر انتخاب.** Xray، sing-box و به‌دلخواه mihomo. برنامه برای هر سرور هسته‌ای را انتخاب می‌کند که واقعاً آن را اجرا می‌کند.
- **همه‌ی لینک‌ها و اشتراک‌های رایج.** VLESS (با REALITY، XHTTP، Vision و VLESS Encryption)، VMess، Trojan، Shadowsocks (همراه 2022)، Hysteria2، TUIC، WireGuard (فایل .conf هم)، MASQUE، AnyTLS، Naive، SOCKS و HTTP. اشتراک می‌تواند لینک ساده، base64، YAML کلش و mihomo، JSON ایکس‌ری یا SIP008 باشد.
- **فایل‌های OpenVPN** (ویندوز و مک). فایل <code dir="ltr">.ovpn</code> را باز کنید یا روی پنجره رها کنید. اگر سرور نام کاربری و رمز بخواهد Best می‌پرسد، و دستورهای داخل فایل را هیچ‌وقت اجرا نمی‌کند.
- **اشتراک‌هایی که تعداد دستگاه را محدود می‌کنند.** پنل‌هایی مثل 3x-ui و Remnawave می‌توانند تعداد دستگاه‌های هر اشتراک را محدود کنند؛ Best شناسه‌ی دستگاهی (HWID) را که می‌خواهند می‌فرستد. این شناسه ساختگی و برای هر پنل جداست، نه شناسه‌ی واقعی سخت‌افزار، و اسم کامپیوتر فرستاده نمی‌شود.
- **پراکسی سیستم یا TUN.** در حالت TUN همه‌ی برنامه‌ها و DNS از تونل رد می‌شوند. اگر هسته متوقف شود، ترافیک بسته می‌ماند و بیرون نمی‌رود.
- **مسیریابی.** همه از پروکسی، «کشور من مستقیم» (برای هر کشوری)، همه مستقیم، مسدود کردن تبلیغات و قانون‌های دلخواه برای سایت، برنامه یا کشور.
- **تست‌ها.** تأخیر واقعی، UDP و سرعت دانلود. «سریع‌ترین» بهترین سرور را انتخاب می‌کند و گروه سرورها وقتی سروری قطع شود خودشان سراغ سرور بعدی می‌روند.
- **حریم خصوصی.** کانفیگ‌های اشتراک پیش از اجرا پاک‌سازی می‌شوند. پورت‌های محلی فقط روی 127.0.0.1 باز هستند، اشتراک‌گذاری در شبکه‌ی محلی همیشه رمز دارد و پشتیبان‌ها رمزگذاری می‌شوند.
- فارسی (راست‌به‌چپ)، English، Русский و 中文، با چند تم.

### مک (macOS)

برنامه‌ی Best برای macOS 12 (Monterey) و بالاتر، روی مک‌های Apple Silicon (M1 و جدیدتر) و اینتل. ظاهر و کارش مثل نسخه‌ی ویندوز است، TUN هم دارد.

- مک‌های Apple Silicon (M1، M2، M3، M4 و جدیدتر): <code dir="ltr">Best-vX.Y.Z-mac-arm64.dmg</code>
- مک‌های اینتل: <code dir="ltr">Best-vX.Y.Z-mac-x64.dmg</code>
- برای به‌روزرسانی خود برنامه: <code dir="ltr">Best-vX.Y.Z-mac-arm64.zip</code> و <code dir="ltr">-mac-x64.zip</code>

نمی‌دانید مک شما کدام است؟ منوی سیب › *About This Mac*: اگر «Chip» نوشته Apple Silicon است و اگر «Processor … Intel» نوشته اینتل.

فایل dmg را باز کنید و Best را روی *Applications* بکشید. Best امضای پولی اپل ندارد، پس بار اول مک آن را باز نمی‌کند: دکمه‌ی *Done* را بزنید و بعد در *System Settings › Privacy & Security* دکمه‌ی *Open Anyway* را بزنید. راهنمای کوتاه همین مرحله‌ها داخل خود dmg هم هست.

حالت TUN در مک با یک سرویس کمکی کوچک کار می‌کند که با دسترسی root اجرا می‌شود. Best بار اولی که TUN را روشن کنید آن را نصب می‌کند (مک یک بار رمز را می‌پرسد) و از تنظیمات می‌شود پاکش کرد. خود Best هیچ‌وقت با دسترسی root اجرا نمی‌شود.

### اندروید

برنامه‌ی Best برای اندروید روی اندروید ۷.۰ و بالاتر کار می‌کند. نسخه‌های آن با تگ <code dir="ltr">android-v…</code> در بخش [Releases](../../releases) قرار می‌گیرند؛ نسخه‌ای که آنجا نشان <code dir="ltr">Latest</code> دارد برای ویندوز و مک است.

- تقریباً همه‌ی گوشی‌ها: <code dir="ltr">Best-android-vX.Y.Z-arm64-v8a.apk</code>
- گوشی‌های قدیمی ۳۲ بیتی: <code dir="ltr">Best-android-vX.Y.Z-armeabi-v7a.apk</code>
- شبیه‌سازها مثل BlueStacks: <code dir="ltr">Best-android-vX.Y.Z-x86_64.apk</code> یا <code dir="ltr">-x86.apk</code>
- همه‌ی این‌ها در یک فایل بزرگ‌تر: <code dir="ltr">Best-android-vX.Y.Z-universal.apk</code>

همه‌ی لینک‌ها و اشتراک‌های رایج، مسیریابی، و پشتیبان رمزدار (در فایل یا روی سرور WebDAV خودتان). VPN برای همه‌ی برنامه‌ها یا فقط برنامه‌های انتخابی، یا فقط پروکسی. هسته‌ی Xray، و برای TUIC، AnyTLS، Naive و فایل‌های OpenVPN هسته‌ی sing-box. وقتی سرور دیگر جواب ندهد، Best به یک سرور سالم همان اشتراک می‌رود، و آزمون نشتی نشان می‌دهد چیزی بیرون از تونل می‌رود یا نه. کاشی تنظیمات سریع، ویجت صفحه‌ی اصلی در سه اندازه، کد QR، و به‌روزرسانی از گیت‌هاب که پیش از نصب با SHA-256 بررسی می‌شود.

برای ساختن آن JDK 17، Android SDK (پلتفرم ۳۵) و Node.js نسخه‌ی ۲۰ یا بالاتر لازم است. در پوشه‌ی <code dir="ltr">android</code>، دستورهای <code dir="ltr">node scripts/fetch-libs.mjs</code> و <code dir="ltr">node scripts/fetch-singbox.mjs</code> کتابخانه‌ی Xray و sing-box را دانلود می‌کنند (هر کدام با SHA-256 بررسی می‌شود) و بعد <code dir="ltr">gradlew assembleDebug</code> برنامه را می‌سازد.

### ساخت از روی کد (فقط برای برنامه‌نویس‌ها)

فقط وقتی لازم است که بخواهید خودتان کد را تغییر دهید. برای استفاده از Best کافی است آن را از بالا دانلود کنید.

ویندوز ۱۰ یا ۱۱ (۶۴ بیتی)، [Node.js](https://nodejs.org) نسخه‌ی ۲۰ یا بالاتر و Git لازم است.

<div dir="ltr">

```
git clone https://github.com/Mo7amadd/Best.git
cd Best
npm install
```

</div>

برنامه‌های هسته در مخزن نیستند. آن‌ها را از صفحه‌ی انتشار خودشان دانلود و باز کنید:

- از [Xray-core](https://github.com/XTLS/Xray-core/releases) فایل <code dir="ltr">Xray-windows-64.zip</code>: فایل‌های <code dir="ltr">xray.exe</code>، <code dir="ltr">geoip.dat</code>، <code dir="ltr">geosite.dat</code> و <code dir="ltr">LICENSE</code> را در <code dir="ltr">resources\cores\xray</code> بگذارید.
- از [sing-box](https://github.com/SagerNet/sing-box/releases) فایل <code dir="ltr">sing-box-…-windows-amd64.zip</code>: فایل‌های <code dir="ltr">sing-box.exe</code>، <code dir="ltr">libcronet.dll</code> و <code dir="ltr">LICENSE</code> را در <code dir="ltr">resources\cores\sing-box</code> بگذارید.

نسخه‌ی 1.0.8 برنامه با Xray 26.12.22 و sing-box 1.14.10 منتشر شده است.

- دستور <code dir="ltr">npm start</code> برنامه را اجرا می‌کند.
- دستور <code dir="ltr">npm test</code> تست‌های واحد و تست‌های بازی (fuzz) را اجرا می‌کند. دستورهای <code dir="ltr">npm run test:ui</code>، <code dir="ltr">test:perf</code> و <code dir="ltr">test:soak</code> خود برنامه را آزمایش می‌کنند.
- دستور <code dir="ltr">npm run dist</code> نصب‌کننده و نسخه‌ی پرتابل را در پوشه‌ی <code dir="ltr">dist</code> می‌سازد.
- روی مک (macOS 12 یا بالاتر با Xcode Command Line Tools) دستور <code dir="ltr">npm run dist:mac</code> هسته‌های مک را دانلود می‌کند (هر کدام با SHA-256 بررسی می‌شود)، سرویس کمکی TUN را می‌سازد و فایل‌های dmg و zip را در پوشه‌ی <code dir="ltr">dist</code> می‌سازد.

### مجوز

برنامه‌ی Best نرم‌افزار آزاد است و با مجوز [GNU General Public License نسخه‌ی ۳ یا بالاتر](LICENSE) منتشر می‌شود. مجوز اجزایی که همراه آن هستند در [THIRD-PARTY-NOTICES](build/THIRD-PARTY-NOTICES.txt) آمده است.

</div>

</details>

<details>
<summary><b>中文</b></summary>

Best 是一款快速、注重隐私的 Windows 和 macOS 代理客户端，基于 Xray 和 sing-box 内核，也可以另外安装 mihomo 内核。

![Best](docs/screenshots/servers-zh.png)

**下载：** 在 [Releases](../../releases/latest) 页面

- `Best-Setup-vX.Y.Z.exe`：为所有用户安装（Program Files）
- `Best-vX.Y.Z-portable.zip`：便携版（所有数据都保存在它的 `data` 文件夹中）
- `Best-vX.Y.Z-mac-arm64.dmg` / `-mac-x64.dmg`：Apple Silicon / Intel Mac（见下方 macOS 部分）

**一切都已包含：** 安装程序、便携版和 Mac dmg 已内置 Xray 和 sing-box 内核，无需另外下载。可选的 mihomo 内核可在“更新”页面一键安装。

每个文件的 SHA-256 校验值显示在发布页面上，Best 在安装更新前会先校验。

**如果 Windows 显示蓝色警告：** Best 没有付费的代码签名证书，因此首次打开安装程序时，SmartScreen 可能提示“Windows 已保护你的电脑”。请点击“更多信息”，再点击“仍要运行”。请只从本页面下载 Best；如需核对文件，可在 PowerShell 中对其运行 `Get-FileHash`，并与发布页面上的 SHA-256 进行比较。

![添加服务器、测试并连接最快的服务器](docs/screenshots/demo-zh.webp)

### 功能

- **三个内核，自动选择。** Xray、sing-box 以及（可选的）mihomo。Best 会为每个服务器选择真正能运行它的内核。
- **支持所有常见链接和订阅。** VLESS（REALITY、XHTTP、Vision、VLESS Encryption）、VMess、Trojan、Shadowsocks（包括 2022）、Hysteria2、TUIC、WireGuard（也支持 .conf 文件）、MASQUE、AnyTLS、Naive、SOCKS 和 HTTP。订阅可以是普通链接、base64、Clash / mihomo YAML、Xray JSON 或 SIP008。
- **OpenVPN 文件**（Windows 和 macOS）。打开 `.ovpn` 文件或将其拖到窗口上。服务器需要用户名和密码时 Best 会询问，并且从不运行文件中的命令。
- **限制设备数量的订阅。** 3x-ui 和 Remnawave 等面板可以限制每个订阅的设备数量；Best 会发送它们需要的设备 ID（HWID）。该 ID 是生成的，每个面板各不相同，并非真实的硬件 ID，也不会发送计算机名称。
- **系统代理或 TUN。** 在 TUN 模式下，所有应用（包括 DNS）都经过隧道。如果内核停止，流量会被阻断，而不会泄漏。
- **路由。** 全局、“本国直连”（任何国家均可）、直连，以及广告拦截和针对网站、应用或国家的自定义规则。
- **测试。** 真实延迟、UDP 和下载速度。“使用最快”会选出最好的服务器，服务器组在某个服务器失效时会自动切换。
- **注重隐私。** 来自订阅的配置在运行前会被清理。本地端口只监听 127.0.0.1，局域网共享始终需要密码，备份经过加密。
- English、Русский、فارسی（从右到左）和中文，并有多种主题。

### macOS

Best 支持 macOS 12（Monterey）及更新版本，适用于 Apple Silicon（M1 及更新）和 Intel Mac。外观和功能与 Windows 版相同，也支持 TUN。

- `Best-vX.Y.Z-mac-arm64.dmg`：Apple Silicon（M1、M2、M3、M4 及更新）
- `Best-vX.Y.Z-mac-x64.dmg`：Intel
- `Best-vX.Y.Z-mac-arm64.zip` / `-mac-x64.zip`：供 Best 自身更新使用

不确定你的 Mac 是哪种？苹果菜单 ›“关于本机”：显示“芯片”的是 Apple Silicon，显示“处理器 … Intel”的是 Intel。

打开 dmg，将 Best 拖到“应用程序”（Applications）。Best 没有付费的 Apple 签名，所以第一次 macOS 不会打开它：点击“完成”，然后在“系统设置 › 隐私与安全性”中点击“仍要打开”。dmg 中附有这些步骤的简短说明。

macOS 上的 TUN 通过一个以 root 权限运行的小型辅助服务工作。第一次开启 TUN 时 Best 会安装它（macOS 只询问一次密码），也可以在设置中移除它。Best 本身从不以 root 权限运行。

### Android

Best for Android 支持 Android 7.0 及以上。它的版本标签为 `android-v…`，在 [Releases](../../releases) 页面上；那里标记为 *Latest* 的版本适用于 Windows 和 macOS。

- `Best-android-vX.Y.Z-arm64-v8a.apk`：几乎所有手机
- `Best-android-vX.Y.Z-armeabi-v7a.apk`：较旧的 32 位手机
- `Best-android-vX.Y.Z-x86_64.apk` / `-x86.apk`：BlueStacks 等模拟器
- `Best-android-vX.Y.Z-universal.apk`：以上全部合在一个较大的文件中

支持所有常见链接和订阅、路由，以及加密备份（保存到文件或你自己的 WebDAV 服务器）。可以让所有应用或只让选定的应用使用 VPN，也可以只用代理。由 Xray 运行，TUIC、AnyTLS、Naive 和 OpenVPN 文件使用 sing-box。服务器不再响应时，Best 会切换到同一订阅中可用的服务器；泄漏测试会显示是否有流量绕过隧道。快捷设置磁贴、三种尺寸的主屏幕小部件、二维码，以及来自 GitHub 的更新（安装前会校验 SHA-256）。

构建需要 JDK 17、Android SDK（平台 35）和 Node.js 20 或更新版本。在 `android` 文件夹中，`node scripts/fetch-libs.mjs` 和 `node scripts/fetch-singbox.mjs` 会下载 Xray 库和 sing-box（每个都经过 SHA-256 校验），然后 `gradlew assembleDebug` 构建应用。

### 从源代码构建（仅限开发者）

只有在您想自己修改代码时才需要。如果只是使用 Best，直接从上面下载即可。

需要 Windows 10 / 11（64 位）、[Node.js](https://nodejs.org) 20 或更新版本以及 Git。

```
git clone https://github.com/Mo7amadd/Best.git
cd Best
npm install
```

内核程序不保存在仓库中。请从它们各自的发布页面下载并解压：

- [Xray-core](https://github.com/XTLS/Xray-core/releases)（`Xray-windows-64.zip`）：将 `xray.exe`、`geoip.dat`、`geosite.dat` 和 `LICENSE` 复制到 `resources\cores\xray`
- [sing-box](https://github.com/SagerNet/sing-box/releases)（`sing-box-…-windows-amd64.zip`）：将 `sing-box.exe`、`libcronet.dll` 和 `LICENSE` 复制到 `resources\cores\sing-box`

Best 1.0.8 附带 Xray 26.12.22 和 sing-box 1.14.10。

- `npm start` 运行 Best。
- `npm test` 运行单元测试和模糊测试。`npm run test:ui`、`test:perf` 和 `test:soak` 对应用本身进行测试。
- `npm run dist` 在 `dist` 中构建安装程序和便携版。
- 在 Mac 上（macOS 12 或更新版本，并已安装 Xcode Command Line Tools），`npm run dist:mac` 会下载 macOS 内核（每个都经过 SHA-256 校验）、构建 TUN 辅助服务，并在 `dist` 中生成 dmg 和 zip 文件。

### 许可证

Best 是自由软件，采用 [GNU General Public License v3.0 或更高版本](LICENSE) 许可。它附带组件的许可证列在 [THIRD-PARTY-NOTICES](build/THIRD-PARTY-NOTICES.txt) 中。

</details>
