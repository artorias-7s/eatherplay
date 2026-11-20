import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { GamePlatform, LauncherGame } from '../types/launcher';

export interface GameBox3DProps {
  game: LauncherGame;
  index: number;
  selectedIndex: number;
  isSelected: boolean;
  isSoftwareGl?: boolean;
  /** External rotation offset driven by mouse drag or Right Analog Stick */
  inspectRotation: { x: number; y: number };
  onInspectChange: (deltaX: number, deltaY: number) => void;
  onSelect: () => void;
  onResetInspect: () => void;
}

// Physical retail game case dimensions (proportional to 600x900 / 135x170mm Blu-ray case)
const CASE_WIDTH = 1.22;
const CASE_HEIGHT = 1.7;
const CASE_DEPTH = 0.15;

// Shared module-level caches so 3D textures render instantaneously when switching categories
const coverTextureCache = new Map<string, THREE.Texture>();
const spineTextureCache = new Map<string, THREE.CanvasTexture>();
const backTextureCache = new Map<string, THREE.CanvasTexture>();
let sharedShadowTexture: THREE.CanvasTexture | null = null;

function getPlatformPalette(platform: GamePlatform) {
  switch (platform) {
    case 'steam':
      return { label: 'STEAM', headerHex: '#1D4ED8', spineText: '#E2E8F0' };
    case 'epic':
      return { label: 'EPIC GAMES', headerHex: '#1F2937', spineText: '#F8FAFC' };
    case 'emulator':
      return { label: 'EMULATED', headerHex: '#047857', spineText: '#ECFDF5' };
  }
}

function getContactShadowTexture(): THREE.CanvasTexture {
  if (sharedShadowTexture) return sharedShadowTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 64, 8, 128, 64, 120);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.28)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  sharedShadowTexture = tex;
  return tex;
}

function createProceduralCoverFallback(game: LauncherGame): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 768;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 512, 768);
  grad.addColorStop(0, '#0F172A');
  grad.addColorStop(0.55, game.caseColor || '#1E293B');
  grad.addColorStop(1, '#020617');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 768);

  const glow = ctx.createRadialGradient(256, 260, 20, 256, 260, 280);
  glow.addColorStop(0, `${game.accentColor}55`);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 512, 768);

  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, 456, 712);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 40px "Outfit", sans-serif';
  ctx.textAlign = 'center';
  const words = game.title.split(' ');
  let line = '';
  let y = 520;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > 400) {
      ctx.fillText(line, 256, y);
      line = w;
      y += 48;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, 256, y);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
  ctx.font = '500 20px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(game.genre.toUpperCase(), 256, y + 48);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function getSpineTexture(game: LauncherGame, maxAnisotropy: number): THREE.CanvasTexture {
  const cacheKey = `${game.id}:${game.title}:${game.platform}`;
  const cached = spineTextureCache.get(cacheKey);
  if (cached) return cached;

  const palette = getPlatformPalette(game.platform);
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = game.caseColor || '#0D111A';
  ctx.fillRect(0, 0, 128, 1024);

  ctx.fillStyle = palette.headerHex;
  ctx.fillRect(0, 0, 128, 120);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 22px "Outfit", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(palette.label.slice(0, 5), 64, 62);

  ctx.save();
  ctx.translate(64, 540);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = palette.spineText;
  ctx.font = '600 34px "Outfit", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const truncated = game.title.length > 26 ? `${game.title.slice(0, 24)}...` : game.title;
  ctx.fillText(truncated, 0, 0);
  ctx.restore();

  ctx.fillStyle = game.accentColor;
  ctx.fillRect(28, 920, 72, 6);
  ctx.fillStyle = 'rgba(226,232,240,0.55)';
  ctx.font = '500 18px "JetBrains Mono", monospace';
  ctx.fillText(game.externalId.slice(0, 8).toUpperCase(), 64, 965);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  spineTextureCache.set(cacheKey, tex);
  return tex;
}

function getBackCoverTexture(game: LauncherGame, maxAnisotropy: number): THREE.CanvasTexture {
  const cacheKey = `${game.id}:back:${game.title}`;
  const cached = backTextureCache.get(cacheKey);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 768;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 768);
  grad.addColorStop(0, '#0B0F17');
  grad.addColorStop(1, '#06080E');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 768);

  ctx.fillStyle = game.accentColor;
  ctx.fillRect(36, 48, 440, 4);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 28px "Outfit", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(game.title, 36, 98);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.font = '500 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(`${game.developer}  ·  ${game.releaseYear}`, 36, 128);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
  ctx.font = '400 18px "Plus Jakarta Sans", sans-serif';
  const words = game.synopsis.split(' ');
  let line = '';
  let y = 196;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > 440) {
      ctx.fillText(line, 36, y);
      line = w;
      y += 28;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, 36, y);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(36, 560, 440, 148);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.75)';
  ctx.font = '500 14px "JetBrains Mono", monospace';
  ctx.fillText(`PLATFORM   : ${game.platform.toUpperCase()}`, 54, 598);
  ctx.fillText(`FOOTPRINT  : ${game.sizeLabel}`, 54, 628);
  ctx.fillText(`PACKAGE ID : ${game.externalId}`, 54, 658);
  ctx.fillText(`PLAYED     : ${game.playtimeHours.toFixed(1)} HRS`, 54, 688);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  backTextureCache.set(cacheKey, tex);
  return tex;
}

function computeTargetTransform(offset: number, hovered: boolean) {
  const isSelected = offset === 0;
  const absOffset = Math.abs(offset);
  const x = offset * 1.44 + (isSelected ? 0 : Math.sign(offset) * 0.28);
  const y = isSelected ? 0.05 : hovered ? 0.02 : -0.02;
  const z = isSelected ? 1.12 : -0.35 - Math.min(absOffset, 4) * 0.14 + (hovered ? 0.16 : 0);
  const scale = isSelected ? 1.03 : hovered ? 0.93 : 0.88;
  const rotY = isSelected ? -0.14 : offset < 0 ? 0.36 : -0.36;
  return { x, y, z, scale, rotY };
}

export const GameBox3D: React.FC<GameBox3DProps> = ({
  game,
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
  const draggingRef = useRef(false);
  const lastPointerRef = useRef({ x: 0, y: 0 });
  const dragDistanceRef = useRef(0);
  const initializedRef = useRef(false);
  const scaleVelRef = useRef(0);

  const [hovered, setHovered] = useState(false);
  const [coverTexture, setCoverTexture] = useState<THREE.Texture>(() =>
    coverTextureCache.get(game.coverUrl) ?? createProceduralCoverFallback(game),
  );

  const { gl } = useThree();
  const maxAnisotropy = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);

  // Initialize transform once on mount so React re-renders never overwrite animated positions
  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group || initializedRef.current) return;
    const init = computeTargetTransform(index - selectedIndex, false);
    group.position.set(init.x, init.y, init.z);
    group.rotation.set(0.02, init.rotY, 0);
    group.scale.setScalar(init.scale);
    initializedRef.current = true;
  }, [index, selectedIndex]);

  // Load and cache front cover artwork with SRGB color space + anisotropy
  useEffect(() => {
    const cached = coverTextureCache.get(game.coverUrl);
    if (cached) {
      setCoverTexture(cached);
      return;
    }

    let cancelled = false;
    if (!game.coverUrl) {
      setCoverTexture(createProceduralCoverFallback(game));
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
          setCoverTexture(createProceduralCoverFallback(game));
        }
      },
    );

    return () => {
      cancelled = true;
    };
  }, [game, maxAnisotropy]);

  const geometries = useMemo(() => {
    const chassis = new RoundedBoxGeometry(
      CASE_WIDTH - 0.03,
      CASE_HEIGHT - 0.03,
      CASE_DEPTH - 0.025,
      4,
      0.032,
    );
    const outerSleeve = new RoundedBoxGeometry(
      CASE_WIDTH,
      CASE_HEIGHT,
      CASE_DEPTH,
      4,
      0.038,
    );
    const spineRib = new RoundedBoxGeometry(
      0.046,
      CASE_HEIGHT - 0.05,
      CASE_DEPTH - 0.015,
      2,
      0.014,
    );
    const frontArt = new THREE.PlaneGeometry(CASE_WIDTH - 0.055, CASE_HEIGHT - 0.12);
    const backArt = new THREE.PlaneGeometry(CASE_WIDTH - 0.055, CASE_HEIGHT - 0.07);
    const spineArt = new THREE.PlaneGeometry(CASE_DEPTH - 0.03, CASE_HEIGHT - 0.05);
    const topBanner = new THREE.PlaneGeometry(CASE_WIDTH - 0.055, 0.076);
    const shadowPlane = new THREE.PlaneGeometry(1.54, 0.6);

    return {
      chassis,
      outerSleeve,
      spineRib,
      frontArt,
      backArt,
      spineArt,
      topBanner,
      shadowPlane,
    };
  }, []);

  useEffect(() => {
    return () => {
      Object.values(geometries).forEach((g) => g.dispose());
    };
  }, [geometries]);

  const spineTexture = useMemo(
    () => getSpineTexture(game, maxAnisotropy),
    [game, maxAnisotropy],
  );
  const backTexture = useMemo(
    () => getBackCoverTexture(game, maxAnisotropy),
    [game, maxAnisotropy],
  );
  const shadowTexture = useMemo(() => getContactShadowTexture(), []);
  const platformPalette = useMemo(() => getPlatformPalette(game.platform), [game.platform]);

  // Smooth architectural Cover-Flow shelf transition (steady, zero wobble)
  useFrame((_, delta) => {
    const group = groupRef.current;
    if (!group) return;

    const dt = Math.min(delta, 0.05);
    const offset = index - selectedIndex;
    const target = computeTargetTransform(offset, hovered);

    group.position.x = THREE.MathUtils.damp(group.position.x, target.x, 6.2, dt);
    group.position.y = THREE.MathUtils.damp(group.position.y, target.y, 6.0, dt);
    group.position.z = THREE.MathUtils.damp(group.position.z, target.z, 6.2, dt);

    const targetRotY = target.rotY + (isSelected ? inspectRotation.y : 0);
    const targetRotX = isSelected ? 0.02 + inspectRotation.x : hovered ? -0.03 : 0;

    group.rotation.y = THREE.MathUtils.damp(group.rotation.y, targetRotY, 6.5, dt);
    group.rotation.x = THREE.MathUtils.damp(group.rotation.x, targetRotX, 6.5, dt);
    group.rotation.z = 0;

    // Gradual critically-damped spring for scale so non-active boxes never shrink abruptly
    const springStiffness = 26;
    const springDamping = 10.2;
    const scaleAccel =
      (target.scale - group.scale.x) * springStiffness -
      scaleVelRef.current * springDamping;
    scaleVelRef.current += scaleAccel * dt;
    const nextScale = THREE.MathUtils.clamp(
      group.scale.x + scaleVelRef.current * dt,
      0.8,
      1.12,
    );
    group.scale.setScalar(nextScale);

    if (shadowRef.current) {
      const mat = shadowRef.current.material as THREE.MeshBasicMaterial;
      const targetOpacity = isSelected ? 0.48 : 0.25;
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
    dragDistanceRef.current = 0;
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
    dragDistanceRef.current += Math.abs(dx) + Math.abs(dy);
    onInspectChange(dx * 0.0085, dy * 0.006);
  };

  const handlePointerUp = () => {
    if (draggingRef.current) {
      draggingRef.current = false;
      document.body.style.cursor = hovered ? 'grab' : 'default';
    }
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (!isSelected) {
      onSelect();
    }
  };

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    if (!isSelected) return;
    e.stopPropagation();
    onResetInspect();
  };

  return (
    <group
      ref={groupRef}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
    >
      {/* 1. Inner Molded Polymer Case Shell */}
      <mesh geometry={geometries.chassis} castShadow receiveShadow>
        <meshStandardMaterial
          color={game.caseColor || '#101520'}
          roughness={0.48}
          metalness={0.08}
        />
      </mesh>

      {/* 2. Printed Front Cover Artwork */}
      <mesh
        geometry={geometries.frontArt}
        position={[0.006, -0.035, CASE_DEPTH / 2 - 0.009]}
      >
        <meshStandardMaterial
          map={coverTexture}
          roughness={0.34}
          metalness={0.04}
        />
      </mesh>

      {/* 3. Platform Header Strip on Front Cover */}
      <mesh
        geometry={geometries.topBanner}
        position={[0.006, CASE_HEIGHT / 2 - 0.064, CASE_DEPTH / 2 - 0.0085]}
      >
        <meshStandardMaterial
          color={platformPalette.headerHex}
          roughness={0.3}
          metalness={0.22}
        />
      </mesh>

      {/* 4. Printed Spine Insert (-X side) */}
      <mesh
        geometry={geometries.spineArt}
        position={[-(CASE_WIDTH / 2 - 0.011), 0, 0]}
        rotation={[0, -Math.PI / 2, 0]}
      >
        <meshStandardMaterial
          map={spineTexture}
          roughness={0.36}
          metalness={0.05}
        />
      </mesh>

      {/* 5. Printed Back Cover (-Z side) */}
      <mesh
        geometry={geometries.backArt}
        position={[0, 0, -(CASE_DEPTH / 2 - 0.009)]}
        rotation={[0, Math.PI, 0]}
      >
        <meshStandardMaterial
          map={backTexture}
          roughness={0.42}
          metalness={0.04}
        />
      </mesh>

      {/* 6. Translucent Polypropylene Outer Sleeve & Molded Spine */}
      <mesh geometry={geometries.outerSleeve} renderOrder={2}>
        <meshPhysicalMaterial
          color="#E2E8F0"
          roughness={0.14}
          metalness={0.0}
          clearcoat={1.0}
          clearcoatRoughness={0.07}
          reflectivity={0.9}
          envMapIntensity={1.35}
          transparent
          opacity={isSoftwareGl ? 0.2 : 0.15}
          depthWrite={false}
        />
      </mesh>

      {/* Translucent Spine Hinge Accent */}
      <mesh
        geometry={geometries.spineRib}
        position={[-(CASE_WIDTH / 2 - 0.018), 0, 0]}
        renderOrder={3}
      >
        <meshPhysicalMaterial
          color={game.accentColor}
          roughness={0.22}
          metalness={0.1}
          clearcoat={0.9}
          transparent
          opacity={isSelected ? 0.22 : 0.12}
          depthWrite={false}
        />
      </mesh>

      {/* 7. Soft Ground Contact Shadow Plane */}
      <mesh
        ref={shadowRef}
        geometry={geometries.shadowPlane}
        position={[0, -CASE_HEIGHT / 2 - 0.14, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        renderOrder={1}
      >
        <meshBasicMaterial
          map={shadowTexture}
          transparent
          opacity={0.32}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
};
