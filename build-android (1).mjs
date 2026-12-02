// The Splitter Android Build Script (Capacitor + ML Kit + offline intro video)
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const WWW = path.join(ROOT, 'www');
const OCR_DIR = path.join(WWW, 'ocr');
const OCR_CORE_DIR = path.join(OCR_DIR, 'core');
const OCR_LANG_DIR = path.join(OCR_DIR, 'lang');

function findFileRecursive(dir, filename) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, filename);
      if (found) return found;
    } else if (entry.name === filename) {
      return full;
    }
  }
  return null;
}

async function prepareWebBundle() {
  console.log('1) Cleaning www/ output directory...');
  fs.rmSync(WWW, { recursive: true, force: true });
  fs.mkdirSync(OCR_CORE_DIR, { recursive: true });
  fs.mkdirSync(OCR_LANG_DIR, { recursive: true });

  console.log('2) Bundling native-bridge.mjs -> www/native-bridge.js...');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'native-bridge.mjs')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    minify: true,
    outfile: path.join(WWW, 'native-bridge.js')
  });

  console.log('3) Copying icons, intro video, and static assets...');
  for (const asset of ['icon-192.png', 'icon-512.png', 'manifest.json', 'intro.mp4']) {
    const src = path.join(ROOT, asset);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(WWW, asset));
      console.log(`   Copied ${asset}`);
    } else if (asset === 'intro.mp4') {
      console.log('   Note: intro.mp4 not found in repo root (splash screen will use animated fallback).');
    }
  }

  console.log('4) Bundling offline Tesseract.js v7 fallback (preferring fast English model)...');
  const tessDist = path.join(ROOT, 'node_modules', 'tesseract.js', 'dist');
  for (const f of ['tesseract.min.js', 'worker.min.js']) {
    const src = path.join(tessDist, f);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required Tesseract file: ${src}`);
    }
    fs.copyFileSync(src, path.join(OCR_DIR, f));
  }

  const coreSrcDir = path.join(ROOT, 'node_modules', 'tesseract.js-core');
  if (!fs.existsSync(coreSrcDir)) {
    throw new Error(`Missing tesseract.js-core directory at ${coreSrcDir}`);
  }
  let copiedCoreCount = 0;
  for (const f of fs.readdirSync(coreSrcDir)) {
    if (f.startsWith('tesseract-core') && (f.endsWith('.wasm') || f.endsWith('.wasm.js'))) {
      fs.copyFileSync(path.join(coreSrcDir, f), path.join(OCR_CORE_DIR, f));
      copiedCoreCount++;
    }
  }
  if (copiedCoreCount === 0) {
    throw new Error('No tesseract-core WASM files were found in node_modules/tesseract.js-core');
  }
  console.log(`   Copied ${copiedCoreCount} WASM core file(s) into www/ocr/core/`);

  const langDest = path.join(OCR_LANG_DIR, 'eng.traineddata.gz');
  let fetchedFast = false;
  try {
    const fastRes = await fetch('https://tessdata.projectnaptha.com/4.0.0_fast/eng.traineddata.gz');
    if (fastRes.ok) {
      const buf = Buffer.from(await fastRes.arrayBuffer());
      if (buf.length > 500000) {
        fs.writeFileSync(langDest, buf);
        fetchedFast = true;
        console.log(`   Bundled fast English OCR model (${(buf.length / 1048576).toFixed(2)} MB)`);
      }
    }
  } catch {
    // Fall back to local npm model below
  }

  if (!fetchedFast) {
    const localLang = findFileRecursive(
      path.join(ROOT, 'node_modules', '@tesseract.js-data', 'eng'),
      'eng.traineddata.gz'
    );
    if (localLang) {
      fs.copyFileSync(localLang, langDest);
      console.log(`   Copied local English OCR model from ${path.relative(ROOT, localLang)}`);
    } else {
      const res = await fetch('https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz');
      if (!res.ok) throw new Error(`Failed to fetch eng.traineddata.gz (${res.status})`);
      fs.writeFileSync(langDest, Buffer.from(await res.arrayBuffer()));
    }
  }

  console.log('5) Writing www/index.html with local native-bridge + offline Tesseract scripts...');
  let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const cdnScriptRe = /<script\s+src="https:\/\/cdn\.jsdelivr\.net\/npm\/tesseract\.js@7\/dist\/tesseract\.min\.js"\s*><\/script>/i;
  if (!cdnScriptRe.test(html)) {
    throw new Error('Could not locate Tesseract v7 script tag in index.html');
  }
  html = html.replace(
    cdnScriptRe,
    '<script src="./native-bridge.js"></script>\n  <script src="./ocr/tesseract.min.js"></script>'
  );
  fs.writeFileSync(path.join(WWW, 'index.html'), html, 'utf8');
  console.log('Done preparing www/ bundle for Android!');
}

function patchAndroidNativeProject() {
  const capCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
  const appId = capCfg.appId || 'com.yapptastic.thesplitter';
  const pkgPath = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', ...appId.split('.'));

  // 1. Patch AndroidManifest.xml (Contacts, Haptics, SMS queries)
  const manifestPath = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`AndroidManifest.xml not found at ${manifestPath}`);
  }
  let xml = fs.readFileSync(manifestPath, 'utf8');
  for (const perm of ['android.permission.READ_CONTACTS', 'android.permission.VIBRATE']) {
    if (!xml.includes(perm)) {
      xml = xml.replace('<application', `<uses-permission android:name="${perm}" />\n    <application`);
      console.log(`Added permission: ${perm}`);
    }
  }
  if (!xml.includes('android:scheme="smsto"')) {
    const queriesBlock = [
      '    <queries>',
      '        <intent>',
      '            <action android:name="android.intent.action.SENDTO" />',
      '            <data android:scheme="smsto" />',
      '        </intent>',
      '        <intent>',
      '            <action android:name="android.intent.action.VIEW" />',
      '            <data android:scheme="sms" />',
      '        </intent>',
      '    </queries>',
      ''
    ].join('\n');
    xml = xml.replace('</manifest>', `${queriesBlock}</manifest>`);
    console.log('Added <queries> for SMS deep links.');
  }
  fs.writeFileSync(manifestPath, xml, 'utf8');

  // 2. Add Google ML Kit bundled Latin Text Recognition (100% offline, ~0.2s) to app/build.gradle
  const appGradlePath = path.join(ROOT, 'android', 'app', 'build.gradle');
  if (!fs.existsSync(appGradlePath)) {
    throw new Error(`android/app/build.gradle not found at ${appGradlePath}`);
  }
  let gradle = fs.readFileSync(appGradlePath, 'utf8');
  if (!gradle.includes('com.google.mlkit:text-recognition')) {
    if (gradle.includes("implementation project(':capacitor-android')")) {
      gradle = gradle.replace(
        "implementation project(':capacitor-android')",
        "implementation project(':capacitor-android')\n    implementation 'com.google.mlkit:text-recognition:16.0.1'"
      );
    } else if (/dependencies\s*\{/.test(gradle)) {
      gradle = gradle.replace(
        /dependencies\s*\{/,
        "dependencies {\n    implementation 'com.google.mlkit:text-recognition:16.0.1'"
      );
    } else {
      throw new Error('Could not find dependencies block in android/app/build.gradle');
    }
    fs.writeFileSync(appGradlePath, gradle, 'utf8');
    console.log('Added com.google.mlkit:text-recognition:16.0.1 to android/app/build.gradle');
  }

  // 3. Write NativeOcrPlugin.java (on-device ML Kit OCR running bitmap decode off the UI thread)
  fs.mkdirSync(pkgPath, { recursive: true });
  const nativeOcrJava = `package ${appId};

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "NativeOcr")
public class NativeOcrPlugin extends Plugin {
    private TextRecognizer recognizer;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private synchronized TextRecognizer getRecognizer() {
        if (recognizer == null) {
            recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        }
        return recognizer;
    }

    @Override
    protected void handleOnDestroy() {
        if (recognizer != null) {
            recognizer.close();
            recognizer = null;
        }
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void recognize(PluginCall call) {
        final String rawBase64 = call.getString("base64");
        if (rawBase64 == null || rawBase64.isEmpty()) {
            call.reject("Missing base64 image payload");
            return;
        }

        executor.execute(() -> {
            String base64 = rawBase64;
            int commaIdx = base64.indexOf(',');
            if (commaIdx >= 0) {
                base64 = base64.substring(commaIdx + 1);
            }

            final Bitmap bitmap;
            try {
                byte[] decoded = Base64.decode(base64, Base64.DEFAULT);
                bitmap = BitmapFactory.decodeByteArray(decoded, 0, decoded.length);
            } catch (Exception e) {
                call.reject("Failed to decode image: " + e.getMessage());
                return;
            }

            if (bitmap == null) {
                call.reject("Decoded bitmap is null");
                return;
            }

            final int width = bitmap.getWidth();
            final int height = bitmap.getHeight();
            InputImage image = InputImage.fromBitmap(bitmap, 0);

            getRecognizer()
                .process(image)
                .addOnSuccessListener(visionText -> {
                    JSArray words = new JSArray();
                    for (Text.TextBlock block : visionText.getTextBlocks()) {
                        for (Text.Line line : block.getLines()) {
                            for (Text.Element element : line.getElements()) {
                                String txt = element.getText();
                                Rect box = element.getBoundingBox();
                                if (txt == null || txt.trim().isEmpty() || box == null) continue;
                                JSObject w = new JSObject();
                                w.put("text", txt.trim());
                                w.put("x0", box.left);
                                w.put("y0", box.top);
                                w.put("x1", box.right);
                                w.put("y1", box.bottom);
                                w.put("cy", (box.top + box.bottom) / 2.0);
                                w.put("h", Math.max(1, box.bottom - box.top));
                                words.put(w);
                            }
                        }
                    }
                    bitmap.recycle();
                    JSObject ret = new JSObject();
                    ret.put("words", words);
                    ret.put("width", width);
                    ret.put("height", height);
                    call.resolve(ret);
                })
                .addOnFailureListener(e -> {
                    bitmap.recycle();
                    call.reject("Native OCR failed: " + e.getMessage());
                });
        });
    }
}
`;
  fs.writeFileSync(path.join(pkgPath, 'NativeOcrPlugin.java'), nativeOcrJava, 'utf8');
  console.log('Wrote NativeOcrPlugin.java');

  // 4. Register NativeOcrPlugin inside MainActivity.java
  const mainActivityJava = `package ${appId};

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeOcrPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`;
  fs.writeFileSync(path.join(pkgPath, 'MainActivity.java'), mainActivityJava, 'utf8');
  console.log('Registered NativeOcrPlugin in MainActivity.java');
}

if (process.argv.includes('--post-cap')) {
  patchAndroidNativeProject();
} else {
  await prepareWebBundle();
}
