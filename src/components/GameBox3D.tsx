import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ExeGame, ThemeId } from '../types/launcher';
import { CONSOLE_THEMES } from '../utils/themes';

export interface GameBox3DProps {
  game: ExeGame;
  themeId: ThemeId;
  index: number;
  selectedIndex: number;
  isSelected: boolean;
  isSoftwareGl?: boolean;
  inspectRotation: { x: number; y: number };
  onInspectChange: (deltaX: number, deltaY: number) => void;
  onSelect: () => void;
  onResetInspect: () => void;
}

// Compact, sleek physical PlayStation game case proportions (leaves dynamic background open)
const CASE_WIDTH = 0.94;
const CASE_HEIGHT = 1.32;
const CASE_DEPTH = 0.115;

const coverTextureCache = new Map<string, THREE.Texture>();
const spineTextureCache = new Map<string, THREE.CanvasTexture>();
const headerTextureCache = new Map<string, THREE.CanvasTexture>();
const sourceBadgeCache = new Map<string, THREE.CanvasTexture>();
let sharedShadowTexture: THREE.CanvasTexture | null = null;

function getContactShadowTexture(): THREE.CanvasTexture {
  if (sharedShadowTexture) return sharedShadowTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 64, 8, 128, 64, 120);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.7)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.25)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  sharedShadowTexture = tex;
  return tex;
}

function createProceduralCoverFallback(game: ExeGame, accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 768;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 512, 768);
  grad.addColorStop(0, '#0F172A');
  grad.addColorStop(0.55, '#162033');
  grad.addColorStop(1, '#04060B');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 768);

  const glow = ctx.createRadialGradient(256, 280, 18, 256, 280, 260);
  glow.addColorStop(0, `${accentHex}50`);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 512, 768);

  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(26, 26, 460, 716);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 40px "Outfit", sans-serif';
  ctx.textAlign = 'center';
  const words = game.title.split(' ');
  let line = '';
  let y = 480;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > 390) {
      ctx.fillText(line, 256, y);
      line = w;
      y += 48;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, 256, y);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.font = '500 18px "JetBrains Mono", monospace';
  ctx.fillText('WINDOWS EXECUTABLE', 256, y + 54);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function getPlayStationHeaderTexture(themeId: ThemeId): THREE.CanvasTexture {
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['ps5-white-gold'];
  const key = `${theme.caseHeaderStyle}:${theme.accentHex}`;
  const cached = headerTextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  if (theme.caseHeaderStyle === 'ps5-white-blue') {
    const g = ctx.createLinearGradient(0, 0, 512, 0);
    g.addColorStop(0, '#F8FAFC');
    g.addColorStop(0.82, '#E2E8F0');
    g.addColorStop(1, '#3B82F6');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 64);

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 26px "Outfit", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('PS5', 22, 34);

    ctx.fillStyle = '#2563EB';
    ctx.fillRect(0, 58, 512, 6);
  } else if (theme.caseHeaderStyle === 'ps4-retro') {
    ctx.fillStyle = '#4B5563';
    ctx.fillRect(0, 0, 512, 64);
    const colors = ['#DF0024', '#F3C300', '#00AC9F', '#2E6DB4'];
    colors.forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.fillRect(420 + i * 20, 0, 20, 64);
    });
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 26px "Outfit", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('PS4', 22, 34);
  } else {
    const g = ctx.createLinearGradient(0, 0, 512, 0);
    g.addColorStop(0, '#00439C');
    g.addColorStop(1, '#0070D1');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 64);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 26px "Outfit", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('PS4', 22, 34);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  headerTextureCache.set(key, tex);
  return tex;
}

function getSourceBadgeTexture(source: 'steam' | 'epic' | 'pc'): THREE.CanvasTexture {
  const cached = sourceBadgeCache.get(source);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 56;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, 160, 56);
  ctx.fillStyle =
    source === 'steam'
      ? 'rgba(15, 29, 54, 0.92)'
      : source === 'epic'
        ? 'rgba(20, 20, 24, 0.92)'
        : 'rgba(15, 23, 42, 0.9)';
  ctx.beginPath();
  ctx.roundRect(4, 4, 152, 48, 12);
  ctx.fill();

  ctx.strokeStyle =
    source === 'steam'
      ? 'rgba(96, 165, 250, 0.65)'
      : source === 'epic'
        ? 'rgba(226, 232, 240, 0.55)'
        : 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();

  if (source === 'steam') {
    // Clean stylized Steam wheel dot + label
    ctx.fillStyle = '#60A5FA';
    ctx.beginPath();
    ctx.arc(28, 28, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0F1D36';
    ctx.beginPath();
    ctx.arc(28, 28, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 20px "Outfit", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('STEAM', 46, 29);
  } else if (source === 'epic') {
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(19, 15, 16, 26);
    ctx.fillStyle = '#141418';
    ctx.font = '700 16px "Outfit", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('E', 27, 29);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 20px "Outfit", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('EPIC', 46, 29);
  } else {
    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(20, 19, 14, 11);
    ctx.fillRect(24, 33, 6, 3);
    ctx.fillStyle = '#E2E8F0';
    ctx.font = '700 20px "Outfit", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('PC', 46, 29);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  sourceBadgeCache.set(source, tex);
  return tex;
}

function getSpineTexture(
  game: ExeGame,
  themeId: ThemeId,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['ps5-white-gold'];
  const cacheKey = `${game.id}:${game.title}:${themeId}`;
  const cached = spineTextureCache.get(cacheKey);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0D111A';
  ctx.fillRect(0, 0, 128, 1024);

  ctx.fillStyle = theme.caseHeaderStyle === 'ps5-white-blue' ? '#F8FAFC' : '#00439C';
  ctx.fillRect(0, 0, 128, 108);

  ctx.fillStyle = theme.caseHeaderStyle === 'ps5-white-blue' ? '#0F172A' : '#FFFFFF';
  ctx.font = '700 24px "Outfit", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(theme.generation, 64, 56);

  ctx.save();
  ctx.translate(64, 540);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '600 34px "Outfit", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const truncated = game.title.length > 26 ? `${game.title.slice(0, 24)}...` : game.title;
  ctx.fillText(truncated, 0, 0);
  ctx.restore();

  ctx.fillStyle = theme.accentHex;
  ctx.fillRect(28, 930, 72, 6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  spineTextureCache.set(cacheKey, tex);
  return tex;
}

function computeTargetTransform(offset: number, hovered: boolean) {
  const isSelected = offset === 0;
  const absOffset = Math.abs(offset);
  const x = offset * 1.18 + (isSelected ? 0 : Math.sign(offset) * 0.22);
  const y = isSelected ? 0.08 : hovered ? 0.02 : -0.02;
  const z = isSelected ? 1.05 : -0.45 - Math.min(absOffset, 4) * 0.14 + (hovered ? 0.14 : 0);
  const scale = isSelected ? 1.04 : hovered ? 0.91 : 0.86;
  const rotY = isSelected ? -0.08 : offset < 0 ? 0.4 : -0.4;
  return { x, y, z, scale, rotY };
}

export const GameBox3D: React.FC<GameBox3DProps> = ({
  game,
  themeId,
  index,
  selectedIndex,
  isSelected,
  isSoftwareGl = false,
  inspectRotation,
  onInspectChange,
  onSelect,
  onResetInspect,
}) => {
  const groupRef = useRef<THREE.Group>(null);
  const shadowRef = useRef<THREE.Mesh>(null);
  const sheenRef = useRef<THREE.Mesh>(null);
  const draggingRef = useRef(false);
  const lastPointerRef = useRef({ x: 0, y: 0 });
  const initializedRef = useRef(false);
  const scaleVelRef = useRef(0);

  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['ps5-white-gold'];
  const [hovered, setHovered] = useState(false);
  const [coverTexture, setCoverTexture] = useState<THREE.Texture>(() =>
    coverTextureCache.get(game.coverUrl) ??
    createProceduralCoverFallback(game, theme.accentHex),
  );

  const { gl } = useThree();
  const maxAnisotropy = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);

  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group || initializedRef.current) return;
    const init = computeTargetTransform(index - selectedIndex, false);
    group.position.set(init.x, init.y, init.z);
    group.rotation.set(0.02, init.rotY, 0);
    group.scale.setScalar(init.scale);
    initializedRef.current = true;
  }, [index, selectedIndex]);

  useEffect(() => {
    const cached = coverTextureCache.get(game.coverUrl);
    if (cached) {
      setCoverTexture(cached);
      return;
    }

    let cancelled = false;
    if (!game.coverUrl) {
      setCoverTexture(createProceduralCoverFallback(game, theme.accentHex));
      return;
    }

    const loader = new THREE.TextureLoader();
    loader.load(
      game.coverUrl,
      (loaded) => {
        if (cancelled) {
          loaded.dispose();
          return;
        }
        loaded.colorSpace = THREE.SRGBColorSpace;
        loaded.anisotropy = Math.min(8, maxAnisotropy);
        loaded.needsUpdate = true;
        coverTextureCache.set(game.coverUrl, loaded);
        setCoverTexture(loaded);
      },
      undefined,
      () => {
        if (!cancelled) {
          setCoverTexture(createProceduralCoverFallback(game, theme.accentHex));
        }
      },
    );

    return () => {
      cancelled = true;
    };
  }, [game, maxAnisotropy, theme.accentHex]);

  const geometries = useMemo(() => {
    const chassis = new RoundedBoxGeometry(
      CASE_WIDTH - 0.026,
      CASE_HEIGHT - 0.026,
      CASE_DEPTH - 0.02,
      4,
      0.028,
    );
    const outerSleeve = new RoundedBoxGeometry(
      CASE_WIDTH,
      CASE_HEIGHT,
      CASE_DEPTH,
      4,
      0.032,
    );
    const spineRib = new RoundedBoxGeometry(
      0.038,
      CASE_HEIGHT - 0.04,
      CASE_DEPTH - 0.012,
      2,
      0.012,
    );
    const frontArt = new THREE.PlaneGeometry(CASE_WIDTH - 0.046, CASE_HEIGHT - 0.11);
    const topBanner = new THREE.PlaneGeometry(CASE_WIDTH - 0.046, 0.075);
    const spineArt = new THREE.PlaneGeometry(CASE_DEPTH - 0.025, CASE_HEIGHT - 0.04);
    const badgePlane = new THREE.PlaneGeometry(0.24, 0.084);
    const sheenStrip = new THREE.PlaneGeometry(0.18, CASE_HEIGHT - 0.06);
    const shadowPlane = new THREE.PlaneGeometry(1.22, 0.48);

    return {
      chassis,
      outerSleeve,
      spineRib,
      frontArt,
      topBanner,
      spineArt,
      badgePlane,
      sheenStrip,
      shadowPlane,
    };
  }, []);

  useEffect(() => {
    return () => {
      Object.values(geometries).forEach((g) => g.dispose());
    };
  }, [geometries]);

  const headerTexture = useMemo(() => getPlayStationHeaderTexture(themeId), [themeId]);
  const sourceBadgeTexture = useMemo(
    () => getSourceBadgeTexture(game.source || 'pc'),
    [game.source],
  );
  const spineTexture = useMemo(
    () => getSpineTexture(game, themeId, maxAnisotropy),
    [game, themeId, maxAnisotropy],
  );
  const shadowTexture = useMemo(() => getContactShadowTexture(), []);

  useFrame((state, delta) => {
    const group = groupRef.current;
    if (!group) return;

    const dt = Math.min(delta, 0.05);
    const offset = index - selectedIndex;
    const target = computeTargetTransform(offset, hovered);

    group.position.x = THREE.MathUtils.damp(group.position.x, target.x, 6.0, dt);
    group.position.y = THREE.MathUtils.damp(group.position.y, target.y, 6.0, dt);
    group.position.z = THREE.MathUtils.damp(group.position.z, target.z, 6.0, dt);

    const targetRotY = target.rotY + (isSelected ? inspectRotation.y : 0);
    const targetRotX = isSelected ? 0.02 + inspectRotation.x : hovered ? -0.02 : 0;

    group.rotation.y = THREE.MathUtils.damp(group.rotation.y, targetRotY, 6.2, dt);
    group.rotation.x = THREE.MathUtils.damp(group.rotation.x, targetRotX, 6.2, dt);
    group.rotation.z = 0;

    // Smooth critically-damped scale spring
    const springStiffness = 28;
    const springDamping = 10.6;
    const scaleAccel =
      (target.scale - group.scale.x) * springStiffness -
      scaleVelRef.current * springDamping;
    scaleVelRef.current += scaleAccel * dt;
    const nextScale = THREE.MathUtils.clamp(
      group.scale.x + scaleVelRef.current * dt,
      0.8,
      1.1,
    );
    group.scale.setScalar(nextScale);

    // Glossy specular light-sweep across front cover when focused
    if (sheenRef.current) {
      const mat = sheenRef.current.material as THREE.MeshBasicMaterial;
      if (isSelected) {
        const cycle = (state.clock.elapsedTime * 0.42) % 2.4;
        const activeSweep = cycle < 1.0;
        sheenRef.current.position.x = -0.58 + cycle * 1.16;
        mat.opacity = activeSweep ? Math.sin(cycle * Math.PI) * 0.14 : 0;
      } else {
        mat.opacity = 0;
      }
    }

    if (shadowRef.current) {
      const mat = shadowRef.current.material as THREE.MeshBasicMaterial;
      const targetOpacity = isSelected ? 0.45 : 0.22;
      mat.opacity = THREE.MathUtils.damp(mat.opacity, targetOpacity, 5.5, dt);
    }
  });

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHovered(true);
    document.body.style.cursor = isSelected ? 'grab' : 'pointer';
  };

  const handlePointerOut = () => {
    setHovered(false);
    if (!draggingRef.current) {
      document.body.style.cursor = 'default';
    }
  };

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (isSelected) {
      draggingRef.current = true;
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      document.body.style.cursor = 'grabbing';
      (e.target as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
    }
  };

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (!draggingRef.current || !isSelected) return;
    e.stopPropagation();
    const dx = e.clientX - lastPointerRef.current.x;
    const dy = e.clientY - lastPointerRef.current.y;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    onInspectChange(dx * 0.0085, dy * 0.006);
  };

  const handlePointerUp = () => {
    if (draggingRef.current) {
      draggingRef.current = false;
      document.body.style.cursor = hovered ? 'grab' : 'default';
    }
  };

  return (
    <group
      ref={groupRef}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onClick={(e) => {
        e.stopPropagation();
        if (!isSelected) onSelect();
      }}
      onDoubleClick={(e) => {
        if (!isSelected) return;
        e.stopPropagation();
        onResetInspect();
      }}
    >
      {/* Inner Polymer Case Shell */}
      <mesh geometry={geometries.chassis} castShadow receiveShadow>
        <meshStandardMaterial color="#0D121D" roughness={0.44} metalness={0.08} />
      </mesh>

      {/* High-Res Vertical Cover Art */}
      <mesh
        geometry={geometries.frontArt}
        position={[0.005, -0.032, CASE_DEPTH / 2 - 0.007]}
      >
        <meshStandardMaterial map={coverTexture} roughness={0.32} metalness={0.04} />
      </mesh>

      {/* PS5 White/Blue or PS4 Blue Top Header Bar */}
      <mesh
        geometry={geometries.topBanner}
        position={[0.005, CASE_HEIGHT / 2 - 0.054, CASE_DEPTH / 2 - 0.0065]}
      >
        <meshStandardMaterial map={headerTexture} roughness={0.28} metalness={0.18} />
      </mesh>

      {/* Subtle Corner Platform Source Badge (Steam / Epic / PC) */}
      <mesh
        geometry={geometries.badgePlane}
        position={[CASE_WIDTH / 2 - 0.155, -CASE_HEIGHT / 2 + 0.085, CASE_DEPTH / 2 - 0.005]}
        renderOrder={3}
      >
        <meshBasicMaterial map={sourceBadgeTexture} transparent />
      </mesh>

      {/* Glossy Light-Sweep Specular Reflection Strip (focused) */}
      <mesh
        ref={sheenRef}
        geometry={geometries.sheenStrip}
        position={[0, 0, CASE_DEPTH / 2 + 0.003]}
        rotation={[0, 0, -0.22]}
        renderOrder={4}
      >
        <meshBasicMaterial color="#FFFFFF" transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* 3D Side Spine Showing Game Title */}
      <mesh
        geometry={geometries.spineArt}
        position={[-(CASE_WIDTH / 2 - 0.009), 0, 0]}
        rotation={[0, -Math.PI / 2, 0]}
      >
        <meshStandardMaterial map={spineTexture} roughness={0.35} metalness={0.06} />
      </mesh>

      {/* Translucent PlayStation Polypropylene Outer Sleeve */}
      <mesh geometry={geometries.outerSleeve} renderOrder={2}>
        <meshPhysicalMaterial
          color={theme.caseHeaderStyle === 'ps5-white-blue' ? '#E2E8F0' : '#93C5FD'}
          roughness={0.13}
          metalness={0.0}
          clearcoat={1.0}
          clearcoatRoughness={0.06}
          reflectivity={0.92}
          envMapIntensity={1.4}
          transparent
          opacity={isSoftwareGl ? 0.2 : 0.16}
          depthWrite={false}
        />
      </mesh>

      {/* Spine Rim Accent */}
      <mesh
        geometry={geometries.spineRib}
        position={[-(CASE_WIDTH / 2 - 0.015), 0, 0]}
        renderOrder={3}
      >
        <meshPhysicalMaterial
          color={theme.accentHex}
          roughness={0.22}
          metalness={0.1}
          clearcoat={0.9}
          transparent
          opacity={isSelected ? 0.28 : 0.12}
          depthWrite={false}
        />
      </mesh>

      {/* Ambient Contact Shadow */}
      <mesh
        ref={shadowRef}
        geometry={geometries.shadowPlane}
        position={[0, -CASE_HEIGHT / 2 - 0.12, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        renderOrder={1}
      >
        <meshBasicMaterial
          map={shadowTexture}
          transparent
          opacity={0.3}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
};
