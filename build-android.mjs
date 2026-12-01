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

  console.log('3) Copying icons and static assets...');
  for (const asset of ['icon-192.png', 'icon-512.png', 'manifest.json']) {
    const src = path.join(ROOT, asset);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(WWW, asset));
    }
  }

  console.log('4) Bundling offline Tesseract.js v7 engine, WASM cores, and English model...');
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
  const localLang = findFileRecursive(
    path.join(ROOT, 'node_modules', '@tesseract.js-data', 'eng'),
    'eng.traineddata.gz'
  );
  if (localLang) {
    fs.copyFileSync(localLang, langDest);
    console.log(`   Copied local English OCR model from ${path.relative(ROOT, localLang)}`);
  } else {
    console.log('   Local @tesseract.js-data/eng model not found; fetching eng.traineddata.gz...');
    const res = await fetch('https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz');
    if (!res.ok) throw new Error(`Failed to fetch eng.traineddata.gz (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(langDest, buf);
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
  const manifestPath = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath)) {
    console.warn(`AndroidManifest.xml not found at ${manifestPath}; skipping post-cap patch.`);
    return;
  }

  let xml = fs.readFileSync(manifestPath, 'utf8');

  const permissions = [
    'android.permission.READ_CONTACTS',
    'android.permission.VIBRATE'
  ];

  for (const perm of permissions) {
    if (!xml.includes(perm)) {
      xml = xml.replace(
        '<application',
        `<uses-permission android:name="${perm}" />\n    <application`
      );
      console.log(`Added permission: ${perm}`);
    }
  }

  // Allow sms:/smsto: intents to resolve cleanly on Android 11+ (API 30-36)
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
  console.log('Patched AndroidManifest.xml cleanly.');
}

if (process.argv.includes('--post-cap')) {
  patchAndroidNativeProject();
} else {
  await prepareWebBundle();
}
