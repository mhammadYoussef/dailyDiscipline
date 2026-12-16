// Prayer UI extends the foundation's persisted en/ar language preference.
export const prayerLabels = {
  en: {
    locale:'en',history:'📚 Prayer History',previousDay:'◀ Previous Day',nextDay:'Next Day ▶',today:'🕌 Return to Today',selectDate:'📅 Select Date',calendar:'🗓 Weekly Calendar',previousWeek:'◀ Previous Week',nextWeek:'Next Week ▶',
    datePrompt:'Send a calendar date as YYYY-MM-DD. Future prayer dates are not allowed.',futureDate:'Future prayer dates cannot be selected or completed.',future:'Future',
    calendarNote:'Monday–Sunday. Counts use saved prayer dates; unrecorded does not mean missed. Future days cannot be selected.',
    recordZone:'Date/timezone preserved from saved prayer records.',mixedZones:'Records have different saved timezones; each is shown separately. New records use the displayed view timezone.',newRecordZone:'A new record uses the displayed date and timezone. Confirm these before recording; no actual completion time is assumed.',
    savedSchedule:'Saved provider schedule snapshot. Its configuration is shown below; it is not linked to an individual completion record.',archiveExpired:'Archive cache expiry has passed; this saved snapshot is not a fresh provider response.',
    historyUnavailable:'No validated historical schedule is available. You can still record prayers for this date and timezone.',multipleSchedules:'Multiple saved configurations exist. Select a saved schedule; no configuration has been guessed.',
    savedSchedules:'📋 Saved Schedules',snapshotNote:'Choose a saved configuration (up to 20 most recently fetched). These are provider snapshots, not proof of the settings used when a prayer was performed.',
    recalculate:'🔎 Calculate with current settings',currentSchedule:'Calculated using CURRENT prayer settings.',currentSettingsWarning:'These times do not reconstruct your historical location or religious calculation preferences.',
    title:"🕌 Today's Prayers", settings:'⚙️ Prayer settings', refresh:'🔄 Refresh', home:'🏠 Main Menu', back:'⬅️ Back', cancel:'Cancel', save:'Save', edit:'Edit', retry:'Retry',
    names:['Fajr','Dhuhr','Asr','Maghrib','Isha'], sunrise:'Sunrise (information only)', progress:'Progress',
    unavailable:'Prayer times are unavailable. You can still record prayers for the displayed date.', stale:'⚠️ Stale cached schedule — provider unavailable.', cached:'Validated cached schedule', fresh:'Freshly fetched schedule',
    configure:'Configure prayer settings first. No location, calculation method or Asr preference will be chosen for you.',
    prompts:[
      'Send a location label (1–120 characters).',
      'Send latitude, longitude (for example: 0, 0), or attach a Telegram location using 📎 → Location. Coordinates alone do not select a calculation method.',
      'Send an IANA timezone, for example Asia/Beirut. This controls local dates and displayed times.',
      'Choose a calculation method from the provider catalog. Methods use different authorities/angles; choose the authority you follow. Names below are supplied by AlAdhan.',
      'Choose Asr calculation explicitly: Standard uses shadow factor 1; Hanafi uses factor 2. This preference is separate from the calculation authority.',
      'Review your settings, then Save. Edit restarts the draft; nothing is persisted until Save.'
    ],
    standard:'Standard (factor 1)', hanafi:'Hanafi (factor 2)', saved:'Settings saved.', recorded:'Prayer record updated.', invalid:'Invalid input. Check the requested format and try again.',
    expired:'This menu is outdated or the local date/settings changed. Reload and try again.', failed:'The operation could not be completed. Please try again.', methodsFailed:'The calculation catalog is unavailable. Retry later; no method was selected.',
    complete:'Record completed', undo:'Undo completion', restore:'Restore completion', correct:'Correct actual time',
    unknown:'Unknown', actual:'Actual completion time', reported:'First reported at', unrecorded:'Unrecorded', completed:'Completed', undone:'Undone',
    correction:'Send the actual completion timestamp with a UTC offset, e.g. YYYY-MM-DDTHH:mm:ss+02:00, or "unknown" to remove the actual time. Future times are rejected. The selected prayer date stays unchanged.',
    reporting:'Recording confirms the prayer was performed; actual time stays unknown until explicitly supplied. Unrecorded does not mean missed.',
    method:'Calculation method', asr:'Asr method', zone:'Timezone', coordinates:'Coordinates', next:'Next', previous:'Previous'
  },
  ar: {
    locale:'ar',history:'📚 سجل الصلاة',previousDay:'◀ اليوم السابق',nextDay:'اليوم التالي ▶',today:'🕌 العودة إلى اليوم',selectDate:'📅 اختيار التاريخ',calendar:'🗓 تقويم الأسبوع',previousWeek:'◀ الأسبوع السابق',nextWeek:'الأسبوع التالي ▶',
    datePrompt:'أرسل تاريخاً بصيغة YYYY-MM-DD. لا يمكن اختيار تواريخ الصلاة المستقبلية.',futureDate:'لا يمكن اختيار تاريخ مستقبلي أو تسجيل الصلاة له.',future:'مستقبل',
    calendarNote:'من الاثنين إلى الأحد. الأعداد حسب تواريخ الصلاة المحفوظة؛ عدم التسجيل لا يعني الفوات. لا يمكن اختيار الأيام المستقبلية.',
    recordZone:'التاريخ والمنطقة الزمنية محفوظان من سجلات الصلاة.',mixedZones:'للسجلات مناطق زمنية محفوظة مختلفة تظهر بجانبها. تستخدم السجلات الجديدة المنطقة الزمنية المعروضة.',newRecordZone:'يستخدم السجل الجديد التاريخ والمنطقة الزمنية المعروضين. تحقق منهما قبل التسجيل؛ لا نفترض وقت الأداء الفعلي.',
    savedSchedule:'جدول محفوظ من المصدر. إعداداته موضحة أدناه؛ ليس مرتبطاً بسجل أداء صلاة بعينه.',archiveExpired:'انتهت صلاحية ذاكرة الجدول؛ هذه نسخة محفوظة وليست استجابة جديدة من المصدر.',
    historyUnavailable:'لا يوجد جدول تاريخي صالح. يمكنك تسجيل الصلاة لهذا التاريخ والمنطقة الزمنية.',multipleSchedules:'توجد إعدادات محفوظة متعددة. اختر جدولاً محفوظاً؛ لم نفترض أي إعدادات نيابة عنك.',
    savedSchedules:'📋 الجداول المحفوظة',snapshotNote:'اختر إعدادات محفوظة (آخر 20 جدولاً حسب الجلب). هذه نسخ من المصدر ولا تثبت الإعدادات المستخدمة وقت أداء الصلاة.',
    recalculate:'🔎 الحساب بالإعدادات الحالية',currentSchedule:'حُسبت الأوقات بإعدادات الصلاة الحالية.',currentSettingsWarning:'هذه الأوقات لا تعيد بناء موقعك أو اختيارات الحساب الدينية في الماضي.',
    title:'🕌 صلوات اليوم',settings:'⚙️ إعدادات الصلاة',refresh:'🔄 تحديث',home:'🏠 القائمة الرئيسية',back:'⬅️ رجوع',cancel:'إلغاء',save:'حفظ',edit:'تعديل',retry:'إعادة المحاولة',
    names:['الفجر','الظهر','العصر','المغرب','العشاء'],sunrise:'الشروق (للمعلومات فقط)',progress:'الإنجاز',
    unavailable:'أوقات الصلاة غير متاحة. يمكنك تسجيل الصلوات للتاريخ المعروض.',stale:'⚠️ جدول مخزن قديم — المصدر غير متاح.',cached:'جدول مخزن تم التحقق منه',fresh:'جدول جديد من المصدر',
    configure:'أكمل إعدادات الصلاة أولاً. لن نختار موقعك أو طريقة الحساب أو مذهب العصر نيابة عنك.',
    prompts:[
      'أرسل اسماً للموقع (من 1 إلى 120 حرفاً).',
      'أرسل خط العرض، خط الطول مثل: 0, 0 أو أرفق موقع تيليغرام عبر 📎 ← الموقع. الإحداثيات لا تحدد طريقة الحساب.',
      'أرسل منطقة زمنية بصيغة IANA مثل Asia/Beirut. تحدد هذه المنطقة التاريخ المحلي والأوقات المعروضة.',
      'اختر طريقة الحساب من قائمة المصدر. تختلف الجهات والزوايا؛ اختر الجهة التي تتبعها. الأسماء التالية من AlAdhan.',
      'اختر حساب العصر صراحةً: القياسي يستخدم معامل ظل 1 والحنفي معامل 2. هذا الخيار مستقل عن جهة الحساب.',
      'راجع الإعدادات ثم احفظ. التعديل يبدأ المسودة مجدداً؛ لا تُحفظ الإعدادات قبل الضغط على حفظ.'
    ],
    standard:'قياسي (معامل 1)',hanafi:'حنفي (معامل 2)',saved:'تم حفظ الإعدادات.',recorded:'تم تحديث سجل الصلاة.',invalid:'إدخال غير صالح. تحقق من الصيغة وحاول مجدداً.',
    expired:'هذه القائمة قديمة أو تغير التاريخ المحلي أو الإعدادات. حدّث وحاول مجدداً.',failed:'تعذر إكمال العملية. حاول مجدداً.',methodsFailed:'قائمة طرق الحساب غير متاحة. حاول لاحقاً؛ لم نحدد طريقة تلقائياً.',
    complete:'تسجيل أداء الصلاة',undo:'تراجع عن التسجيل',restore:'استعادة التسجيل',correct:'تصحيح وقت الأداء',unknown:'غير معروف',actual:'وقت الأداء الفعلي',reported:'وقت أول تسجيل',unrecorded:'غير مسجلة',completed:'مسجلة',undone:'تم التراجع',
    correction:'أرسل وقت الأداء الفعلي مع فرق التوقيت مثل YYYY-MM-DDTHH:mm:ss+02:00 أو «غير معروف» لحذف وقت الأداء. لا يُقبل وقت مستقبلي. يبقى تاريخ الصلاة المحدد كما هو.',
    reporting:'التسجيل يؤكد أداء الصلاة؛ يبقى وقت الأداء غير معروف حتى تدخله صراحةً. عدم التسجيل لا يعني فوات الصلاة.',
    method:'طريقة الحساب',asr:'حساب العصر',zone:'المنطقة الزمنية',coordinates:'الإحداثيات',next:'التالي',previous:'السابق'
  }
};
