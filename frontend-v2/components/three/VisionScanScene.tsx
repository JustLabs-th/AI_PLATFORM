"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

/**
 * The Login hero's 3D piece: a subdivided icosahedron rendered as a point
 * cloud + faint wireframe, swept by a horizontal "inspection" plane — the
 * thing an object-detection model's scan pass actually looks like, not a
 * decorative particle field. Points light up purple as the scan crosses
 * them and fade back to a muted lavender tone once it passes.
 *
 * Colors are literal hex, not Tailwind/daisyUI classes — a WebGL shader
 * can't consume CSS, and the login page's hero panel (`bg-primary/5`) can
 * be either the light or dark theme depending on the toggle, so these are
 * picked to read against both: `SCAN_COLOR` is the brighter `#8b5cf6` step
 * of the purple ramp (visible as a mid-tone against near-white, and as a
 * bright pop against dark), `DIM_COLOR`/`EDGE_COLOR` are mid lavender-greys
 * for the same reason — light enough not to vanish on a dark ground, dark
 * enough to still read as "faint until scanned" on a light one.
 */
const SCAN_COLOR = new THREE.Color("#8b5cf6"); // --color-primary (tianyan-dark) / --color-secondary (tianyan)
const DIM_COLOR = new THREE.Color("#a996c2");
const EDGE_COLOR = new THREE.Color("#c9bcdd");

const VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uScanY;
  uniform vec3 uScanColor;
  uniform vec3 uDimColor;

  varying vec3 vColor;
  varying float vGlow;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    float dist = abs(worldPosition.y - uScanY);
    float glow = smoothstep(0.55, 0.0, dist);
    vGlow = glow;

    vColor = mix(uDimColor, uScanColor, glow);

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = (1.1 + glow * 4.5) * (24.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vGlow;

  void main() {
    // Round the point sprite instead of leaving it a square.
    vec2 centered = gl_PointCoord - vec2(0.5);
    float d = length(centered);
    if (d > 0.5) discard;

    float shape = smoothstep(0.5, 0.2, d);
    // Unscanned points stay faint (the object is barely there until the
    // scan reaches it); scanned points bloom to near-full opacity.
    float alpha = shape * mix(0.12, 1.0, vGlow);
    gl_FragColor = vec4(vColor, alpha);
  }
`;

export function VisionScanScene() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0, 6.5);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(renderer.domElement);

    // ── The inspected object: a subdivided icosahedron as a point cloud ──
    const coreGeometry = new THREE.IcosahedronGeometry(1.7, 3);
    const pointsMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uScanY: { value: 0 },
        uScanColor: { value: SCAN_COLOR },
        uDimColor: { value: DIM_COLOR },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      // Additive so overlapping points near the scan line bloom together
      // instead of muddying into a flat, opaque mass.
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(coreGeometry, pointsMaterial);

    // Faint static wireframe to ground the point cloud as a solid form.
    const edges = new THREE.EdgesGeometry(
      new THREE.IcosahedronGeometry(1.7, 1)
    );
    const wireframe = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({
        color: EDGE_COLOR,
        transparent: true,
        opacity: 0.5,
      })
    );

    const group = new THREE.Group();
    group.add(points, wireframe);
    group.rotation.x = 0.3;
    scene.add(group);

    // Thin torus ring standing in for the scan plane itself, riding uScanY.
    const scanRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.05, 0.008, 8, 64),
      new THREE.MeshBasicMaterial({
        color: SCAN_COLOR,
        transparent: true,
        opacity: 0.55,
      })
    );
    scanRing.rotation.x = Math.PI / 2;
    scene.add(scanRing);

    const resize = () => {
      const { clientWidth, clientHeight } = container;
      if (clientWidth === 0 || clientHeight === 0) return;
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(clientWidth, clientHeight);
    };
    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);

    // THREE.Clock is deprecated as of three r180+; Timer is its replacement
    // (needs an explicit .update() each frame before reading elapsed time).
    const timer = new THREE.Timer();
    let frameId = 0;
    const scanSpeed = prefersReducedMotion ? 0 : 1;
    const rotationSpeed = prefersReducedMotion ? 0 : 1;

    const animate = () => {
      frameId = requestAnimationFrame(animate);
      timer.update();
      const elapsed = timer.getElapsed();

      const scanY = Math.sin(elapsed * 0.6 * scanSpeed) * 2.1;
      pointsMaterial.uniforms.uScanY.value = scanY;
      scanRing.position.y = scanY;

      group.rotation.y = elapsed * 0.18 * rotationSpeed;

      renderer.render(scene, camera);
    };
    animate();

    const handleVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(frameId);
      } else {
        animate();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      cancelAnimationFrame(frameId);
      document.removeEventListener("visibilitychange", handleVisibility);
      resizeObserver.disconnect();
      coreGeometry.dispose();
      edges.dispose();
      pointsMaterial.dispose();
      wireframe.material.dispose();
      scanRing.geometry.dispose();
      scanRing.material.dispose();
      renderer.dispose();
      container.removeChild(renderer.domElement);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      role="presentation"
      aria-hidden="true"
      className="h-full w-full"
    />
  );
}
