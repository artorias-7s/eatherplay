import React, { useEffect, useMemo, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ExeGame, ThemeId } from '../types/launcher';
import { CONSOLE_THEMES } from '../utils/themes';
import { GameBox3D } from './GameBox3D';

interface LauncherStageProps {
  games: ExeGame[];
  themeId: ThemeId;
  selectedIndex: number;
  inspectRotation: { x: number; y: number };
  paused?: boolean;
  onInspectChange: (deltaX: number, deltaY: number) => void;
  onSelectIndex: (index: number) => void;
  onResetInspect: () => void;
}

function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function StudioEnvironment() {
  const { gl, scene } = useThree();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();

    return () => {
      scene.environment = null;
      envTarget.dispose();
    };
  }, [gl, scene]);

  return null;
}

function CameraRig() {
  const { camera, pointer } = useThree();

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const targetX = pointer.x * 0.14;
    const targetY = 0.18 + pointer.y * 0.07;
    camera.position.x = THREE.MathUtils.damp(camera.position.x, targetX, 4.5, dt);
    camera.position.y = THREE.MathUtils.damp(camera.position.y, targetY, 4.5, dt);
    camera.lookAt(0, -0.06, 0.2);
  });

  return null;
}

export const LauncherStage: React.FC<LauncherStageProps> = ({
  games,
  themeId,
  selectedIndex,
  inspectRotation,
  paused = false,
  onInspectChange,
  onSelectIndex,
  onResetInspect,
}) => {
  const isSoftwareGl = useMemo(() => detectSoftwareWebGL(), []);
  const [contextLost, setContextLost] = useState(false);

  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['ps5-white-gold'];

  if (contextLost) {
    return (
      <div className="w-full h-full flex items-center justify-center px-8">
        <div className="max-w-md text-center space-y-2">
          <p className="text-lg font-medium text-slate-200">
            3D Showcase Paused
          </p>
          <p className="text-sm text-slate-400">
            Restoring graphics context automatically.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-full relative">
      <Canvas
        frameloop={paused ? 'demand' : 'always'}
        shadows={!isSoftwareGl}
        dpr={isSoftwareGl ? 1 : [1, 2]}
        camera={{ position: [0, 0.18, 6.25], fov: 34, near: 0.1, far: 50 }}
        gl={{
          antialias: !isSoftwareGl,
          alpha: true,
          powerPreference: 'high-performance',
        }}
        onCreated={({ gl }) => {
          gl.outputColorSpace = THREE.SRGBColorSpace;
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.1;

          const dom = gl.domElement;
          dom.addEventListener('webglcontextlost', (e) => {
            e.preventDefault();
            setContextLost(true);
          });
          dom.addEventListener('webglcontextrestored', () => {
            setContextLost(false);
          });
        }}
      >
        <StudioEnvironment />
        <CameraRig />

        <hemisphereLight args={['#E2E8F0', '#090D16', 0.7]} />

        <directionalLight
          position={[4.2, 5.2, 5.0]}
          intensity={1.55}
          color="#FFF7ED"
          castShadow={!isSoftwareGl}
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
          shadow-bias={-0.0005}
          shadow-normalBias={0.02}
        />

        <directionalLight position={[-5.0, 2.0, 3.6]} intensity={0.9} color="#93C5FD" />

        <pointLight
          position={[-2.0, 1.4, -2.2]}
          intensity={4.0}
          distance={12}
          color={theme.accentHex}
        />

        <group position={[0, 0.28, 0]}>
          {games.map((game, idx) => (
            <GameBox3D
              key={game.id}
              game={game}
              themeId={themeId}
              index={idx}
              selectedIndex={selectedIndex}
              isSelected={idx === selectedIndex}
              isSoftwareGl={isSoftwareGl}
              inspectRotation={idx === selectedIndex ? inspectRotation : { x: 0, y: 0 }}
              onInspectChange={onInspectChange}
              onSelect={() => onSelectIndex(idx)}
              onResetInspect={onResetInspect}
            />
          ))}
        </group>
      </Canvas>
    </div>
  );
};
