package com.taha.generator;

import android.Manifest;
import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Locale;
import java.net.HttpURLConnection;
import java.net.URL;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** جسر بين الواجهة وأندرويد: خدمة التنبيهات، استثناء البطارية، إذن الإشعارات، فتح الإعدادات. */
@CapacitorPlugin(
  name = "GLPower",
  permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications") }
)
public class GLPowerPlugin extends Plugin {
  static volatile String pendingRoute = null;

  private boolean launch(Intent i) {
    try { i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); getContext().startActivity(i); return true; } catch (Exception e) { return false; }
  }
  private Uri pkg() { return Uri.parse("package:" + getContext().getPackageName()); }

  @PluginMethod
  public void isIgnoring(PluginCall call) {
    boolean v = true;
    if (Build.VERSION.SDK_INT >= 23) {
      PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
      v = pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }
    JSObject r = new JSObject();
    r.put("value", v);
    call.resolve(r);
  }

  @PluginMethod
  public void request(PluginCall call) {
    Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
    i.setData(pkg());
    if (!launch(i)) launch(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
    call.resolve();
  }

  // شاشات «التشغيل التلقائي» المعروفة عند الشركات التي توقف التطبيقات المغلقة: {كلمة من اسم الشركة, الحزمة, الشاشة}
  private static final String[][] AUTOSTART = {
    {"xiaomi", "com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"},
    {"redmi", "com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"},
    {"poco", "com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"},
    {"huawei", "com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
    {"huawei", "com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"},
    {"honor", "com.hihonor.systemmanager", "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
    {"honor", "com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
    {"oppo", "com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"},
    {"oppo", "com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"},
    {"realme", "com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"},
    {"realme", "com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"},
    {"oneplus", "com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity"},
    {"vivo", "com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"},
    {"vivo", "com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"},
    {"iqoo", "com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"},
    {"samsung", "com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity"},
    {"tecno", "com.transsion.phonemaster", "com.cyin.himgr.autostart.AutoStartActivity"},
    {"infinix", "com.transsion.phonemaster", "com.cyin.himgr.autostart.AutoStartActivity"},
    {"itel", "com.transsion.phonemaster", "com.cyin.himgr.autostart.AutoStartActivity"},
    {"asus", "com.asus.mobilemanager", "com.asus.mobilemanager.powersaver.PowerSaverSettings"},
  };

  private static String brand() {
    return ((Build.MANUFACTURER == null ? "" : Build.MANUFACTURER) + " " + (Build.BRAND == null ? "" : Build.BRAND)).toLowerCase(Locale.ROOT);
  }

  // مفتاح الشركة إن كانت من الشركات التي تحتاج إعداد «التشغيل التلقائي» (وإلا فارغ)
  static String oemKey() {
    String b = brand();
    if (b.contains("xiaomi") || b.contains("redmi") || b.contains("poco")) return "xiaomi";
    if (b.contains("huawei") || b.contains("honor")) return "huawei";
    if (b.contains("oppo") || b.contains("realme")) return "oppo";
    if (b.contains("oneplus")) return "oneplus";
    if (b.contains("vivo") || b.contains("iqoo")) return "vivo";
    if (b.contains("samsung")) return "samsung";
    if (b.contains("tecno") || b.contains("infinix") || b.contains("itel") || b.contains("transsion")) return "transsion";
    return "";
  }

  // يفتح صفحة «التشغيل التلقائي» عند الشركة، وإن لم تُفتح فشاشة إعدادات التطبيق
  @PluginMethod
  public void autostart(PluginCall call) {
    String b = brand();
    JSObject r = new JSObject();
    for (String[] a : AUTOSTART) {
      if (!b.contains(a[0])) continue;
      Intent i = new Intent();
      i.setComponent(new ComponentName(a[1], a[2]));
      if (launch(i)) { r.put("opened", true); call.resolve(r); return; }
    }
    Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
    i.setData(pkg());
    launch(i);
    r.put("opened", false);
    call.resolve(r);
  }

  @PluginMethod
  public void notificationSettings(PluginCall call) {
    if (Build.VERSION.SDK_INT >= 26) {
      Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
      i.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
      if (launch(i)) { call.resolve(); return; }
    }
    appSettings(call);
  }

  @PluginMethod
  public void appSettings(PluginCall call) {
    Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
    i.setData(pkg());
    launch(i);
    call.resolve();
  }

  private boolean notifGranted() {
    return Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED;
  }

  @PluginMethod
  public void notifState(PluginCall call) {
    JSObject r = new JSObject();
    r.put("granted", notifGranted());
    call.resolve(r);
  }

  @PluginMethod
  public void requestNotif(PluginCall call) {
    if (notifGranted()) { notifState(call); return; }
    requestPermissionForAlias("notifications", call, "notifResult");
  }

  @PermissionCallback
  private void notifResult(PluginCall call) {
    notifState(call);
  }

  @PluginMethod
  public void startWatch(PluginCall call) {
    SharedPreferences p = getContext().getSharedPreferences(GLWatchService.PREFS, Context.MODE_PRIVATE);
    String tok = call.getString("token", "");
    String old = p.getString("token", "");
    SharedPreferences.Editor e = p.edit()
        .putString("url", call.getString("url", ""))
        .putString("key", call.getString("key", ""))
        .putString("token", tok)
        .putString("ws", call.getString("ws", ""))
        .putString("name", call.getString("name", ""))
        .putString("uid", call.getString("uid", ""));
    if (!tok.equals(old)) e.remove("cursor");
    e.apply();
    try { GLWatchService.start(getContext()); } catch (Exception ex) { /* الخدمة لا تبدأ من الخلفية */ }
    call.resolve();
  }

  // ───── واتساب: نص أو ملف صوتي إلى رقم محدد ─────
  private static final String[] WA = { "com.whatsapp", "com.whatsapp.w4b" };
  private boolean installed(String pkg) {
    try { getContext().getPackageManager().getPackageInfo(pkg, 0); return true; } catch (Exception e) { return false; }
  }

  @PluginMethod
  public void openWhatsApp(PluginCall call) {
    String phone = call.getString("phone", "").replaceAll("[^0-9]", "");
    String text = call.getString("text", "");
    try {
      Uri u = Uri.parse("https://wa.me/" + phone + "?text=" + Uri.encode(text));
      Intent i = new Intent(Intent.ACTION_VIEW, u);
      for (String pk : WA) { if (installed(pk)) { i.setPackage(pk); break; } }
      if (!launch(i)) { call.reject("no whatsapp"); return; }
      call.resolve();
    } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
  }

  @PluginMethod
  public void whatsappSend(PluginCall call) {
    String phone = call.getString("phone", "").replaceAll("[^0-9]", "");
    String text = call.getString("text", "");
    String name = call.getString("file", "");
    String mime = call.getString("mime", "audio/wav");
    try {
      File f = new File(getContext().getCacheDir(), name);
      if (!f.exists()) { call.reject("file missing"); return; }
      Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
      Intent i = new Intent(Intent.ACTION_SEND);
      i.setType(mime);
      i.putExtra(Intent.EXTRA_STREAM, uri);
      if (!text.isEmpty()) i.putExtra(Intent.EXTRA_TEXT, text);
      i.putExtra("jid", phone + "@s.whatsapp.net");
      i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      String pk = null;
      for (String c : WA) { if (installed(c)) { pk = c; break; } }
      if (pk != null) i.setPackage(pk);
      if (!launch(pk != null ? i : Intent.createChooser(i, "إرسال التسجيل"))) { call.reject("no whatsapp"); return; }
      call.resolve();
    } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
  }

  // ───── قفل التطبيق: بصمة الإصبع أو نمط/رمز/كلمة سر الهاتف (نافذة أندرويد الرسمية) ─────
  private static final int AUTH = BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;

  // secure=true إن وُجد للهاتف قفل (بصمة مسجّلة أو نمط أو رمز أو كلمة سر)
  @PluginMethod
  public void authState(PluginCall call) {
    JSObject r = new JSObject();
    try {
      int c = BiometricManager.from(getContext()).canAuthenticate(AUTH);
      r.put("secure", c == BiometricManager.BIOMETRIC_SUCCESS);
      r.put("code", c);
    } catch (Exception e) {
      r.put("secure", false);
    }
    call.resolve(r);
  }

  @PluginMethod
  public void authenticate(final PluginCall call) {
    final FragmentActivity act = getActivity();
    if (act == null) { call.reject("no activity"); return; }
    final String title = call.getString("title", "فتح التطبيق");
    final String subtitle = call.getString("subtitle", "");
    act.runOnUiThread(new Runnable() {
      @Override public void run() {
        try {
          BiometricPrompt.PromptInfo.Builder b = new BiometricPrompt.PromptInfo.Builder()
              .setTitle(title)
              .setAllowedAuthenticators(AUTH);
          if (!subtitle.isEmpty()) b.setSubtitle(subtitle);
          BiometricPrompt bp = new BiometricPrompt(act, ContextCompat.getMainExecutor(act), new BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
              JSObject r = new JSObject(); r.put("ok", true); call.resolve(r);
            }
            @Override public void onAuthenticationError(int code, CharSequence msg) {
              JSObject r = new JSObject(); r.put("ok", false); r.put("code", code); r.put("msg", String.valueOf(msg)); call.resolve(r);
            }
          });
          bp.authenticate(b.build());
        } catch (Exception e) {
          call.reject(String.valueOf(e.getMessage()));
        }
      }
    });
  }

  // ───── حفظ ملف في مكان يختاره المستخدم (نافذة «حفظ باسم» الخاصة بأندرويد، بلا أذونات تخزين) ─────
  @PluginMethod
  public void saveFile(PluginCall call) {
    if (call.getString("data", "").isEmpty()) { call.reject("no data"); return; }
    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
    i.addCategory(Intent.CATEGORY_OPENABLE);
    i.setType(call.getString("mime", "application/json"));
    i.putExtra(Intent.EXTRA_TITLE, call.getString("name", "backup.json"));
    startActivityForResult(call, i, "saveResult");
  }

  @ActivityCallback
  private void saveResult(PluginCall call, ActivityResult result) {
    if (call == null) return;
    JSObject r = new JSObject();
    if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
      r.put("saved", false); call.resolve(r); return;
    }
    try {
      OutputStream os = getContext().getContentResolver().openOutputStream(result.getData().getData(), "wt");
      if (os == null) { call.reject("no stream"); return; }
      byte[] b = call.getString("data", "").getBytes("UTF-8");
      os.write(b); os.flush(); os.close();
      r.put("saved", true); r.put("bytes", b.length);
      call.resolve(r);
    } catch (Exception e) {
      call.reject(String.valueOf(e.getMessage()));
    }
  }

  @PluginMethod
  public void watchStatus(PluginCall call) {
    SharedPreferences p = getContext().getSharedPreferences(GLWatchService.PREFS, Context.MODE_PRIVATE);
    JSObject r = new JSObject();
    r.put("running", GLWatchService.running);
    r.put("live", GLWatchService.live);
    r.put("legacy", GLWatchService.legacy);
    r.put("configured", !p.getString("token", "").isEmpty());
    r.put("status", p.getString("status", ""));
    r.put("last", p.getLong("last", 0));
    r.put("events", p.getString("events", ""));
    r.put("chanEv", p.getString("chanEv", ""));
    r.put("flaps", p.getInt("flaps", 0));
    r.put("notifEnabled", androidx.core.app.NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
    r.put("chan", GLWatchService.channelImportance(getContext()));
    r.put("oem", oemKey());
    call.resolve(r);
  }

  // إشعار تجريبي بعد تأخير: ليتأكد المستخدم أن الهاتف يعرض الإشعار وهو خارج التطبيق
  @PluginMethod
  public void testNotify(PluginCall call) {
    int delay = call.getInt("delay", 10);
    final Context ctx = getContext();
    new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(new Runnable() {
      @Override public void run() {
        String r = GLWatchService.notifyStatic(ctx, 9001, "إشعار تجريبي", "إن ظهر هذا الإشعار فعرض إشعارات الهاتف سليم", "/log", System.currentTimeMillis());
        GLWatchService.ev(ctx, r == null ? "عُرض الإشعار التجريبي" : "فشل الإشعار التجريبي: " + r);
      }
    }, delay * 1000L);
    call.resolve();
  }

  @PluginMethod
  public void stopWatch(PluginCall call) {
    getContext().getSharedPreferences(GLWatchService.PREFS, Context.MODE_PRIVATE).edit().clear().apply();
    GLWatchService.stop(getContext());
    call.resolve();
  }

  // المسار الذي طلبه المستخدم بالنقر على إشعار (تستهلكه الواجهة مرة واحدة)
  @PluginMethod
  public void takeRoute(PluginCall call) {
    JSObject r = new JSObject();
    r.put("route", pendingRoute == null ? "" : pendingRoute);
    pendingRoute = null;
    call.resolve(r);
  }

  // ───── تحديث التطبيق من GitHub: تنزيل ملف APK ثم تثبيته ─────
  private File apkFile() {
    File d = new File(getContext().getCacheDir(), "updates");
    d.mkdirs();
    return new File(d, "update.apk");
  }

  @PluginMethod
  public void downloadApk(final PluginCall call) {
    final String url = call.getString("url", "");
    if (!url.startsWith("https://")) { call.reject("bad url"); return; }
    new Thread(new Runnable() {
      @Override public void run() {
        HttpURLConnection c = null;
        try {
          c = (HttpURLConnection) new URL(url).openConnection();
          c.setInstanceFollowRedirects(true);
          c.setConnectTimeout(20000);
          c.setReadTimeout(30000);
          c.connect();
          if (c.getResponseCode() / 100 != 2) { call.reject("http " + c.getResponseCode()); return; }
          long total = c.getContentLengthLong();
          File f = apkFile();
          if (f.exists()) f.delete();
          InputStream in = c.getInputStream();
          FileOutputStream out = new FileOutputStream(f);
          byte[] buf = new byte[32768];
          long done = 0; int lastPct = -1; int n;
          while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            done += n;
            int pct = total > 0 ? (int) (done * 100 / total) : 0;
            if (pct != lastPct) {
              lastPct = pct;
              JSObject o = new JSObject();
              o.put("pct", pct); o.put("done", done); o.put("total", total);
              notifyListeners("updateProgress", o);
            }
          }
          out.close(); in.close();
          JSObject r = new JSObject();
          r.put("size", f.length());
          call.resolve(r);
        } catch (Exception e) {
          call.reject(String.valueOf(e.getMessage()));
        } finally {
          if (c != null) c.disconnect();
        }
      }
    }).start();
  }

  @PluginMethod
  public void installApk(PluginCall call) {
    JSObject r = new JSObject();
    try {
      if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
        // يحتاج المستخدم السماح لهذا التطبيق بتثبيت التطبيقات (مرة واحدة)
        Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
        i.setData(pkg());
        launch(i);
        r.put("needPermission", true);
        call.resolve(r);
        return;
      }
      File f = apkFile();
      if (!f.exists()) { call.reject("no file"); return; }
      Uri u = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
      Intent i = new Intent(Intent.ACTION_VIEW);
      i.setDataAndType(u, "application/vnd.android.package-archive");
      i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
      getContext().startActivity(i);
      r.put("needPermission", false);
      call.resolve(r);
    } catch (Exception e) {
      call.reject(String.valueOf(e.getMessage()));
    }
  }
}
