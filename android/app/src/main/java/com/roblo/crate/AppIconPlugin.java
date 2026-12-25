package com.roblo.crate;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.LinkedHashMap;
import java.util.Map;

@CapacitorPlugin(name = "AppIcon")
public class AppIconPlugin extends Plugin {
    private static final String DEFAULT_ICON = "icon1";
    private static final Map<String, String> ALIASES = new LinkedHashMap<>();

    static {
        ALIASES.put("icon1", ".Icon1Alias");
        ALIASES.put("icon2", ".Icon2Alias");
        ALIASES.put("icon3", ".Icon3Alias");
        ALIASES.put("icon4", ".Icon4Alias");
    }

    private String normalizeIconId(String raw) {
        if (raw == null) return null;
        String clean = raw.trim().toLowerCase().replace("-", "");
        return ALIASES.containsKey(clean) ? clean : null;
    }

    private String detectActiveIcon(Context ctx) {
        PackageManager pm = ctx.getPackageManager();
        String pkg = ctx.getPackageName();

        for (Map.Entry<String, String> entry : ALIASES.entrySet()) {
            ComponentName cn = new ComponentName(pkg, pkg + entry.getValue());
            int state = pm.getComponentEnabledSetting(cn);
            if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
                return entry.getKey();
            }
        }
        return DEFAULT_ICON;
    }

    @PluginMethod
    public void getIcon(PluginCall call) {
        Context ctx = getContext();
        String active = detectActiveIcon(ctx);
        JSObject ret = new JSObject();
        ret.put("icon", active);
        call.resolve(ret);
    }

    @PluginMethod
    public void setIcon(PluginCall call) {
        String requested = normalizeIconId(call.getString("icon"));
        if (requested == null) {
            call.reject("Invalid icon variant. Expected icon1..icon4.");
            return;
        }

        Context ctx = getContext();
        String current = detectActiveIcon(ctx);
        if (requested.equals(current)) {
            JSObject ret = new JSObject();
            ret.put("icon", requested);
            ret.put("changed", false);
            call.resolve(ret);
            return;
        }

        PackageManager pm = ctx.getPackageManager();
        String pkg = ctx.getPackageName();

        // Enable target alias FIRST so the launcher always sees an active LAUNCHER activity
        String targetSuffix = ALIASES.get(requested);
        ComponentName targetCn = new ComponentName(pkg, pkg + targetSuffix);
        pm.setComponentEnabledSetting(
            targetCn,
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
            PackageManager.DONT_KILL_APP
        );

        // Disable all other aliases
        for (Map.Entry<String, String> entry : ALIASES.entrySet()) {
            if (entry.getKey().equals(requested)) continue;
            ComponentName otherCn = new ComponentName(pkg, pkg + entry.getValue());
            pm.setComponentEnabledSetting(
                otherCn,
                PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP
            );
        }

        JSObject ret = new JSObject();
        ret.put("icon", requested);
        ret.put("changed", true);
        call.resolve(ret);
    }
}
