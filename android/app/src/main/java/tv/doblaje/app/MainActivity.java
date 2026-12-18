package tv.doblaje.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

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
        // Render por software en el WebView: en varios Fire TV el compósitor
        // GPU no dibuja los frames de vídeo (audio sí suena, imagen en negro).
        // Con la capa por software los frames se rasterizan en CPU y se ven.
        web.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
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

        web.setWebViewClient(new WebViewClient() {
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

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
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
