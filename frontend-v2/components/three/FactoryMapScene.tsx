"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export interface CameraPoint {
  id: string;
  /** Plane-local coordinates in meters, floor-plan pixels mapped to PLANE_WIDTH/HEIGHT below. */
  x: number;
  z: number;
}

interface FactoryMapSceneProps {
  points: CameraPoint[];
  onPlacePoint: (point: { x: number; z: number }) => void;
}

// The floor plan image's aspect ratio, baked in from the source drawing
// (public/factory-map/srt-layout.png is 2400x1705) — the plane is sized to
// match so the texture isn't stretched. PLANE_WIDTH is an arbitrary "meters"
// scale for the scene, not the real building's actual footprint (this is a
// simple visual placement tool, not a surveyed floor plan).
const IMAGE_ASPECT = 2400 / 1705;
const PLANE_WIDTH = 24;
const PLANE_DEPTH = PLANE_WIDTH / IMAGE_ASPECT;
const MARKER_COLOR = 0x6d28d9; // --color-primary (tianyan)

// public/factory-map/srt-layout.png is the real CAD site-layout PDF,
// rendered to a PNG with the white page background made transparent (see
// the workspace scratchpad this session used) so it reads as line art
// floating over the scene's dark ground, not a white card. Two earlier
// approaches were tried and reverted — a Blender-extruded 3D massing model
// (hand-traced footprints looked right but the user judged it still didn't
// match the real layout; an attempt to trace footprints automatically via
// OpenCV contour detection fragmented each hall into its internal rooms,
// which was worse, not better) — see plan.md Phase 14 for the full history.
// This flat, accurate plan is the version the user asked to keep.
const PLAN_URL = "/factory-map/srt-layout.png";

/**
 * Simple 3D camera-placement tool: the factory floor plan as a textured
 * ground plane, orbit/pan/zoom camera, click-to-drop a camera marker via
 * raycasting. Marker *state* lives in the parent (FactoryMappingPage) —
 * this component only renders Three.js and reports clicks up, so the
 * placed-cameras list (React, not 3D text) stays the source of truth.
 */
export function FactoryMapScene({ points, onPlacePoint }: FactoryMapSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Points/callback are read from refs inside the click handler so the
  // effect's dependency array can stay `[]` — re-running the whole Three.js
  // setup (scene/renderer/controls) on every marker add would be wasteful
  // and would fight OrbitControls' own internal state. Written in an
  // effect, never during render — mutating a ref's `.current` synchronously
  // in the render body is unsafe (react-hooks/refs); an effect runs after
  // commit, which is still in time for the next user-driven click.
  const pointsRef = useRef(points);
  const onPlacePointRef = useRef(onPlacePoint);
  useEffect(() => {
    pointsRef.current = points;
    onPlacePointRef.current = onPlacePoint;
  }, [points, onPlacePoint]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
    camera.position.set(0, 18, 16);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 0);
    controls.maxPolarAngle = Math.PI / 2 - 0.02; // stop just short of edge-on
    controls.minDistance = 4;
    controls.maxDistance = 40;
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.update();

    // ── Floor plan ground plane ──
    const textureLoader = new THREE.TextureLoader();
    const floorTexture = textureLoader.load(PLAN_URL);
    floorTexture.colorSpace = THREE.SRGBColorSpace;
    const floorGeometry = new THREE.PlaneGeometry(PLANE_WIDTH, PLANE_DEPTH);
    // Unlit on purpose: this is a flat technical drawing, not a lit
    // surface — a lit material's directional-light falloff would wash out
    // the fine linework unevenly across the plan. MeshBasicMaterial shows
    // the texture (transparency included) at full, even fidelity.
    const floorMaterial = new THREE.MeshBasicMaterial({
      map: floorTexture,
      transparent: true,
      side: THREE.FrontSide,
    });
    const floor = new THREE.Mesh(floorGeometry, floorMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.name = "floor-plan";
    scene.add(floor);

    // Subtle boundary so the plan's edge reads clearly against the page background.
    const border = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-PLANE_WIDTH / 2, 0.01, -PLANE_DEPTH / 2),
        new THREE.Vector3(PLANE_WIDTH / 2, 0.01, -PLANE_DEPTH / 2),
        new THREE.Vector3(PLANE_WIDTH / 2, 0.01, PLANE_DEPTH / 2),
        new THREE.Vector3(-PLANE_WIDTH / 2, 0.01, PLANE_DEPTH / 2),
      ]),
      new THREE.LineBasicMaterial({ color: 0x334155 })
    );
    scene.add(border);

    // ── Camera markers group — rebuilt from `points` on every change ──
    const markersGroup = new THREE.Group();
    scene.add(markersGroup);

    // A small glossy map-pin — head + tapered tip touching the ground —
    // reads clearly at a glance without dominating the floor plan the way
    // a literal camera-body shape did at this scale.
    const PIN_HEAD_R = 0.11;
    const PIN_TIP_H = 0.16;
    const pinMaterial = new THREE.MeshStandardMaterial({
      color: MARKER_COLOR,
      emissive: MARKER_COLOR,
      emissiveIntensity: 0.5,
      roughness: 0.25,
      metalness: 0.1,
    });
    const glowMaterial = new THREE.MeshBasicMaterial({
      color: MARKER_COLOR,
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    // Shared geometry/material across every marker instance — syncMarkers()
    // rebuilds the marker list on every add/remove, so per-marker geometry
    // would otherwise be created and orphaned (never disposed) repeatedly.
    const headGeometry = new THREE.SphereGeometry(PIN_HEAD_R, 20, 16);
    const tipGeometry = new THREE.ConeGeometry(PIN_HEAD_R * 0.85, PIN_TIP_H, 20);
    const glowGeometry = new THREE.CircleGeometry(0.22, 24);

    function buildMarker(): THREE.Group {
      const group = new THREE.Group();

      const head = new THREE.Mesh(headGeometry, pinMaterial);
      head.position.y = PIN_TIP_H + PIN_HEAD_R * 0.5;

      const tip = new THREE.Mesh(tipGeometry, pinMaterial);
      tip.position.y = PIN_TIP_H / 2;

      // Soft glow disc flat on the ground, marking exactly where the pin lands.
      const glow = new THREE.Mesh(glowGeometry, glowMaterial);
      glow.rotation.x = -Math.PI / 2;
      glow.position.y = 0.005;

      group.add(glow, tip, head);
      return group;
    }

    // Markers still benefit from real lighting (they're small 3D objects,
    // not a flat drawing) so they read as solid shapes, not silhouettes.
    scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 0.6);
    sun.position.set(5, 5, 5);
    scene.add(sun);

    function syncMarkers() {
      markersGroup.clear();
      for (const point of pointsRef.current) {
        const marker = buildMarker();
        marker.position.x = point.x;
        marker.position.z = point.z;
        markersGroup.add(marker);
      }
    }
    syncMarkers();

    // ── Click-to-place (distinguishing a click from an orbit drag) ──
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos: { x: number; y: number } | null = null;

    const toPointer = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const handlePointerDown = (event: PointerEvent) => {
      pointerDownPos = { x: event.clientX, y: event.clientY };
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (!pointerDownPos) return;
      const dx = event.clientX - pointerDownPos.x;
      const dy = event.clientY - pointerDownPos.y;
      pointerDownPos = null;
      // A real drag (orbit/pan) moves the pointer noticeably — only treat a
      // near-stationary press+release as an intentional placement click.
      if (Math.hypot(dx, dy) > 6) return;

      toPointer(event);
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObject(floor, false)[0];
      if (hit) {
        onPlacePointRef.current({ x: hit.point.x, z: hit.point.z });
      }
    };

    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    renderer.domElement.addEventListener("pointerup", handlePointerUp);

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

    let frameId = 0;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      // Cheap re-sync instead of a full effect re-run on every points change
      // (see the comment on pointsRef above) — rebuilding a handful of
      // low-poly marker groups per frame is negligible.
      if (markersGroup.children.length !== pointsRef.current.length) {
        syncMarkers();
      }
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
      renderer.domElement.removeEventListener("pointerup", handlePointerUp);
      controls.dispose();
      floorGeometry.dispose();
      floorMaterial.dispose();
      floorTexture.dispose();
      headGeometry.dispose();
      tipGeometry.dispose();
      glowGeometry.dispose();
      pinMaterial.dispose();
      glowMaterial.dispose();
      renderer.dispose();
      container.removeChild(renderer.domElement);
    };
  }, []);

  return <div ref={containerRef} className="h-full w-full" />;
}
