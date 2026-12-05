// جلب مشترك من جهات اتصال الهاتف: قائمة قابلة للبحث، والنقر على جهة يعيد اسمها ورقمها.
// على أندرويد عبر الإضافة الأصلية GLContacts (تطلب إذن READ_CONTACTS عند أول استعمال)، وفي المتصفحات الداعمة عبر Contact Picker.
import { esc, normDigits } from './util.js';
import { icon, openSheet, closeSheet, toast } from './ui.js';
import { avatar } from './views.js';

const C = () => window.Capacitor;
const P = () => C() && C().Plugins && C().Plugins.GLContacts;
export const canPickContact = () => !!P() || !!(navigator.contacts && navigator.contacts.select);

// الأرقام العراقية الدولية → محلية (+9647511485389 ← 07511485389) وإزالة المسافات والشرطات
export function tidyPhone(p) {
  const t = normDigits(p).replace(/[\s\-().]/g, '');
  const m = t.match(/^(?:\+|00)?964(7\d{9})$/);
  return m ? `0${m[1]}` : t;
}
// توحيد النص العربي للبحث: بلا تشكيل، وألف/ياء/هاء موحّدة
const norm = (s) => normDigits(s).toLowerCase().replace(/[ً-ٟـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');

let cache = null;
async function fetchAll() {
  if (cache) return cache;
  const r = await P().list();
  cache = (r.contacts || []).map((x) => ({ n: String(x.n || '').trim(), p: tidyPhone(x.p || '') })).filter((x) => x.p);
  return cache;
}

const LIMIT = 80;
// يرجع {name, phone} أو null إن أُغلقت القائمة بلا اختيار
export function pickContact() {
  return new Promise((resolve) => {
    (async () => {
      if (!P()) {
        if (navigator.contacts && navigator.contacts.select) {
          try {
            const r = await navigator.contacts.select(['name', 'tel'], { multiple: false });
            const c = r && r[0];
            return resolve(c ? { name: (c.name && c.name[0]) || '', phone: tidyPhone((c.tel && c.tel[0]) || '') } : null);
          } catch (e) { return resolve(null); }
        }
        toast('جلب جهات الاتصال يعمل من تطبيق أندرويد على الهاتف');
        return resolve(null);
      }
      let list;
      try { list = await fetchAll(); } catch (e) {
        toast(/denied/i.test(String((e && e.message) || e)) ? 'لم يُمنح إذن جهات الاتصال. فعّله من إعدادات التطبيق في الهاتف' : 'تعذّر قراءة جهات الاتصال');
        return resolve(null);
      }
      let chosen = false;
      const w = openSheet(`<h3 class="sh-title">جهات الاتصال</h3>
        <label class="search">${icon('search')}<input id="ct-q" type="search" placeholder="ابحث بالاسم أو الرقم" autocomplete="off"></label>
        <div id="ct-list" class="ct-list"></div>`, { tall: true });
      const box = w.querySelector('#ct-list'); const q = w.querySelector('#ct-q');
      const draw = () => {
        const t = norm(q.value).trim(); const digits = t.replace(/\D/g, '');
        const hit = t ? list.filter((x) => norm(x.n).includes(t) || (digits.length >= 2 && x.p.replace(/\D/g, '').includes(digits))) : list;
        if (!hit.length) { box.innerHTML = `<p class="muted sm" style="text-align:center;padding:22px 0">${list.length ? 'لا توجد نتيجة' : 'لا توجد جهات اتصال بأرقام في هذا الهاتف'}</p>`; return; }
        box.innerHTML = `<div class="card list" style="box-shadow:none;padding:2px 10px">${hit.slice(0, LIMIT).map((x, i) => `<button type="button" class="set ct-i" data-i="${list.indexOf(x)}">${avatar(x.n || x.p)}<div class="grow"><b>${esc(x.n || x.p)}</b><small dir="ltr" style="text-align:right">${esc(x.p)}</small></div></button>`).join('')}</div>${hit.length > LIMIT ? `<p class="hint" style="text-align:center">يظهر أول ${LIMIT} من ${hit.length} — اكتب أكثر للتضييق</p>` : ''}`;
      };
      draw();
      q.addEventListener('input', draw);
      box.addEventListener('click', (e) => {
        const b = e.target.closest('.ct-i'); if (!b) return;
        const x = list[+b.dataset.i]; if (!x) return;
        chosen = true; closeSheet(); resolve({ name: x.n, phone: x.p });
      });
      // إغلاق القائمة بلا اختيار (السحب/الرجوع) يُنهي الوعد
      const obs = new MutationObserver(() => { if (!document.body.contains(w)) { obs.disconnect(); if (!chosen) resolve(null); } });
      obs.observe(document.body, { childList: true });
    })();
  });
}
