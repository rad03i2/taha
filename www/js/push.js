// تنبيهات خارج التطبيق (أندرويد): خدمة أصلية في الخلفية تسمع قناة Supabase اللحظية وتعرض إشعارات الهاتف. بلا Firebase.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import * as SY from './sync.js';
import * as S from './store.js';
import { openSheet, closeSheet, icon } from './ui.js';
import { nav } from './nav.js';

const C = () => window.Capacitor;
const native = () => !!(C() && C().isNativePlatform && C().isNativePlatform());
const W = () => C() && C().Plugins && C().Plugins.GLPower;
export const hasNative = () => native();
export const powerReady = () => native() && !!W();

const watchOn = () => S.settings().watch !== false;

// تشغيل خدمة التنبيهات (بعد الدخول وعند كل فتح للتطبيق). تطلب إذن الإشعارات أول مرة.
export async function startWatch({ ask = true } = {}) {
  if (!powerReady() || !SY.user() || !watchOn()) return 'off';
  try {
    let g = await W().notifState();
    if (!g.granted && ask) g = await W().requestNotif();
    if (!g.granted) return 'denied';
    await W().startWatch({ url: SUPABASE_URL, key: SUPABASE_KEY, token: SY.cfg().token, ws: SY.user().ws, name: SY.user().display, uid: SY.user().id });
    return 'ok';
  } catch (e) { console.warn('startWatch', e); return 'error'; }
}
export const stopWatch = () => { try { return W().stopWatch(); } catch (e) { return null; } };

// النقر على إشعار يفتح الشاشة المناسبة
export async function takeRoute() {
  if (!powerReady()) return;
  try { const r = (await W().takeRoute()).route; if (r) nav.go(r); } catch (e) { /* لا شيء */ }
}

export const power = {
  async ignoring() { try { return !!(await W().isIgnoring()).value; } catch (e) { return false; } },
  request: () => W().request(),
  notifSettings: () => W().notificationSettings(),
  appSettings: () => W().appSettings(),
  async status() { try { return (await W().watchStatus()) || {}; } catch (e) { return {}; } },
  async autostart() { try { return (await W().autostart()) || {}; } catch (e) { return { opened: false }; } },
};

// شركات تُغلق التطبيقات التي في الخلفية فلا تصل التنبيهات: [الاسم، النصيحة]
const OEM = {
  xiaomi: ['شاومي', 'فعّل «التشغيل التلقائي» للتطبيق. وفي قائمة التطبيقات الأخيرة اضغط مطولًا على التطبيق واختر القفل، وفي إعدادات البطارية اختر «بلا قيود».'],
  huawei: ['هواوي/هونر', 'أوقف الإدارة التلقائية للتطبيق وفعّل «التشغيل التلقائي» و«التشغيل في الخلفية».'],
  oppo: ['أوبو/ريلمي', 'فعّل «السماح بالتشغيل التلقائي» و«السماح بالنشاط في الخلفية»، وثبّت التطبيق (قفل) في قائمة التطبيقات الأخيرة.'],
  oneplus: ['ون بلس', 'فعّل «السماح بالتشغيل التلقائي» و«السماح بالنشاط في الخلفية»، وثبّت التطبيق (قفل) في قائمة التطبيقات الأخيرة.'],
  vivo: ['فيفو', 'فعّل «التشغيل التلقائي» و«النشاط في الخلفية العالي» للتطبيق.'],
  samsung: ['سامسونج', 'أضف التطبيق إلى «التطبيقات التي لا تنام أبدًا» في إعدادات البطارية.'],
  transsion: ['تكنو/إنفينكس', 'فعّل «التشغيل التلقائي» وأضف التطبيق إلى التطبيقات المحمية.'],
};
const mark = (k) => { try { localStorage.setItem(k, '1'); } catch (e) { /* لا شيء */ } };

// نافذة تظهر مرة واحدة: السماح للتطبيق بالعمل في الخلفية دون تقييد البطارية، ثم (لهواتف بعض الشركات) خطوة «التشغيل التلقائي»
export async function askPowerOnce() {
  if (!powerReady() || !SY.user()) return;
  try { if (localStorage.getItem('gl.powerAsked')) return askOemOnce(); } catch (e) { return; }
  if (await power.ignoring()) { mark('gl.powerAsked'); return askOemOnce(); }
  const w = openSheet(`<h3 class="sh-title">وصول التنبيهات بسرعة</h3>
    <p class="muted pad-b">لتصلك تنبيهات التسديد والملاحظات فورًا حتى والتطبيق مغلق أو الهاتف في وضع توفير البطارية، اسمح للتطبيق بالعمل في الخلفية دون تقييد.</p>
    <button class="btn primary block lg" data-go>${icon('battery')}السماح الآن</button>
    <button class="btn ghost block" data-later>لاحقًا</button>`);
  const done = (go) => { mark('gl.powerAsked'); closeSheet(); if (go) power.request(); setTimeout(askOemOnce, go ? 1200 : 400); };
  w.querySelector('[data-go]').onclick = () => done(true);
  w.querySelector('[data-later]').onclick = () => done(false);
}

async function askOemOnce() {
  if (!powerReady() || !SY.user()) return;
  try { if (localStorage.getItem('gl.oemAsked')) return; } catch (e) { return; }
  const o = OEM[(await power.status()).oem];
  if (!o) { mark('gl.oemAsked'); return; }
  const w = openSheet(`<h3 class="sh-title">تثبيت التنبيهات على هاتف ${o[0]}</h3>
    <p class="muted pad-b">بعض هواتف ${o[0]} تُغلق التطبيقات التي في الخلفية بعد مسحها فلا تصلك التنبيهات. ${o[1]}</p>
    <button class="btn primary block lg" data-go>${icon('bell')}فتح الإعدادات</button>
    <button class="btn ghost block" data-later>لاحقًا</button>`);
  const done = (go) => { mark('gl.oemAsked'); closeSheet(); if (go) power.autostart(); };
  w.querySelector('[data-go]').onclick = () => done(true);
  w.querySelector('[data-later]').onclick = () => done(false);
}

// بطاقة الإعدادات في «المزيد»: حالة واحدة وأزرار أساسية فقط. تظهر تنبيهات إضافية فقط عند وجود ما يعطّل وصول التنبيهات
export async function pushCardHtml() {
  if (!powerReady()) return '';
  let granted = false; try { granted = !!(await W().notifState()).granted; } catch (e) { /* لا شيء */ }
  const [st, ign] = await Promise.all([power.status(), power.ignoring()]);
  const on = watchOn();
  const chip = (ok, t) => `<span class="chip ${ok ? 'paid' : 'debt'}">${t}</span>`;
  const muted = on && granted && (st.notifEnabled === false || (st.chan >= 0 && st.chan <= 2)); // الإشعارات محجوبة أو القناة صامتة
  const o = OEM[st.oem];
  const state = on ? (granted ? chip(true, 'مفعّلة') : chip(false, 'مفعّلة · يلزم السماح بالإشعارات')) : chip(false, 'متوقفة');
  const warns = (on ? [muted ? chip(false, 'إشعارات الهاتف صامتة أو محجوبة') : '', !ign ? chip(false, 'قيود البطارية قد تؤخر التنبيهات') : ''] : []).join('');
  return `<div class="card sync">
    <div class="sync-h">${icon('bell')}<div><b>التنبيهات خارج التطبيق</b><small>تصلك على الهاتف حتى والتطبيق مغلق</small></div></div>
    <div class="sync-st">${state}${warns}</div>
    <div class="btn-row"><button class="btn soft" data-act="watch-toggle">${icon('bell')}${on ? 'إيقاف' : 'تفعيل'}</button><button class="btn soft" data-act="power-request">${icon('battery')}البطارية</button></div>
    <div class="btn-row"><button class="btn soft" data-act="notif-settings">إعدادات إشعارات الهاتف</button><button class="btn soft" data-act="app-settings">إعدادات التطبيق</button></div>
    ${o ? `<div class="btn-row"><button class="btn soft" data-act="autostart">التشغيل التلقائي لهاتف ${o[0]}</button></div>` : ''}
  </div>`;
}
