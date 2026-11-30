import assert from 'node:assert/strict';
import {
  applyButtonAssignment,
  decodeRawHatDirection,
  detectControllerProfile,
  extractProfileOverrides,
  findMappingConflict,
  getDefaultBindingsForProfile,
  getPhysicalButtonLabel,
  normalizeStandardButtonPress,
  resolveEffectiveBindings,
  sanitizePersistedControllerMappings,
} from '../src/utils/controllerMapping';
import { hapticsEngine } from '../src/utils/hapticsEngine';
import { findNextSpatialTarget } from '../src/context/ControllerContext';
import {
  GAMERTAG_COOLDOWN_MS,
  getGamertagCooldownStatus,
  recordGamertagChangeTimestamp,
} from '../src/utils/gamertagCooldown';
import { voiceEngine } from '../src/utils/voiceEngine';

function makeRect(x: number, y: number, w = 160, h = 40): DOMRect {
  return {
    x,
    y,
    width: w,
    height: h,
    top: y,
    left: x,
    right: x + w,
    bottom: y + h,
    toJSON: () => ({}),
  } as DOMRect;
}

function makeMockElement(x: number, y: number): HTMLElement {
  return {
    getBoundingClientRect: () => makeRect(x, y),
  } as unknown as HTMLElement;
}

function makeFakePad(
  index: number,
  id: string,
  mapping: GamepadMappingType,
  buttonCount = 17,
  onPlayEffect?: (type: string, params: Record<string, number>) => void,
): Gamepad {
  const buttons: GamepadButton[] = Array.from({ length: buttonCount }, () => ({
    pressed: false,
    touched: false,
    value: 0,
  }));
  return {
    id,
    index,
    connected: true,
    mapping,
    timestamp: performance.now(),
    axes: [0, 0, 0, 0],
    buttons,
    hapticActuators: [],
    vibrationActuator: onPlayEffect
      ? {
          playEffect: async (type: string, params: Record<string, number>) => {
            onPlayEffect(type, params);
            return 'complete';
          },
        }
      : undefined,
  } as unknown as Gamepad;
}

async function runTests() {
  const xbox = detectControllerProfile(
    'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
    'standard',
  );
  assert.equal(xbox.id, 'xbox');
  assert.equal(xbox.promptLayout, 'xbox');
  assert.equal(xbox.isStandardMapping, true);

  const ds4Std = detectControllerProfile(
    'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)',
    'standard',
  );
  assert.equal(ds4Std.id, 'ds4');
  assert.equal(ds4Std.promptLayout, 'symbols');
  assert.equal(ds4Std.isStandardMapping, true);

  const ds4Raw = detectControllerProfile(
    'Wireless Controller (Vendor: 054c Product: 09cc)',
    '',
  );
  assert.equal(ds4Raw.id, 'ds4');
  assert.equal(ds4Raw.isStandardMapping, false);
  const ds4RawDefaults = getDefaultBindingsForProfile(ds4Raw.id, ds4Raw.isStandardMapping);
  assert.equal(ds4RawDefaults.confirm, 1);
  assert.equal(ds4RawDefaults.back, 2);
  assert.equal(ds4RawDefaults.start, 9);
  assert.equal(ds4RawDefaults.select, 8);
  assert.equal(ds4RawDefaults.guide, 12);

  const dualsense = detectControllerProfile(
    'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
    'standard',
  );
  assert.equal(dualsense.id, 'dualsense');
  assert.equal(dualsense.promptLayout, 'symbols');

  const generic = detectControllerProfile('8BitDo Pro 2 Bluetooth Gamepad', '');
  assert.equal(generic.id, 'generic');

  const xboxDefaults = resolveEffectiveBindings(xbox, {});
  assert.equal(xboxDefaults.start, 9);
  assert.equal(xboxDefaults.select, 8);
  assert.equal(getPhysicalButtonLabel(xboxDefaults.start, xbox), 'Menu / Start');
  assert.equal(getPhysicalButtonLabel(xboxDefaults.select, xbox), 'View / Share');

  assert.equal(decodeRawHatDirection(-1), 'up');
  assert.equal(decodeRawHatDirection(-0.42857), 'right');
  assert.equal(decodeRawHatDirection(0.14286), 'down');
  assert.equal(decodeRawHatDirection(0.71429), 'left');
  assert.equal(decodeRawHatDirection(3.28571), null);

  let rumbleCount = 0;
  const fakePad = makeFakePad(
    0,
    'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
    'standard',
    17,
    () => {
      rumbleCount += 1;
    },
  );

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      getGamepads: () => [fakePad],
    },
  });

  hapticsEngine.setEnabled(true);
  hapticsEngine.setActivePadIndex(0);

  const games = [
    { id: 'game-1', title: 'Game 1' },
    { id: 'game-2', title: 'Game 2' },
    { id: 'game-3', title: 'Game 3' },
  ];
  let selectedId = games[0].id;
  const selectByIndex = (nextIndex: number): boolean => {
    const clamped = Math.max(0, Math.min(games.length - 1, nextIndex));
    const target = games[clamped];
    if (target && target.id !== selectedId) {
      selectedId = target.id;
      return true;
    }
    return false;
  };
  const dispatchCarouselNav = (dir: 'left' | 'right') => {
    const idx = games.findIndex((g) => g.id === selectedId);
    const moved = dir === 'left' ? selectByIndex(idx - 1) : selectByIndex(idx + 1);
    if (moved === true) {
      hapticsEngine.pulseNav();
    }
  };

  dispatchCarouselNav('left');
  assert.equal(selectedId, 'game-1');
  assert.equal(rumbleCount, 0);

  dispatchCarouselNav('right');
  assert.equal(selectedId, 'game-2');
  assert.equal(rumbleCount, 1);

  hapticsEngine.pulseNav();
  assert.equal(rumbleCount, 1);

  await new Promise((r) => setTimeout(r, 90));
  dispatchCarouselNav('right');
  assert.equal(selectedId, 'game-3');
  assert.equal(rumbleCount, 2);

  await new Promise((r) => setTimeout(r, 90));
  dispatchCarouselNav('right');
  assert.equal(selectedId, 'game-3');
  assert.equal(rumbleCount, 2);

  await new Promise((r) => setTimeout(r, 90));
  dispatchCarouselNav('left');
  assert.equal(selectedId, 'game-2');
  assert.equal(rumbleCount, 3);

  const menuItem1 = makeMockElement(20, 20);
  const menuItem2 = makeMockElement(20, 80);
  const menuItem3 = makeMockElement(20, 140);
  const menuItems = [menuItem1, menuItem2, menuItem3];
  assert.equal(findNextSpatialTarget(menuItem1, menuItems, 'up'), null);
  assert.equal(findNextSpatialTarget(menuItem1, menuItems, 'down'), menuItem2);
  assert.equal(findNextSpatialTarget(menuItem2, menuItems, 'down'), menuItem3);
  assert.equal(findNextSpatialTarget(menuItem3, menuItems, 'down'), null);

  const conflictWithConfirm = findMappingConflict(xboxDefaults, 'start', 0);
  assert.equal(conflictWithConfirm.hasConflict, true);
  assert.equal(conflictWithConfirm.conflictingAction?.id, 'confirm');
  assert.equal(conflictWithConfirm.canReplaceWithoutSwap, false);

  const blockedReplace = applyButtonAssignment(xboxDefaults, 'start', 0, 'replace');
  assert.equal(blockedReplace.changed, false);
  assert.ok(blockedReplace.blockedReason);

  const swappedEssential = applyButtonAssignment(xboxDefaults, 'start', 0, 'swap');
  assert.equal(swappedEssential.changed, true);
  assert.equal(swappedEssential.nextBindings.start, 0);
  assert.equal(swappedEssential.nextBindings.confirm, 9);

  const conflictWithSelect = findMappingConflict(xboxDefaults, 'start', 8);
  assert.equal(conflictWithSelect.hasConflict, true);
  assert.equal(conflictWithSelect.conflictingAction?.id, 'select');
  assert.equal(conflictWithSelect.canReplaceWithoutSwap, true);

  const swappedShortcuts = applyButtonAssignment(xboxDefaults, 'start', 8, 'swap');
  assert.equal(swappedShortcuts.changed, true);
  assert.equal(swappedShortcuts.nextBindings.start, 8);
  assert.equal(swappedShortcuts.nextBindings.select, 9);

  const customAssign = applyButtonAssignment(xboxDefaults, 'start', 11, 'assign');
  assert.equal(customAssign.changed, true);
  assert.equal(customAssign.nextBindings.start, 11);

  const overrides = extractProfileOverrides(xbox, customAssign.nextBindings);
  const persisted = sanitizePersistedControllerMappings({
    xbox: overrides,
    ds4: { select: 13 },
  });
  const reloadedXbox = resolveEffectiveBindings(xbox, persisted);
  assert.equal(reloadedXbox.start, 11);
  assert.equal(reloadedXbox.select, 8);

  const reloadedDs4 = resolveEffectiveBindings(ds4Std, persisted);
  assert.equal(reloadedDs4.select, 13);
  assert.equal(reloadedDs4.start, 9);

  const sanitizedEssentialNull = sanitizePersistedControllerMappings({
    xbox: { confirm: null, start: 11 },
  });
  const afterSanitize = resolveEffectiveBindings(xbox, sanitizedEssentialNull);
  assert.equal(afterSanitize.confirm, 0);
  assert.equal(afterSanitize.start, 11);

  const restoredDefaults = resolveEffectiveBindings(xbox, {});
  assert.equal(restoredDefaults.start, 9);
  assert.equal(restoredDefaults.select, 8);

  (fakePad.buttons[6] as { value: number }).value = 0.72;
  assert.equal(normalizeStandardButtonPress(fakePad, 6, xbox), true);
  (fakePad.buttons[6] as { value: number }).value = 0.2;
  assert.equal(normalizeStandardButtonPress(fakePad, 6, xbox), false);

  const ds4StdDefaults = resolveEffectiveBindings(ds4Std, {});
  assert.equal(ds4StdDefaults.start, 9);
  assert.equal(ds4StdDefaults.select, 8);
  assert.equal(ds4StdDefaults.quickFriends, 3);
  assert.equal(ds4StdDefaults.addGame, 2);

  const {
    APP_VERSION,
    compareSemver,
    formatDisplayVersion,
    extractVersionComponents,
    shouldNotifyAvailableUpdate,
  } = await import('../src/utils/appVersion');
  assert.equal(APP_VERSION, '1.0.6');
  assert.equal(formatDisplayVersion(APP_VERSION), 'v1.0.6');
  assert.equal(formatDisplayVersion('alpha1.0.3'), 'Alpha 1.0.3');
  assert.equal(extractVersionComponents('alpha1.0.3').canonical, '1.0.3-alpha');
  assert.equal(extractVersionComponents('alpha 1.0.3').canonical, '1.0.3-alpha');
  assert.equal(compareSemver('alpha1.0.3', 'alpha1.0.2'), 1);
  assert.equal(compareSemver('1.0.3-alpha', '1.0.2'), 1);
  assert.equal(compareSemver('1.0.3', '1.0.3-alpha'), 1);
  assert.equal(compareSemver('v1.0.4', 'alpha1.0.3'), 1);
  assert.equal(compareSemver('1.0.6', '1.0.5'), 1);
  assert.equal(compareSemver('1.0.4', '1.0.3-alpha'), 1);
  assert.equal(compareSemver('v1.0.3-alpha', 'alpha1.0.3'), 0);
  assert.equal(compareSemver('1.0.2', 'alpha1.0.3'), -1);

  assert.equal(
    shouldNotifyAvailableUpdate(
      {
        currentVersion: '1.0.6',
        isPackaged: true,
        status: 'available',
        latestVersion: 'v1.0.7',
        percent: 0,
        restartCountdown: null,
        message: 'Available',
      },
      null,
    ),
    '1.0.7',
  );
  assert.equal(
    shouldNotifyAvailableUpdate(
      {
        currentVersion: '1.0.6',
        isPackaged: true,
        status: 'available',
        latestVersion: 'v1.0.7',
        percent: 0,
        restartCountdown: null,
        message: 'Available',
      },
      '1.0.7',
    ),
    null,
  );
  assert.equal(
    shouldNotifyAvailableUpdate(
      {
        currentVersion: '1.0.6',
        isPackaged: true,
        status: 'up-to-date',
        latestVersion: '1.0.6',
        percent: 0,
        restartCountdown: null,
        message: 'Up to date',
      },
      null,
    ),
    null,
  );

  const { sanitizeMediaUrl, isVideoMediaUrl } = await import('../src/components/AvatarMedia');
  assert.equal(sanitizeMediaUrl('null'), '');
  assert.equal(sanitizeMediaUrl('undefined'), '');
  assert.equal(sanitizeMediaUrl('media://avatars/pic.png', false), '');
  assert.equal(sanitizeMediaUrl('media://avatars/pic.png', true), 'media://avatars/pic.png');
  assert.equal(
    sanitizeMediaUrl('https://cdn.example.com/avatar.mp4?v=1'),
    'https://cdn.example.com/avatar.mp4?v=1',
  );
  assert.equal(isVideoMediaUrl('https://cdn.example.com/avatar.mp4?v=1', false), true);
  assert.equal(isVideoMediaUrl('https://cdn.example.com/avatar.png', false), false);

  const dualsenseStd = detectControllerProfile(
    'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
    'standard',
  );
  assert.equal(dualsenseStd.id, 'dualsense');
  assert.equal(dualsenseStd.promptLayout, 'symbols');
  assert.equal(dualsenseStd.isStandardMapping, true);
  const dualsenseStdBindings = resolveEffectiveBindings(dualsenseStd, {});
  assert.equal(dualsenseStdBindings.start, 9);
  assert.equal(dualsenseStdBindings.select, 8);
  assert.equal(dualsenseStdBindings.quickFriends, 3);
  assert.equal(
    getPhysicalButtonLabel(dualsenseStdBindings.start, dualsenseStd),
    'Options (Start)',
  );
  assert.equal(
    getPhysicalButtonLabel(dualsenseStdBindings.select, dualsenseStd),
    'Create (Share)',
  );

  const dualsenseRaw = detectControllerProfile(
    'DualSense Wireless Controller (Vendor: 054c Product: 0ce6)',
    '',
  );
  assert.equal(dualsenseRaw.id, 'dualsense');
  assert.equal(dualsenseRaw.isStandardMapping, false);
  const dualsenseRawBindings = resolveEffectiveBindings(dualsenseRaw, {});
  assert.equal(dualsenseRawBindings.start, 9);
  assert.equal(dualsenseRawBindings.select, 8);
  assert.equal(dualsenseRawBindings.quickFriends, 3);
  assert.equal(dualsenseRawBindings.guide, 12);
  assert.equal(getPhysicalButtonLabel(dualsenseRawBindings.start, dualsenseRaw), 'OPTIONS');
  assert.equal(
    getPhysicalButtonLabel(dualsenseRawBindings.select, dualsenseRaw),
    'SHARE / Create',
  );

  // Simulate DualSense Options (9) and Create/Share (8) press + scope fallback behavior
  const { createDynamicHandlersProxy } = await import('../src/context/ControllerContext');
  let settingsOpenedCount = 0;
  let friendsOpenedCount = 0;
  let modalStartClosedCount = 0;
  let launcherPrevCount = 0;

  const globalRef = {
    current: {
      onStart: () => {
        settingsOpenedCount += 1;
      },
      onSelect: () => {
        friendsOpenedCount += 1;
      },
    },
  };
  const launcherRef = {
    current: {
      onPrev: () => {
        launcherPrevCount += 1;
      },
    } as {
      onPrev?: () => void;
      onStart?: () => void;
      onSelect?: () => void;
    },
  };
  const modalRef = {
    current: {
      onBack: () => undefined,
      onStart: () => {
        modalStartClosedCount += 1;
      },
    } as {
      onBack?: () => void;
      onStart?: () => void;
      onSelect?: () => void;
    },
  };

  const globalProxy = createDynamicHandlersProxy(globalRef);
  const launcherProxy = createDynamicHandlersProxy(launcherRef);
  const modalProxy = createDynamicHandlersProxy(modalRef);

  assert.equal(launcherProxy.onStart, undefined);
  assert.equal(launcherProxy.onSelect, undefined);
  assert.equal('onStart' in launcherProxy, false);
  assert.equal('onSelect' in launcherProxy, false);
  assert.equal(typeof launcherProxy.onPrev, 'function');

  launcherProxy.onPrev?.();
  assert.equal(launcherPrevCount, 1);

  (launcherProxy.onStart || globalProxy.onStart)?.();
  assert.equal(settingsOpenedCount, 1);

  (launcherProxy.onSelect || globalProxy.onSelect)?.();
  assert.equal(friendsOpenedCount, 1);

  (modalProxy.onStart || globalProxy.onStart)?.();
  assert.equal(modalStartClosedCount, 1);
  assert.equal(settingsOpenedCount, 1);

  (modalProxy.onSelect || globalProxy.onSelect)?.();
  assert.equal(friendsOpenedCount, 2);

  launcherRef.current = {
    onPrev: () => {
      launcherPrevCount += 1;
    },
    onStart: () => {
      modalStartClosedCount += 10;
    },
  };
  assert.equal(typeof launcherProxy.onStart, 'function');
  (launcherProxy.onStart || globalProxy.onStart)?.();
  assert.equal(modalStartClosedCount, 11);

  const { SCREEN_SHARE_RESOLUTIONS, getScreenSharePreset } = await import(
    '../src/utils/voiceEngine'
  );
  assert.deepEqual(
    SCREEN_SHARE_RESOLUTIONS.map((p) => p.id),
    ['480p', '720p', '1080p', '1440p'],
  );
  assert.equal(getScreenSharePreset('1440p').width, 2560);
  assert.equal(getScreenSharePreset('1440p').height, 1440);
  assert.equal(getScreenSharePreset('480p').height, 480);

  const artworkMod = await import('../electron/artworkFetcher.js');
  const { selectBestHeroArtwork, selectBestCoverGrid } = artworkMod.default || artworkMod;
  const chosenHero = selectBestHeroArtwork([
    { url: 'https://cdn.example.com/box-portrait.jpg', width: 600, height: 900, style: 'alternate', score: 99 },
    { url: 'https://cdn.example.com/blurred-hero.jpg', width: 1920, height: 620, style: 'blurred', score: 50 },
    { url: 'https://cdn.example.com/low-res-hero.jpg', width: 1024, height: 331, style: 'alternate', score: 80 },
    { url: 'https://cdn.example.com/uhd-hero.jpg', width: 3840, height: 1240, style: 'material', score: 12 },
  ]);
  assert.equal(chosenHero?.url, 'https://cdn.example.com/uhd-hero.jpg');

  const chosenCover = selectBestCoverGrid([
    { url: 'https://cdn.example.com/wide.jpg', width: 920, height: 430 },
    { url: 'https://cdn.example.com/box-600x900.jpg', width: 600, height: 900 },
  ]);
  assert.equal(chosenCover?.url, 'https://cdn.example.com/box-600x900.jpg');
  assert.notEqual(chosenHero?.url, chosenCover?.url);

  const gameSessionMod = await import('../electron/gameSession.js');
  const {
    isAllowedLaunchUri,
    decideLaunchStrategy,
    matchesGameProcess,
    resolveMonitorDirectory,
  } = gameSessionMod.default || gameSessionMod;
  assert.equal(
    isAllowedLaunchUri('com.epicgames.launcher://apps/Fortnite?action=launch&silent=true'),
    true,
  );
  assert.equal(isAllowedLaunchUri('steam://rungameid/1091500'), true);
  assert.equal(isAllowedLaunchUri('javascript:alert(1)'), false);

  const epicStrategy = decideLaunchStrategy(
    {
      source: 'epic',
      exePath: 'C:\\Program Files\\Epic Games\\Fortnite\\FortniteLauncher.exe',
      launchUri: 'com.epicgames.launcher://apps/Fortnite?action=launch&silent=true',
    },
    true,
  );
  assert.equal(epicStrategy.mode, 'uri');
  assert.equal(epicStrategy.source, 'epic');

  const exeStrategy = decideLaunchStrategy(
    {
      source: 'pc',
      exePath: 'C:\\Games\\HollowKnight\\hollow_knight.exe',
    },
    true,
  );
  assert.equal(exeStrategy.mode, 'exe');

  const epicDir = resolveMonitorDirectory({
    directory: 'C:\\Program Files\\Epic Games\\Fortnite\\',
    exePath: '',
  });
  assert.equal(epicDir, 'c:\\program files\\epic games\\fortnite');
  assert.equal(
    matchesGameProcess(
      'C:\\Program Files\\Epic Games\\Fortnite\\FortniteGame\\Binaries\\Win64\\FortniteClient-Win64-Shipping.exe',
      epicDir,
      '',
    ),
    true,
  );
  assert.equal(
    matchesGameProcess(
      'C:\\Program Files (x86)\\Epic Games\\Launcher\\Portal\\Binaries\\Win64\\EpicGamesLauncher.exe',
      epicDir,
      '',
    ),
    false,
  );

  const updaterHelpersMod = await import('../electron/updaterHelpers.js');
  const {
    parseLatestYml,
    selectInstallerAsset,
    selectBestReleaseCandidate,
    compareSemver: helperCompareSemver,
  } = updaterHelpersMod.default || updaterHelpersMod;

  assert.equal(helperCompareSemver('v1.0.4', 'alpha1.0.3'), 1);
  assert.equal(helperCompareSemver('alpha1.0.3', '1.0.2'), 1);

  const parsedYml = parseLatestYml(
    `version: 1.0.3-alpha\nfiles:\n  - url: AetherPlay Setup 1.0.3-alpha.exe\n    sha512: abc123==\n    size: 150994944\npath: AetherPlay Setup 1.0.3-alpha.exe\nsha512: abc123==\n`,
  );
  assert.equal(parsedYml?.version, '1.0.3-alpha');
  assert.equal(parsedYml?.path, 'AetherPlay Setup 1.0.3-alpha.exe');
  assert.equal(parsedYml?.sha512, 'abc123==');

  const releaseMockAlpha = {
    tag_name: 'alpha1.0.3',
    name: 'alpha 1.0.3',
    draft: false,
    html_url: 'https://github.com/artorias-7s/AetherPlay/releases/tag/alpha1.0.3',
    assets: [
      {
        name: 'AetherPlay.Setup.1.0.3-alpha.exe',
        browser_download_url:
          'https://github.com/artorias-7s/AetherPlay/releases/download/alpha1.0.3/AetherPlay.Setup.1.0.3-alpha.exe',
      },
      {
        name: 'latest.yml',
        browser_download_url:
          'https://github.com/artorias-7s/AetherPlay/releases/download/alpha1.0.3/latest.yml',
      },
    ],
  };
  const matchedExe = selectInstallerAsset(releaseMockAlpha, parsedYml?.path);
  assert.equal(matchedExe?.name, 'AetherPlay.Setup.1.0.3-alpha.exe');

  const pickedCandidate = selectBestReleaseCandidate(
    [
      { tag_name: 'alpha1.0.2', name: 'alpha1.0.2', draft: false, assets: [] },
      releaseMockAlpha,
    ],
    '1.0.2',
  );
  assert.equal(pickedCandidate?.version, '1.0.3-alpha');
  assert.equal(pickedCandidate?.exeAsset?.name, 'AetherPlay.Setup.1.0.3-alpha.exe');

  // Gamertag 30-day cooldown tests
  const memStorage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => memStorage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStorage.set(k, String(v));
      },
      removeItem: (k: string) => {
        memStorage.delete(k);
      },
    },
  });

  const baseNow = Date.UTC(2026, 10, 29, 10, 0, 0);
  const initialCooldown = getGamertagCooldownStatus({ id: 'usr-cd-1' }, baseNow);
  assert.equal(initialCooldown.locked, false);
  assert.equal(initialCooldown.remainingDays, 0);

  const stampIso = new Date(baseNow).toISOString();
  recordGamertagChangeTimestamp('usr-cd-1', stampIso);
  const lockedCooldown = getGamertagCooldownStatus(
    { id: 'usr-cd-1', usernameChangedAt: stampIso },
    baseNow + 24 * 60 * 60 * 1000,
  );
  assert.equal(lockedCooldown.locked, true);
  assert.equal(lockedCooldown.remainingDays, 29);

  const unlockedCooldown = getGamertagCooldownStatus(
    { id: 'usr-cd-1', usernameChangedAt: stampIso },
    baseNow + GAMERTAG_COOLDOWN_MS + 1000,
  );
  assert.equal(unlockedCooldown.locked, false);
  assert.equal(unlockedCooldown.remainingDays, 0);

  // VoiceEngine noise suppression default & live toggle
  assert.equal(voiceEngine.getSnapshot().noiseSuppression, true);
  voiceEngine.setNoiseSuppression(false);
  assert.equal(voiceEngine.getSnapshot().noiseSuppression, false);
  voiceEngine.setNoiseSuppression(true);
  assert.equal(voiceEngine.getSnapshot().noiseSuppression, true);

  hapticsEngine.setEnabled(false);
  console.log('ALL CONTROLLER, VERSION, UPDATER, AVATAR, ARTWORK, EPIC SESSION & SCREEN SHARE TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
