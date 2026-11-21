'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { desktopCapturer, screen } = require('electron');
const { ensureDirs } = require('./storage');

async function captureActiveScreen() {
  const primary = screen.getPrimaryDisplay();
  const { width, height } = primary.size;

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.min(1920, width),
      height: Math.min(1080, height),
    },
  });

  const primarySource = sources[0];
  if (!primarySource) {
    throw new Error('No screen source available for screenshot capture');
  }

  const jpegBuffer = primarySource.thumbnail.toJPEG(85);
  const { mediaDir } = ensureDirs();
  const fileName = `shot-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.jpg`;
  const filePath = path.join(mediaDir, fileName);
  fs.writeFileSync(filePath, jpegBuffer);

  return {
    mediaUrl: `media://media/${fileName}`,
    dataUrl: `data:image/jpeg;base64,${jpegBuffer.toString('base64')}`,
    fileName,
    byteLength: jpegBuffer.length,
  };
}

module.exports = {
  captureActiveScreen,
};
