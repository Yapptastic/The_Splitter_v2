import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Share } from '@capacitor/share';
import { Preferences } from '@capacitor/preferences';
import { Contacts } from '@capacitor-community/contacts';

const isNative = Capacitor.isNativePlatform();

function extractContactName(contact) {
  if (!contact) return '';
  if (typeof contact.name === 'string') return contact.name.trim();
  if (contact.name && typeof contact.name === 'object') {
    if (contact.name.display) return String(contact.name.display).trim();
    const parts = [contact.name.given, contact.name.middle, contact.name.family].filter(Boolean);
    if (parts.length) return parts.join(' ').trim();
  }
  if (contact.displayName) return String(contact.displayName).trim();
  return '';
}

function extractContactPhones(contact) {
  if (!contact) return [];
  const rawList = contact.phones || contact.phoneNumbers || [];
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((p) => (typeof p === 'string' ? p : (p && p.number) ? p.number : ''))
    .filter(Boolean);
}

async function ensureContactsPermission() {
  if (!isNative) return false;
  try {
    const status = await Contacts.checkPermissions();
    if (status && status.contacts === 'granted') return true;
    const req = await Contacts.requestPermissions();
    return Boolean(req && req.contacts === 'granted');
  } catch {
    return false;
  }
}

const SplitterNative = {
  isNative,
  platform: Capacitor.getPlatform(),

  // Local offline Tesseract.js v7 paths bundled directly inside the APK
  offlineOcr: {
    workerPath: './ocr/worker.min.js',
    corePath: './ocr/core',
    langPath: './ocr/lang',
    workerBlobURL: false,
    gzip: true
  },

  async initSystemBars() {
    if (!isNative) return;
    try {
      if (SystemBars && typeof SystemBars.setStyle === 'function') {
        await SystemBars.setStyle({ style: SystemBarsStyle.Dark });
      }
    } catch {
      // Safe fallback if SystemBars is unavailable on older Android APIs
    }
  },

  haptics: {
    async light() {
      if (!isNative) return;
      try { await Haptics.impact({ style: ImpactStyle.Light }); } catch {}
    },
    async medium() {
      if (!isNative) return;
      try { await Haptics.impact({ style: ImpactStyle.Medium }); } catch {}
    },
    async heavy() {
      if (!isNative) return;
      try { await Haptics.impact({ style: ImpactStyle.Heavy }); } catch {}
    },
    async success() {
      if (!isNative) return;
      try { await Haptics.notification({ type: NotificationType.Success }); } catch {}
    },
    async warning() {
      if (!isNative) return;
      try { await Haptics.notification({ type: NotificationType.Warning }); } catch {}
    },
    async selection() {
      if (!isNative) return;
      try { await Haptics.selectionChanged(); } catch {}
    }
  },

  async share({ title, text, dialogTitle }) {
    if (!isNative) return false;
    await Share.share({
      title: title || 'The Splitter — Tip Summary',
      text: text || '',
      dialogTitle: dialogTitle || 'Share Payout Summary'
    });
    return true;
  },

  async storageGet(key) {
    if (!isNative) return null;
    try {
      const res = await Preferences.get({ key });
      return res && typeof res.value === 'string' ? res.value : null;
    } catch {
      return null;
    }
  },

  async storageSet(key, value) {
    if (!isNative) return false;
    try {
      await Preferences.set({ key, value: String(value) });
      return true;
    } catch {
      return false;
    }
  },

  async storageRemove(key) {
    if (!isNative) return false;
    try {
      await Preferences.remove({ key });
      return true;
    } catch {
      return false;
    }
  },

  async pickContact() {
    if (!isNative) return null;
    const granted = await ensureContactsPermission();
    if (!granted) {
      const err = new Error('Contacts permission denied');
      err.code = 'PERMISSION_DENIED';
      throw err;
    }
    const result = await Contacts.pickContact({
      projection: { name: true, phones: true }
    });
    const c = result && result.contact ? result.contact : null;
    if (!c) return null;
    return {
      name: extractContactName(c),
      phones: extractContactPhones(c)
    };
  },

  async getAllContacts() {
    if (!isNative) return [];
    const granted = await ensureContactsPermission();
    if (!granted) {
      const err = new Error('Contacts permission denied');
      err.code = 'PERMISSION_DENIED';
      throw err;
    }
    const result = await Contacts.getContacts({
      projection: { name: true, phones: true }
    });
    const list = (result && Array.isArray(result.contacts)) ? result.contacts : [];
    return list
      .map((c) => ({
        name: extractContactName(c),
        phones: extractContactPhones(c)
      }))
      .filter((c) => c.name && c.phones.length > 0);
  }
};

window.SplitterNative = SplitterNative;
SplitterNative.initSystemBars();
