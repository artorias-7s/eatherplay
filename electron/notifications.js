'use strict';

const { Notification } = require('electron');

function showNativeToast({ title, body, silent = true, dnd = false }) {
  if (dnd) return false;
  if (!Notification.isSupported()) return false;

  try {
    const toast = new Notification({
      title: String(title || 'AetherPlay'),
      body: String(body || ''),
      silent: Boolean(silent),
    });
    toast.show();
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  showNativeToast,
};
