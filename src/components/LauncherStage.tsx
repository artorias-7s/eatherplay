import React, { useEffect, useMemo, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { LauncherGame } from '../types/launcher';
import { GameBox3D } from './GameBox3D';

interface LauncherStageProps {
  games: LauncherGame[];
  selectedIndex: number;
  inspectRotation: { x: number; y: number };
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
    const targetX = pointer.x * 0.16;
    const targetY = 0.2 + pointer.y * 0.08;
    camera.position.x = THREE.MathUtils.damp(camera.position.x, targetX, 4.5, dt);
    camera.position.y = THREE.MathUtils.damp(camera.position.y, targetY, 4.5, dt);
    camera.lookAt(0, -0.14, 0.25);
  });

  return null;
}

export const LauncherStage: React.FC<LauncherStageProps> = ({
  games,
  selectedIndex,
  inspectRotation,
  onInspectChange,
  onSelectIndex,
  onResetInspect,
}) => {
  const isSoftwareGl = useMemo(() => detectSoftwareWebGL(), []);
  const [contextLost, setContextLost] = useState(false);

  const selectedGame = games[selectedIndex];
  const accentColor = selectedGame?.accentColor ?? '#3B82F6';

  if (contextLost) {
    return (
      <div className="w-full h-full flex items-center justify-center px-8">
        <div className="max-w-md text-center space-y-2">
          <p className="text-lg font-medium text-slate-200">
            3D Graphics Context Suspended
          </p>
          <p className="text-sm text-slate-400">
            Hardware acceleration paused. Restoring your game showcase automatically.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-full relative">
      <Canvas
        shadows={!isSoftwareGl}
        dpr={isSoftwareGl ? 1 : [1, 2]}
        camera={{ position: [0, 0.2, 6.2], fov: 36, near: 0.1, far: 50 }}
        gl={{
          antialias: !isSoftwareGl,
          alpha: true,
          powerPreference: 'high-performance',
        }}
        onCreated={({ gl }) => {
          gl.outputColorSpace = THREE.SRGBColorSpace;
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.12;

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

        {/* Three-point warm/cool studio lighting rig */}
        <hemisphereLight args={['#CBD5E1', '#090D16', 0.65]} />

        <directionalLight
          position={[4.5, 5.5, 5.2]}
          intensity={1.65}
          color="#FFF7ED"
          castShadow={!isSoftwareGl}
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
          shadow-bias={-0.0005}
          shadow-normalBias={0.02}
        />

        {/* Cool fill light from the left to catch the translucent plastic spine */}
        <directionalLight
          position={[-5.2, 2.0, 3.8]}
          intensity={0.95}
          color="#93C5FD"
        />

        {/* Dynamic accent rim light matched to selected game */}
        <pointLight
          position={[-2.2, 1.5, -2.5]}
          intensity={4.2}
          distance={12}
          color={accentColor}
        />

        {/* Subtle glossy dark showcase floor strip */}
        <mesh
          position={[0, -0.84, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
        >
          <planeGeometry args={[28, 12]} />
          <meshStandardMaterial
            color="#05070B"
            roughness={0.32}
            metalness={0.35}
            transparent
            opacity={0.42}
          />
        </mesh>

        {/* Horizontal 3D Carousel */}
        <group position={[0, 0.34, 0]}>
          {games.map((game, idx) => (
            <GameBox3D
              key={game.id}
              game={game}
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
