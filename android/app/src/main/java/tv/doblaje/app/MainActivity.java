package tv.doblaje.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.ArrayList;
import java.util.List;

/**
 * Contenedor nativo para Fire TV / Android TV: un WebView a pantalla completa
 * que carga la app web (PWA). Aprovecha el hardware del dispositivo
 * (aceleración por GPU, reproducción sin gesto, pantalla siempre encendida).
 *
 * La URL inicial puede cambiar en res/values/strings.xml (home_url),
 * pasarse por extra «url», o por data URI (VIEW intent).
 */
public class MainActivity extends Activity {

    private WebView web;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // La TV no debe dormirse en mitad de una partida.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web = new WebView(this);
        // NOTA: setLayerType(SOFTWARE) se probó para el vídeo negro y NO lo
        // arregló (además ralentizaba todo el mando). El fix real es quemar la
        // primera capa de vídeo desde la web (src/client/warmup.js).
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);              // localStorage de la sesión
        s.setMediaPlaybackRequiresUserGesture(false); // autoplay de vídeo/música
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        // Micrófono: sin RECORD_AUDIO el WebView no puede grabar (los móviles
        // que usan esta app no podrían doblar). Pedir permiso en caliente.
        if (Build.VERSION.SDK_INT >= 23
                && checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                        != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{ Manifest.permission.RECORD_AUDIO }, 1);
        }

        // Conceder al WebView el uso del micrófono cuando la web lo pida
        // (getUserMedia). Sin esto la grabación «no hace nada».
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        boolean micOk = Build.VERSION.SDK_INT < 23
                                || checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                                        == PackageManager.PERMISSION_GRANTED;
                        List<String> give = new ArrayList<>();
                        for (String r : request.getResources()) {
                            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && micOk) {
                                give.add(r);
                            }
                        }
                        if (!give.isEmpty()) request.grant(give.toArray(new String[0]));
                        else request.deny();
                    }
                });
            }
        });

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                // Etiqueta de versión visible en el strip de diagnóstico de la TV
                // (para saber en una foto qué APK está corriendo).
                view.evaluateJavascript("window.__apk='r6';", null);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                String host = u.getHost() == null ? "" : u.getHost();
                // El dominio de la app se queda dentro del contenedor;
                // cualquier otro enlace externo abre el navegador del dispositivo.
                if (isOwnHost(host)) {
                    view.loadUrl(u.toString());
                    return true;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                }
                return true;
            }
        });

        web.loadUrl(resolveUrl());
    }

    private static boolean isOwnHost(String host) {
        String h = host.toLowerCase(java.util.Locale.ROOT);
        return h.contains("doblaje")
                || h.endsWith("workers.dev")
                || h.endsWith("pages.dev")
                || h.contains("localhost")
                || h.startsWith("10.")
                || h.startsWith("192.168.")
                || h.startsWith("172.");
    }

    private String resolveUrl() {
        Intent i = getIntent();
        if (i != null) {
            if (i.getData() != null) return i.getData().toString();          // VIEW …/tv
            String extra = i.getStringExtra("url");
            if (extra != null && !extra.isEmpty()) return extra;            // --es url …
        }
        return getString(R.string.home_url);                                // por defecto
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && (intent.getData() != null || intent.getStringExtra("url") != null)) {
            web.loadUrl(resolveUrl());
        }
    }

    // Botón «atrás» del mando: paso a paso dentro de la app (la web decide:
    // cierra catálogo, retrocede de fase…) y solo en el menú principal se
    // pregunta si se quiere salir de la aplicación.
    @Override
    public void onBackPressed() {
        if (web == null) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript(
                "window.__tvBack ? String(window.__tvBack()) : 'none'",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        String v = value == null ? "" : value.replace("\"", "");
                        if ("handled".equals(v)) {
                            return; // ya retrocedió un paso dentro de la app
                        }
                        if ("root".equals(v) || web == null || !web.canGoBack()) {
                            confirmExit();
                        } else if (web != null) {
                            web.goBack();
                        }
                    }
                });
    }

    private void confirmExit() {
        if (isFinishing()) return;
        new AlertDialog.Builder(this)
                .setTitle("DOBLAJE TV")
                .setMessage("¿Salir de la aplicación?")
                .setPositiveButton("Salir", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int w) {
                        finish();
                    }
                })
                .setNegativeButton("Seguir viendo", null)
                .show();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
