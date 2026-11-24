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

  hapticsEngine.setEnabled(false);
  console.log('ALL CONTROLLER MAPPING & BOUNDARY VIBRATION TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
