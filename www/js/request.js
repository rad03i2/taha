// طلب تعديل: نص أو تسجيل صوتي يُرسل إلى المبرمج عبر واتساب (يفتح الدردشة مع الرقم ومعها الرسالة أو الملف).
import * as S from './store.js';
import * as SY from './sync.js';
import { BUILD } from './version.js';
import { icon, toast } from './ui.js';
import { startRec, stopRec, cancelRec } from './rec.js';

const PHONE = '9647511485389'; // 7511485389 العراق
const C = () => window.Capacitor;
const native = () => !!(C() && C().isNativePlatform && C().isNativePlatform());
const W = () => C() && C().Plugins && C().Plugins.GLPower;
const FS = () => C() && C().Plugins && C().Plugins.Filesystem;
const hist = () => { try { return JSON.parse(localStorage.getItem('gl.reqs') || '[]'); } catch (e) { return []; } };
const keep = (r) => { const l = hist(); l.unshift(r); try { localStorage.setItem('gl.reqs', JSON.stringify(l.slice(0, 30))); } catch (e) { /* لا شيء */ } };

const head = () => {
  const u = SY.user();
  return `*طلب تعديل — حسابات المولدة*\nمن: ${S.settings().user || '—'}${u ? ` (${u.role === 'manager' ? 'مدير' : 'مشرف'})` : ''}\nالإصدار: 1.2.${BUILD || 0}\n${new Date().toLocaleString('en-GB')}`;
};
const waLink = (text) => `https://wa.me/${PHONE}?text=${encodeURIComponent(text)}`;

async function openText(text) {
  if (native() && W() && W().openWhatsApp) return W().openWhatsApp({ phone: PHONE, text });
  window.open(waLink(text), '_blank');
}
export async function sendText(text) {
  const msg = `${head()}\n\n${text}`;
  keep({ id: String(Date.now()), type: 'text', text, at: Date.now() });
  await openText(msg);
}
export async function sendVoice(rec) {
  const name = `req-${Date.now()}.wav`;
  keep({ id: name, type: 'voice', text: '', file: name, at: Date.now() });
  if (native() && FS() && W() && W().whatsappSend) {
    await FS().writeFile({ path: name, data: rec.base64, directory: 'CACHE' });
    try { await FS().writeFile({ path: `requests/${name}`, data: rec.base64, directory: 'DATA', recursive: true }); } catch (e) { /* النسخة الدائمة اختيارية */ }
    return W().whatsappSend({ phone: PHONE, text: `${head()}\n(تسجيل صوتي مرفق)`, file: name, mime: 'audio/wav' });
  }
  // المتصفح: نزّل الملف وافتح الدردشة
  const a = document.createElement('a'); a.href = URL.createObjectURL(rec.blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  window.open(waLink(`${head()}\n(تسجيل صوتي: أرفق الملف الذي نُزِّل)`), '_blank');
}
export async function resend(id) {
  const r = hist().find((x) => x.id === id); if (!r) return;
  if (r.type === 'text') return openText(`${head()}\n\n${r.text}`);
  if (native() && FS() && W()) {
    try {
      const f = await FS().readFile({ path: `requests/${r.file}`, directory: 'DATA' });
      await FS().writeFile({ path: r.file, data: f.data, directory: 'CACHE' });
      return W().whatsappSend({ phone: PHONE, text: `${head()}\n(تسجيل صوتي مرفق)`, file: r.file, mime: 'audio/wav' });
    } catch (e) { toast('تعذّر العثور على التسجيل المحفوظ'); }
  }
}

/* ───── واجهة الطلب ───── */
export function mountRequest(root) {
  let mode = ''; let phase = 'idle'; let rec = null; let timer = 0; let url = '';
  const mm = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  const draw = () => {
    if (mode === '') {
      root.innerHTML = `<div class="rq-pick"><button class="rq-card" data-m="text">${icon('text')}<b>كتابة نص</b><small>اكتب ما تريد تعديله أو إضافته</small></button><button class="rq-card" data-m="voice">${icon('mic')}<b>تسجيل صوتي</b><small>سجّل طلبك بصوتك وأرسله</small></button></div><p class="hint" style="text-align:center">يفتح واتساب على دردشة المبرمج ومعها رسالتك، وما عليك إلا الضغط على إرسال.</p>`;
    } else if (mode === 'text') {
      root.innerHTML = `<div class="card"><label class="field"><span>اكتب طلبك بالتفصيل</span><textarea id="rq-t" rows="7" placeholder="مثال: أريد إضافة…"></textarea></label><button class="btn primary block lg" data-send-text>${icon('send')}إرسال عبر واتساب</button><button class="btn ghost block" data-m="">رجوع</button></div>`;
    } else if (phase === 'idle') {
      root.innerHTML = `<div class="card rq-rec"><button class="rec-btn" data-rec>${icon('mic')}</button><b>اضغط للتسجيل</b><small>تحدّث بوضوح، الحد الأقصى 3 دقائق</small><button class="btn ghost block" data-m="">رجوع</button></div>`;
    } else if (phase === 'rec') {
      root.innerHTML = `<div class="card rq-rec"><button class="rec-btn on" data-stop style="--lvl:0">${icon('stop')}</button><b class="rec-t">00:00</b><small>جارٍ التسجيل… اضغط للإيقاف</small></div>`;
    } else {
      root.innerHTML = `<div class="card rq-rec"><b>تم التسجيل (${mm(rec.seconds)})</b><audio controls src="${url}" style="width:100%"></audio><div class="btn-row" style="width:100%"><button class="btn soft grow" data-again>إعادة التسجيل</button><button class="btn primary grow" data-send-voice>${icon('send')}إرسال</button></div></div>`;
    }
  };
  const stop = async () => {
    clearInterval(timer); const r = await stopRec(); if (!r) return;
    rec = r; url = URL.createObjectURL(r.blob); phase = 'ready'; draw();
  };
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-m')) { mode = b.dataset.m; phase = 'idle'; if (mode === '') cancelRec(); draw(); const t = root.querySelector('#rq-t'); if (t) setTimeout(() => t.focus(), 150); }
    else if (b.hasAttribute('data-send-text')) { const t = root.querySelector('#rq-t').value.trim(); if (!t) return toast('اكتب نص الطلب أولًا'); await sendText(t); toast('فُتح واتساب، اضغط إرسال'); }
    else if (b.hasAttribute('data-rec')) {
      try {
        await startRec((l) => { const el = root.querySelector('.rec-btn'); if (el) el.style.setProperty('--lvl', Math.min(1, l * 6).toFixed(2)); });
        phase = 'rec'; draw(); const t0 = Date.now();
        timer = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); const el = root.querySelector('.rec-t'); if (el) el.textContent = mm(s); if (s >= 180) stop(); }, 250);
      } catch (err) { toast('تعذّر الوصول للميكروفون. اسمح للتطبيق بالتسجيل الصوتي من إعدادات الهاتف'); }
    } else if (b.hasAttribute('data-stop')) await stop();
    else if (b.hasAttribute('data-again')) { phase = 'idle'; draw(); }
    else if (b.hasAttribute('data-send-voice')) { await sendVoice(rec); toast('فُتح واتساب، اضغط إرسال'); }
  });
  draw();
  return () => { clearInterval(timer); cancelRec(); };
}
