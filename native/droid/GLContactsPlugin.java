package com.taha.generator;

import android.Manifest;
import android.database.Cursor;
import android.provider.ContactsContract;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.HashSet;
import java.util.Set;

/** قراءة جهات اتصال الهاتف (الاسم والرقم) لملء بيانات المشترك. تُطلب صلاحية READ_CONTACTS عند أول استعمال. */
@CapacitorPlugin(
  name = "GLContacts",
  permissions = { @Permission(strings = { Manifest.permission.READ_CONTACTS }, alias = "contacts") }
)
public class GLContactsPlugin extends Plugin {

  @PluginMethod
  public void list(PluginCall call) {
    if (getPermissionState("contacts") != PermissionState.GRANTED) {
      requestPermissionForAlias("contacts", call, "permResult");
      return;
    }
    load(call);
  }

  @PermissionCallback
  private void permResult(PluginCall call) {
    if (getPermissionState("contacts") == PermissionState.GRANTED) load(call);
    else call.reject("denied");
  }

  // الاستعلام قد يطول مع آلاف الجهات فيُنفَّذ خارج خيط الواجهة؛ تُرجَع {n: الاسم, p: الرقم} بلا تكرار
  private void load(final PluginCall call) {
    new Thread(new Runnable() {
      @Override public void run() {
        Cursor c = null;
        try {
          c = getContext().getContentResolver().query(
              ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
              new String[] { ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER },
              null, null,
              ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " COLLATE LOCALIZED ASC");
          JSArray arr = new JSArray();
          Set<String> seen = new HashSet<String>();
          if (c != null) {
            while (c.moveToNext()) {
              String n = c.getString(0);
              String p = c.getString(1);
              if (p == null || p.trim().isEmpty()) continue;
              String key = (n == null ? "" : n) + "|" + p.replaceAll("[^0-9+]", "");
              if (!seen.add(key)) continue;
              JSObject o = new JSObject();
              o.put("n", n == null ? "" : n);
              o.put("p", p.trim());
              arr.put(o);
            }
          }
          JSObject r = new JSObject();
          r.put("contacts", arr);
          call.resolve(r);
        } catch (Exception e) {
          call.reject(String.valueOf(e.getMessage()));
        } finally {
          try { if (c != null) c.close(); } catch (Exception e) { /* لا شيء */ }
        }
      }
    }).start();
  }
}
