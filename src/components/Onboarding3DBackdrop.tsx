import React, { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

interface Onboarding3DBackdropProps {
  mode: 'splash' | 'profile' | 'platform';
  accentColor: string;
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

function StudioEnv() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const target = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = target.texture;
    pmrem.dispose();
    return () => {
      scene.environment = null;
      target.dispose();
    };
  }, [gl, scene]);
  return null;
}

function SceneSculpture({
  mode,
  accentColor,
  isSoftwareGl,
}: {
  mode: 'splash' | 'profile' | 'platform';
  accentColor: string;
  isSoftwareGl: boolean;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const accentCol = useMemo(() => new THREE.Color(accentColor), [accentColor]);

  const geometries = useMemo(() => {
    const monolith = new RoundedBoxGeometry(1.5, 2.15, 0.24, 4, 0.06);
    const outerGlass = new RoundedBoxGeometry(1.58, 2.24, 0.3, 4, 0.07);
    const ring = new THREE.TorusGeometry(1.75, 0.025, 24, 96);
    const satellite = new RoundedBoxGeometry(0.45, 0.62, 0.09, 3, 0.03);
    return { monolith, outerGlass, ring, satellite };
  }, []);

  useEffect(() => {
    return () => {
      Object.values(geometries).forEach((g) => g.dispose());
    };
  }, [geometries]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const group = groupRef.current;
    if (group) {
      const targetX = mode === 'profile' ? -1.85 : 0;
      const targetY = mode === 'splash' ? 0.15 : 0;
      group.position.x = THREE.MathUtils.damp(group.position.x, targetX, 4.5, dt);
      group.position.y = THREE.MathUtils.damp(
        group.position.y,
        targetY + Math.sin(t * 0.9) * 0.06,
        4.5,
        dt,
      );
      group.rotation.y = THREE.MathUtils.damp(
        group.rotation.y,
        mode === 'profile' ? 0.42 + Math.sin(t * 0.45) * 0.14 : t * 0.22,
        4.0,
        dt,
      );
      group.rotation.x = THREE.MathUtils.damp(
        group.rotation.x,
        mode === 'platform' ? 0.18 : 0.06,
        4.0,
        dt,
      );
    }

    if (ringRef.current) {
      ringRef.current.rotation.z = t * 0.15;
      ringRef.current.rotation.x = Math.PI / 2.4 + Math.sin(t * 0.4) * 0.08;
    }
  });

  return (
    <group ref={groupRef}>
      {/* Core obsidian slab */}
      <mesh geometry={geometries.monolith}>
        <meshStandardMaterial
          color="#0D1322"
          roughness={0.28}
          metalness={0.65}
        />
      </mesh>

      {/* Translucent clear glass jacket */}
      <mesh geometry={geometries.outerGlass} renderOrder={2}>
        <meshPhysicalMaterial
          color={accentCol}
          roughness={0.12}
          metalness={0.05}
          clearcoat={1.0}
          clearcoatRoughness={0.08}
          transparent
          opacity={isSoftwareGl ? 0.24 : 0.18}
          depthWrite={false}
        />
      </mesh>

      {/* Orbiting metallic halo ring */}
      <mesh ref={ringRef} geometry={geometries.ring}>
        <meshStandardMaterial
          color={accentCol}
          emissive={accentCol}
          emissiveIntensity={0.45}
          roughness={0.2}
          metalness={0.85}
        />
      </mesh>

      {/* Side floating console cards for platform scene */}
      {mode === 'platform' && (
        <>
          <mesh
            geometry={geometries.satellite}
            position={[-2.4, 0.3, -0.6]}
            rotation={[0, 0.35, 0]}
          >
            <meshStandardMaterial color="#1E293B" roughness={0.3} metalness={0.5} />
          </mesh>
          <mesh
            geometry={geometries.satellite}
            position={[2.4, -0.2, -0.6]}
            rotation={[0, -0.35, 0]}
          >
            <meshStandardMaterial color="#1E293B" roughness={0.3} metalness={0.5} />
          </mesh>
        </>
      )}
    </group>
  );
}

export const Onboarding3DBackdrop: React.FC<Onboarding3DBackdropProps> = ({
  mode,
  accentColor,
}) => {
  const isSoftwareGl = useMemo(() => detectSoftwareWebGL(), []);

  return (
    <div className="pointer-events-none absolute inset-0 z-0">
      <Canvas
        dpr={isSoftwareGl ? 1 : [1, 1.5]}
        camera={{ position: [0, 0, 5.8], fov: 38, near: 0.1, far: 40 }}
        gl={{
          antialias: !isSoftwareGl,
          alpha: true,
          powerPreference: 'high-performance',
        }}
        onCreated={({ gl }) => {
          gl.outputColorSpace = THREE.SRGBColorSpace;
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.1;
        }}
      >
        <StudioEnv />
        <hemisphereLight args={['#CBD5E1', '#070A12', 0.6]} />
        <directionalLight position={[4, 5, 4]} intensity={1.4} color="#FFF7ED" />
        <directionalLight position={[-4, -2, 3]} intensity={0.9} color="#60A5FA" />
        <pointLight position={[0, 1.5, 2]} intensity={3.2} distance={10} color={accentColor} />
        <SceneSculpture
          mode={mode}
          accentColor={accentColor}
          isSoftwareGl={isSoftwareGl}
        />
      </Canvas>
    </div>
  );
};
