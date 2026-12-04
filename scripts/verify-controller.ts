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
import {
  computeRightStickScrollDelta,
  findNextSpatialTarget,
  findRightStickScrollTarget,
} from '../src/context/ControllerContext';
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
  assert.equal(APP_VERSION, '1.1.2');
  assert.equal(formatDisplayVersion(APP_VERSION), 'v1.1.2');
  assert.equal(formatDisplayVersion('alpha1.0.3'), 'Alpha 1.0.3');
  assert.equal(extractVersionComponents('alpha1.0.3').canonical, '1.0.3-alpha');
  assert.equal(extractVersionComponents('alpha 1.0.3').canonical, '1.0.3-alpha');
  assert.equal(compareSemver('alpha1.0.3', 'alpha1.0.2'), 1);
  assert.equal(compareSemver('1.0.3-alpha', '1.0.2'), 1);
  assert.equal(compareSemver('1.0.3', '1.0.3-alpha'), 1);
  assert.equal(compareSemver('v1.0.4', 'alpha1.0.3'), 1);
  assert.equal(compareSemver('1.1.2', '1.1.1'), 1);
  assert.equal(compareSemver('1.0.4', '1.0.3-alpha'), 1);
  assert.equal(compareSemver('v1.0.3-alpha', 'alpha1.0.3'), 0);
  assert.equal(compareSemver('1.0.2', 'alpha1.0.3'), -1);

  assert.equal(
    shouldNotifyAvailableUpdate(
      {
        currentVersion: '1.1.2',
        isPackaged: true,
        status: 'available',
        latestVersion: 'v1.1.3',
        percent: 0,
        restartCountdown: null,
        message: 'Available',
      },
      null,
    ),
    '1.1.3',
  );
  assert.equal(
    shouldNotifyAvailableUpdate(
      {
        currentVersion: '1.1.2',
        isPackaged: true,
        status: 'available',
        latestVersion: 'v1.1.3',
        percent: 0,
        restartCountdown: null,
        message: 'Available',
      },
      '1.1.3',
    ),
    null,
  );
  assert.equal(
    shouldNotifyAvailableUpdate(
      {
        currentVersion: '1.1.2',
        isPackaged: true,
        status: 'up-to-date',
        latestVersion: '1.1.2',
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
    ['480p', '720p', '1080p', '1440p', '2160p'],
  );
  assert.equal(getScreenSharePreset('2160p').width, 3840);
  assert.equal(getScreenSharePreset('2160p').height, 2160);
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
    parseTasklistCsv,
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

  const steamStrategyWithExe = decideLaunchStrategy(
    {
      source: 'steam',
      exePath: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe',
      launchUri: 'steam://rungameid/1091500',
    },
    true,
  );
  assert.equal(steamStrategyWithExe.mode, 'uri');
  assert.equal(steamStrategyWithExe.source, 'steam');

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
  const nestedBinDir = resolveMonitorDirectory({
    directory: 'D:\\Games\\Cyberpunk 2077\\bin\\x64\\',
    exePath: 'D:\\Games\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe',
  });
  assert.equal(nestedBinDir, 'd:\\games\\cyberpunk 2077');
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
      'Cyberpunk2077.exe',
      nestedBinDir,
      'D:\\Games\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe',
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

  const parsedTaskRows = parseTasklistCsv(
    '"Cyberpunk2077.exe","14208","Console","1","4,210,000 K"\r\n"svchost.exe","904","Services","0","12,000 K"',
  );
  assert.equal(parsedTaskRows.length, 2);
  assert.equal(parsedTaskRows[0].name, 'Cyberpunk2077.exe');
  assert.equal(parsedTaskRows[0].pid, 14208);

  const gameScannerMod = await import('../electron/gameScanner.js');
  const {
    resolveGameTitleFromExePath,
    isHelperExeName,
    parseGogRegistryOutput,
    parseUbisoftRegistryOutput,
  } = gameScannerMod.default || gameScannerMod;

  assert.equal(
    resolveGameTitleFromExePath('D:\\Games\\Elden Ring\\Game\\start_protected_game.exe', ''),
    'start protected game',
  );
  assert.equal(
    resolveGameTitleFromExePath('D:\\Games\\Palworld\\Palworld\\Binaries\\Win64\\Win64-Shipping.exe'),
    'Palworld',
  );
  assert.equal(
    resolveGameTitleFromExePath('C:\\Games\\Hades II\\Bin\\Launcher.exe'),
    'Hades II',
  );
  assert.equal(isHelperExeName('unins000.exe'), true);
  assert.equal(isHelperExeName('UnityCrashHandler64.exe'), true);
  assert.equal(isHelperExeName('HollowKnight.exe'), false);

  const parsedGog = parseGogRegistryOutput(
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\GOG.com\\Games\\1207658924\r\n    gameName    REG_SZ    The Witcher 3\r\n    exe    REG_SZ    C:\\GOG Games\\Witcher 3\\bin\\x64\\witcher3.exe\r\n    path    REG_SZ    C:\\GOG Games\\Witcher 3\r\n',
  );
  assert.equal(parsedGog.length, 1);
  assert.equal(parsedGog[0].gameName, 'The Witcher 3');

  const parsedUbi = parseUbisoftRegistryOutput(
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs\\46\r\n    InstallDir    REG_SZ    C:/Games/Assassin Creed/\r\n',
  );
  assert.equal(parsedUbi.length, 1);
  assert.equal(parsedUbi[0].installId, '46');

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

  // Emulator Manager (RPCS3 & PCSX2) security, asset selection & launch strategy tests
  const emuMod = await import('../electron/emulatorManager.js');
  const {
    isAllowedEmulatorDownloadUrl,
    isSafeArchiveEntryPath,
    selectEmulatorArchiveAsset,
    cleanConsoleGameTitle,
    buildEmulatorLaunchArgs,
    resolve7zExecutable,
  } = emuMod.default || emuMod;

  assert.equal(
    isAllowedEmulatorDownloadUrl('https://api.github.com/repos/RPCS3/rpcs3-binaries-win/releases/latest'),
    true,
  );
  assert.equal(
    isAllowedEmulatorDownloadUrl('https://objects.githubusercontent.com/github-production-release-asset/foo.7z'),
    true,
  );
  assert.equal(
    isAllowedEmulatorDownloadUrl('https://release-assets.githubusercontent.com/github-production-release-asset/bar.7z'),
    true,
  );
  assert.equal(Boolean(resolve7zExecutable()), true);
  assert.equal(isAllowedEmulatorDownloadUrl('http://github.com/RPCS3/rpcs3-binaries-win'), false);
  assert.equal(isAllowedEmulatorDownloadUrl('https://127.0.0.1/rpcs3.7z'), false);
  assert.equal(isAllowedEmulatorDownloadUrl('https://192.168.1.10/pcsx2.7z'), false);
  assert.equal(isAllowedEmulatorDownloadUrl('https://evil-roms.example.com/game.iso'), false);

  assert.equal(isSafeArchiveEntryPath('rpcs3.exe'), true);
  assert.equal(isSafeArchiveEntryPath('GuiConfigs/CurrentSettings.ini'), true);
  assert.equal(isSafeArchiveEntryPath('../evil.exe'), false);
  assert.equal(isSafeArchiveEntryPath('sub/../../evil.exe'), false);
  assert.equal(isSafeArchiveEntryPath('C:\\Windows\\System32\\cmd.exe'), false);
  assert.equal(isSafeArchiveEntryPath('/etc/passwd'), false);
  assert.equal(isSafeArchiveEntryPath('//server/share/evil.exe'), false);

  const rpcs3AssetPick = selectEmulatorArchiveAsset('rpcs3', {
    tag_name: 'v0.0.34-17250',
    assets: [
      {
        name: 'rpcs3-v0.0.34-17250-win64-msvc-symbols.7z',
        browser_download_url: 'https://github.com/RPCS3/rpcs3-binaries-win/releases/download/v0.0.34/symbols.7z',
        size: 120000000,
      },
      {
        name: 'rpcs3-v0.0.34-17250-win64-msvc.7z',
        browser_download_url: 'https://github.com/RPCS3/rpcs3-binaries-win/releases/download/v0.0.34/rpcs3.7z',
        size: 35000000,
      },
    ],
  });
  assert.equal(rpcs3AssetPick?.asset?.name, 'rpcs3-v0.0.34-17250-win64-msvc.7z');

  const pcsx2AssetPick = selectEmulatorArchiveAsset('pcsx2', [
    {
      tag_name: 'v2.2.0',
      draft: false,
      assets: [
        {
          name: 'pcsx2-v2.2.0-linux-appimage-x64-Qt.AppImage',
          browser_download_url: 'https://github.com/PCSX2/pcsx2/releases/download/v2.2.0/linux.AppImage',
          size: 40000000,
        },
        {
          name: 'pcsx2-v2.2.0-windows-x64-Qt-symbols.7z',
          browser_download_url: 'https://github.com/PCSX2/pcsx2/releases/download/v2.2.0/symbols.7z',
          size: 90000000,
        },
        {
          name: 'pcsx2-v2.2.0-windows-x64-Qt.7z',
          browser_download_url: 'https://github.com/PCSX2/pcsx2/releases/download/v2.2.0/pcsx2.7z',
          size: 28000000,
        },
      ],
    },
  ]);
  assert.equal(pcsx2AssetPick?.asset?.name, 'pcsx2-v2.2.0-windows-x64-Qt.7z');
  assert.equal(pcsx2AssetPick?.version, 'v2.2.0');

  assert.equal(cleanConsoleGameTitle('God of War II (USA) [SCUS-97481].iso'), 'God of War II');
  assert.equal(cleanConsoleGameTitle('Shadow of the Colossus (Europe) (En,Fr).chd'), 'Shadow of the Colossus');

  assert.deepEqual(
    buildEmulatorLaunchArgs('rpcs3', 'C:\\Games\\PS3\\DemonSouls\\PS3_GAME\\USRDIR\\EBOOT.BIN', 'fullscreen'),
    ['--no-gui', 'C:\\Games\\PS3\\DemonSouls\\PS3_GAME\\USRDIR\\EBOOT.BIN'],
  );
  assert.deepEqual(
    buildEmulatorLaunchArgs('pcsx2', 'C:\\Games\\PS2\\GT4.iso', 'fullscreen'),
    ['-batch', '-fullscreen', '-nogui', '--', 'C:\\Games\\PS2\\GT4.iso'],
  );
  assert.deepEqual(
    buildEmulatorLaunchArgs('pcsx2', 'C:\\Games\\PS2\\GT4.iso', 'windowed'),
    ['-batch', '-nogui', '--', 'C:\\Games\\PS2\\GT4.iso'],
  );

  const ps3NeedsInstall = decideLaunchStrategy(
    {
      source: 'ps3',
      emulatorId: 'rpcs3',
      romPath: 'D:\\PS3\\Game\\PS3_GAME\\USRDIR\\EBOOT.BIN',
    },
    true,
    { installed: false, exePath: '', romExists: true },
  );
  assert.equal(ps3NeedsInstall.mode, 'emulator');
  assert.equal(ps3NeedsInstall.emulatorId, 'rpcs3');
  assert.equal(ps3NeedsInstall.needsInstall, true);

  const ps2Ready = decideLaunchStrategy(
    {
      source: 'ps2',
      emulatorId: 'pcsx2',
      romPath: 'D:\\PS2\\ShadowOfTheColossus.iso',
    },
    true,
    { installed: true, exePath: 'C:\\Users\\Me\\AppData\\Roaming\\aetherplay\\emulators\\pcsx2\\pcsx2-qt.exe', romExists: true },
  );
  assert.equal(ps2Ready.mode, 'emulator');
  assert.equal(ps2Ready.emulatorId, 'pcsx2');
  assert.equal(ps2Ready.needsInstall, false);

  const ps2MissingRom = decideLaunchStrategy(
    {
      source: 'ps2',
      emulatorId: 'pcsx2',
      romPath: 'D:\\PS2\\Missing.iso',
    },
    false,
    { installed: true, exePath: 'C:\\emulators\\pcsx2-qt.exe', romExists: false },
  );
  assert.equal(ps2MissingRom.mode, 'invalid');

  const { parseSupabaseStoragePublicUrl } = await import('../src/utils/supabaseClient');
  const parsedPub = parseSupabaseStoragePublicUrl(
    'https://ysontpbqljffotjcoqus.supabase.co/storage/v1/object/public/avatars/user-1/avatar.png?v=123',
  );
  assert.deepEqual(parsedPub, {
    bucket: 'avatars',
    objectPath: 'user-1/avatar.png',
  });
  const parsedSign = parseSupabaseStoragePublicUrl(
    'https://ysontpbqljffotjcoqus.supabase.co/storage/v1/object/sign/banners/user-2/banner%201.webp?token=abc',
  );
  assert.deepEqual(parsedSign, {
    bucket: 'banners',
    objectPath: 'user-2/banner 1.webp',
  });
  assert.equal(parseSupabaseStoragePublicUrl('data:image/webp;base64,AAAA'), null);

  const { getLocalizedControllerActionMeta } = await import('../src/utils/controllerMapping');
  assert.equal(getLocalizedControllerActionMeta('confirm', 'fr').label, 'Confirmer / Jouer');
  assert.equal(getLocalizedControllerActionMeta('confirm', 'en').label, 'Confirm / Play');

  const { APP_CONFIG } = await import('../src/config');
  assert.equal(APP_CONFIG.supabaseUrl, 'https://ysontpbqljffotjcoqus.supabase.co');
  assert.equal(
    APP_CONFIG.supabaseAnonKey,
    'sb_publishable_hFtvMR1LukEvIuY13kXWrw_axXq0n6A',
  );

  const {
    DISPLAY_NAME_FONTS,
    PROFILE_BANNER_PRESETS,
    PROFILE_NAMEPLATES,
    getDisplayNameFontMeta,
    normalizeDisplayNameFont,
    normalizeProfileBannerPreset,
    normalizeProfileNameplate,
  } = await import('../src/utils/profileCosmetics');
  const { PROFILE_EFFECT_OPTIONS, normalizeProfileEffect } = await import(
    '../src/components/ProfileEffectFrame'
  );
  const {
    applyLivePresenceToProfile,
    extractMissingProfileColumn,
    buildSupportedProfilePatch,
  } = await import('../src/utils/supabaseClient');

  assert.equal(
    extractMissingProfileColumn({
      code: 'PGRST204',
      message: "Could not find the 'profile_effect' column of 'profiles' in the schema cache",
    }),
    'profile_effect',
  );
  assert.deepEqual(
    buildSupportedProfilePatch(
      {
        username: 'Artorias',
        accent_color: '#3B82F6',
        profile_effect: 'dragon-flame',
        banner_preset: 'synthwave-sunset',
        display_name_font: 'mecha',
        nameplate: 'neon-pulse-rail',
        username_changed_at: '2026-12-04T00:00:00.000Z',
      },
      new Set([
        'profile_effect',
        'banner_preset',
        'display_name_font',
        'nameplate',
        'username_changed_at',
      ]),
    ),
    {
      username: 'Artorias',
      accent_color: '#3B82F6',
    },
  );

  assert.equal(PROFILE_EFFECT_OPTIONS.length, 18);
  assert.equal(PROFILE_BANNER_PRESETS.length, 14);
  assert.equal(DISPLAY_NAME_FONTS.length, 10);
  assert.equal(PROFILE_NAMEPLATES.length, 14);
  assert.equal(normalizeProfileEffect('celestial-crown'), 'celestial-crown');
  assert.equal(normalizeProfileEffect('dragon-flame'), 'dragon-flame');
  assert.equal(normalizeProfileEffect('quantum-orbit'), 'quantum-orbit');
  assert.equal(normalizeProfileEffect('unknown-effect'), 'none');
  assert.equal(normalizeProfileBannerPreset('cyber-tokyo'), 'cyber-tokyo');
  assert.equal(normalizeProfileBannerPreset('synthwave-sunset'), 'synthwave-sunset');
  assert.equal(normalizeProfileBannerPreset('astral-astrolabe'), 'astral-astrolabe');
  assert.equal(normalizeProfileBannerPreset('invalid'), 'none');
  assert.equal(normalizeDisplayNameFont('cinematic'), 'cinematic');
  assert.equal(normalizeDisplayNameFont('mecha'), 'mecha');
  assert.equal(normalizeDisplayNameFont('tactical'), 'tactical');
  assert.equal(normalizeDisplayNameFont('bogus'), 'default');
  assert.ok(getDisplayNameFontMeta('cinematic').fontFamily.includes('Cinzel'));
  assert.ok(getDisplayNameFontMeta('mecha').fontFamily.includes('Chakra Petch'));
  assert.equal(normalizeProfileNameplate('gilded-onyx'), 'gilded-onyx');
  assert.equal(normalizeProfileNameplate('neon-pulse-rail'), 'neon-pulse-rail');
  assert.equal(normalizeProfileNameplate('frost-aurora-plate'), 'frost-aurora-plate');
  assert.equal(normalizeProfileNameplate('bogus'), 'none');

  const syncedFriend = applyLivePresenceToProfile(
    {
      id: 'friend-1',
      username: 'PlayerOne',
      tagCode: '#00002',
      avatarUrl: '',
      avatarIsVideo: false,
      bannerUrl: '',
      accentColor: '#3B82F6',
      bio: '',
      discordUsername: '',
      steamId64: '',
      isDev: false,
      isAdmin: false,
      isBanned: false,
      isCloudAccount: true,
      status: 'offline',
      termsAcceptedAt: '',
    },
    {
      ready: true,
      map: {
        'friend-1': {
          status: 'online',
          cosmetics: {
            profileEffect: 'dragon-flame',
            bannerPreset: 'synthwave-sunset',
            displayNameFont: 'mecha',
            nameplate: 'neon-pulse-rail',
          },
        },
      },
    },
  );
  assert.equal(syncedFriend.profileEffect, 'dragon-flame');
  assert.equal(syncedFriend.bannerPreset, 'synthwave-sunset');
  assert.equal(syncedFriend.displayNameFont, 'mecha');
  assert.equal(syncedFriend.nameplate, 'neon-pulse-rail');

  // Universal Right-Stick scrolling engine tests
  assert.equal(computeRightStickScrollDelta(0.05, 1 / 60), 0);
  assert.equal(computeRightStickScrollDelta(-0.11, 1 / 60), 0);
  assert.ok(computeRightStickScrollDelta(0.95, 1 / 60) > 5);
  assert.ok(computeRightStickScrollDelta(-0.95, 1 / 60) < -5);

  type MockScrollElOpts = {
    className?: string;
    dataset?: Record<string, string>;
    width?: number;
    height?: number;
    scrollHeight?: number;
    clientHeight?: number;
    scrollTop?: number;
    scrollWidth?: number;
    clientWidth?: number;
    scrollLeft?: number;
    children?: HTMLElement[];
    parentElement?: HTMLElement | null;
  };
  const makeScrollNode = (opts: MockScrollElOpts): HTMLElement => {
    const children = opts.children || [];
    const node = {
      isConnected: true,
      className: opts.className || '',
      dataset: opts.dataset || {},
      scrollHeight: opts.scrollHeight ?? (opts.height || 400),
      clientHeight: opts.clientHeight ?? (opts.height || 400),
      scrollTop: opts.scrollTop ?? 0,
      scrollWidth: opts.scrollWidth ?? (opts.width || 400),
      clientWidth: opts.clientWidth ?? (opts.width || 400),
      scrollLeft: opts.scrollLeft ?? 0,
      parentElement: opts.parentElement ?? null,
      getBoundingClientRect: () =>
        makeRect(0, 0, opts.width ?? 400, opts.height ?? 400),
      closest: () => null,
      contains: (target: unknown): boolean => {
        if (target === node) return true;
        return children.some((c) => (c as unknown as { contains: (t: unknown) => boolean }).contains(target));
      },
      querySelector: () => null,
      querySelectorAll: () => children,
    } as unknown as HTMLElement;
    for (const ch of children) {
      (ch as unknown as { parentElement: HTMLElement | null }).parentElement = node;
    }
    return node;
  };

  const outerPane = makeScrollNode({
    className: 'flex-1 overflow-y-auto launcher-scroll',
    width: 700,
    height: 500,
    clientHeight: 500,
    scrollHeight: 1400,
    scrollTop: 50,
  });
  const nestedList = makeScrollNode({
    className: 'max-h-44 overflow-y-auto launcher-scroll',
    width: 320,
    height: 176,
    clientHeight: 176,
    scrollHeight: 420,
    scrollTop: 0,
    parentElement: outerPane,
  });
  const focusedInNested = makeScrollNode({
    width: 280,
    height: 36,
    parentElement: nestedList,
  });
  (nestedList as unknown as { contains: (t: unknown) => boolean }).contains = (t) =>
    t === nestedList || t === focusedInNested;
  const horizontalTabs = makeScrollNode({
    className: 'overflow-x-auto launcher-scroll',
    width: 320,
    height: 44,
    clientWidth: 320,
    scrollWidth: 680,
    scrollLeft: 0,
  });
  const modalRoot = makeScrollNode({
    width: 1000,
    height: 600,
    children: [outerPane, nestedList, focusedInNested, horizontalTabs],
  });
  (outerPane as unknown as { parentElement: HTMLElement | null }).parentElement = modalRoot;
  (nestedList as unknown as { parentElement: HTMLElement | null }).parentElement = outerPane;
  (focusedInNested as unknown as { parentElement: HTMLElement | null }).parentElement = nestedList;
  (horizontalTabs as unknown as { parentElement: HTMLElement | null }).parentElement = modalRoot;

  // Focus inside nested list picks nested list when it can scroll down
  assert.equal(findRightStickScrollTarget(modalRoot, focusedInNested, 'y', 10), nestedList);
  // Pushing UP when nested list is at scrollTop=0 chains outward to outerPane (scrollTop=50)
  assert.equal(findRightStickScrollTarget(modalRoot, focusedInNested, 'y', -10), outerPane);
  // Fallback with no focus picks largest scrollable vertical container (outerPane)
  assert.equal(findRightStickScrollTarget(modalRoot, null, 'y', 10), outerPane);
  // Horizontal stick finds horizontal tab strip
  assert.equal(findRightStickScrollTarget(modalRoot, null, 'x', 10), horizontalTabs);
  // Off blocker prevents scrolling
  modalRoot.dataset.rightStickScroll = 'off';
  assert.equal(findRightStickScrollTarget(modalRoot, focusedInNested, 'y', 10), null);

  hapticsEngine.setEnabled(false);
  console.log('ALL CONTROLLER, VERSION, UPDATER, AVATAR, ARTWORK, EPIC SESSION, SCREEN SHARE & EMULATOR TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
