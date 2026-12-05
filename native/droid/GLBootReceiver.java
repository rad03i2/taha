package com.taha.generator;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * يعيد تشغيل خدمة التنبيهات بعد إعادة تشغيل الهاتف أو تحديث التطبيق، ويستقبل نبضة المنبّه الاحتياطي (كل 3 دقائق):
 * إن كانت الخدمة حيّة تفحص الاتصال وتسحب، وإن أنهتها الشركة المصنّعة تُعاد من هنا.
 */
public class GLBootReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context ctx, Intent intent) {
    try {
      String t = ctx.getSharedPreferences(GLWatchService.PREFS, Context.MODE_PRIVATE).getString("token", "");
      if (t == null || t.isEmpty()) { GLWatchService.cancelWd(ctx); return; } // لا حساب مسجّل: لا حاجة للمنبّه
      String a = intent == null || intent.getAction() == null ? "" : intent.getAction();
      boolean wd = GLWatchService.ACT_WD.equals(a);
      if (wd && GLWatchService.inst != null) { GLWatchService.poke(); return; }
      GLWatchService.ev(ctx, wd ? "المنبّه الاحتياطي: الخدمة كانت متوقفة فأُعيد تشغيلها" : "إعادة تشغيل الخدمة بعد الإقلاع أو التحديث");
      GLWatchService.start(ctx);
    } catch (Exception e) {
      // مثلًا منع أندرويد بدء الخدمة من الخلفية: نجرّب بعد دقيقة
      GLWatchService.scheduleWd(ctx, 60000);
    }
  }
}
