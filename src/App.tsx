/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { motion, AnimatePresence } from 'motion/react';
import { MousePointer2, Droplets, Trash2, Info, Volume2, VolumeX } from 'lucide-react';

// --- Constants ---
const PARTICLE_COUNT = 8000;
const RADIUS_OUTER = 2.5;
const RADIUS_INNER = 1.0;
const REGEN_RATE_BASE = 0.01; 
const MOUSE_INFLUENCE_RADIUS = 2.5;
const DRONE_ATTRACTION_STRENGTH = 0.5;
const DRONE_DURATION = 2000;

// --- Types ---
interface Particle {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  target: THREE.Vector3;
  isRemoved: boolean;
  opacity: number;
}

// --- Audio Utility (Procedural) ---
class SoundManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private isMuted: boolean = true;

  init() {
    if (this.ctx) return;
    this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    this.masterGain = this.ctx.createGain();
    this.masterGain.connect(this.ctx.destination);
    this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0);
    this.playAmbient();
  }

  private playAmbient() {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(40, this.ctx.currentTime);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(200, this.ctx.currentTime);
    gain.gain.setValueAtTime(0.05, this.ctx.currentTime);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start();
  }

  playZap() {
    if (!this.ctx || !this.masterGain || this.isMuted) return;
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    
    osc.type = 'sine';
    osc2.type = 'sine';
    
    // Crystalline "ping"
    osc.frequency.setValueAtTime(1200, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(600, this.ctx.currentTime + 0.15);
    
    osc2.frequency.setValueAtTime(2400, this.ctx.currentTime);
    osc2.frequency.exponentialRampToValueAtTime(1200, this.ctx.currentTime + 0.1);

    gain.gain.setValueAtTime(0.08, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.2);
    
    osc.connect(gain);
    osc2.connect(gain);
    gain.connect(this.masterGain);
    
    osc.start();
    osc2.start();
    osc.stop(this.ctx.currentTime + 0.2);
    osc2.stop(this.ctx.currentTime + 0.2);
  }

  playSwoosh() {
    if (!this.ctx || !this.masterGain || this.isMuted) return;
    const bufferSize = this.ctx.sampleRate * 0.2;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Brown noise-ish for softer water feel
    let lastOut = 0.0;
    for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + (0.02 * white)) / 1.02;
        lastOut = data[i];
        data[i] *= 3.5; // Rescale
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(400, this.ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(100, this.ctx.currentTime + 0.2);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.05, this.ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.2);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start();
  }

  setMute(mute: boolean) {
    this.isMuted = mute;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(mute ? 0 : 0.3, this.ctx.currentTime, 0.1);
    }
  }
}

const soundManager = new SoundManager();

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [cleanedCount, setCleanedCount] = useState(0);
  const [showInfo, setShowInfo] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [ripples, setRipples] = useState<{ id: number; x: number; y: number }[]>([]);
  const [isRegenerating, setIsRegenerating] = useState(false);
  
  // Refs for animation loop and interaction
  const particlesRef = useRef<Particle[]>([]);
  const pointsRef = useRef<THREE.Points | null>(null);
  const mousePos = useRef(new THREE.Vector2(-10, -10));
  const dronesRef = useRef<{ pos: THREE.Vector2; startTime: number }[]>([]);
  const regenTimer = useRef<number | null>(null);

  // Initialize particles in the shape of an '8'
  const initParticles = useCallback(() => {
    const particles: Particle[] = [];
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      // Create figure-eight shape using two circles
      const isTop = Math.random() > 0.5;
      const angle = Math.random() * Math.PI * 2;
      const radius = RADIUS_INNER + Math.random() * (RADIUS_OUTER - RADIUS_INNER);
      
      const x = Math.cos(angle) * (radius * (0.8 + Math.random() * 0.4));
      const y = Math.sin(angle) * (radius * (0.8 + Math.random() * 0.4)) + (isTop ? 2 : -2);
      const z = (Math.random() - 0.5) * 0.5;

      const pos = new THREE.Vector3(x, y, z);
      particles.push({
        position: pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, 0)),
        velocity: new THREE.Vector3(0, 0, 0),
        target: pos,
        isRemoved: false,
        opacity: 1
      });
    }
    return particles;
  }, []);

  // Threshold logic for regeneration
  useEffect(() => {
    const activeCount = particlesRef.current.filter(p => !p.isRemoved).length;
    if (activeCount < PARTICLE_COUNT * 0.5 && !isRegenerating) {
      setIsRegenerating(true);
      if (regenTimer.current) window.clearTimeout(regenTimer.current);
      regenTimer.current = window.setTimeout(() => {
        setIsRegenerating(false);
      }, 6000);
    }
  }, [cleanedCount]);

  useEffect(() => {
    if (!containerRef.current || !canvasRef.current) return;

    // --- Scene Setup ---
    const width = containerRef.current.clientWidth;
    const height = containerRef.current.clientHeight;
    
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(75, width / height, 0.1, 1000);
    camera.position.z = 8;

    const renderer = new THREE.WebGLRenderer({
      canvas: canvasRef.current,
      alpha: true,
      antialias: true
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    // --- Particle Setup ---
    const particles = initParticles();
    particlesRef.current = particles;

    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(PARTICLE_COUNT * 3);
    const colors = new Float32Array(PARTICLE_COUNT * 3);
    const sizes = new Float32Array(PARTICLE_COUNT);

    const baseColor = new THREE.Color('#00f2ff'); // Electric Cyan from theme
    const secondaryColor = new THREE.Color('#ffffff'); // Pure White accent

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      positions[i * 3] = particles[i].position.x;
      positions[i * 3 + 1] = particles[i].position.y;
      positions[i * 3 + 2] = particles[i].position.z;
      
      const color = baseColor.clone().lerp(secondaryColor, Math.random() * 0.3);
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;

      sizes[i] = Math.random() * 0.15 + 0.05;
    }

    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));

    const material = new THREE.PointsMaterial({
      size: 0.12,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true
    });

    const points = new THREE.Points(geometry, material);
    scene.add(points);
    pointsRef.current = points;

    // --- Background Light Rays/Bubbles ---
    const bgGroup = new THREE.Group();
    scene.add(bgGroup);

    // Light rays matching theme cyan
    const rayGeom = new THREE.PlaneGeometry(0.2, 20);
    const rayMat = new THREE.MeshBasicMaterial({
      color: 0x00f2ff,
      transparent: true,
      opacity: 0.05,
      side: THREE.DoubleSide
    });
    for (let i = 0; i < 15; i++) {
      const ray = new THREE.Mesh(rayGeom, rayMat);
      ray.position.set((Math.random() - 0.5) * 20, (Math.random() - 0.5) * 10, -5);
      ray.rotation.z = (Math.random() - 0.5) * 0.5;
      bgGroup.add(ray);
    }

    // --- Resize Handler ---
    const handleResize = () => {
      if (!containerRef.current) return;
      const w = containerRef.current.clientWidth;
      const h = containerRef.current.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    // --- Interaction Handlers ---
    const onPointerMove = (e: PointerEvent) => {
      const x = (e.clientX / window.innerWidth) * 2 - 1;
      const y = -(e.clientY / window.innerHeight) * 2 + 1;
      
      // Convert to world coordinates at z=0 (rough approximation)
      const vector = new THREE.Vector3(x, y, 0.5);
      vector.unproject(camera);
      const dir = vector.sub(camera.position).normalize();
      const distance = -camera.position.z / dir.z;
      const pos = camera.position.clone().add(dir.multiplyScalar(distance));
      
      const oldX = mousePos.current.x;
      mousePos.current.set(pos.x, pos.y);
      
      // Play ripple sound if movement is fast enough
      if (Math.abs(oldX - pos.x) > 0.4) {
        soundManager.playSwoosh();
      }
    };

    const onClick = (e: PointerEvent) => {
      const x = (e.clientX / window.innerWidth) * 2 - 1;
      const y = -(e.clientY / window.innerHeight) * 2 + 1;
      
      const vector = new THREE.Vector3(x, y, 0.5);
      vector.unproject(camera);
      const dir = vector.sub(camera.position).normalize();
      const distance = -camera.position.z / dir.z;
      const pos = camera.position.clone().add(dir.multiplyScalar(distance));
      
      dronesRef.current.push({
        pos: new THREE.Vector2(pos.x, pos.y),
        startTime: Date.now()
      });

      // Add a visual ripple in the React layer
      setRipples(prev => [...prev, { id: Date.now(), x: e.clientX, y: e.clientY }]);
      soundManager.playZap();
      
      // Cap drones
      if (dronesRef.current.length > 5) dronesRef.current.shift();
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('click', onClick);

    // --- Animation Loop ---
    const clock = new THREE.Clock();
    let frameId: number;

    const animate = () => {
      frameId = requestAnimationFrame(animate);
      const delta = clock.getDelta();
      const time = clock.getElapsedTime();

      const positions = geometry.attributes.position.array as Float32Array;
      const sizes = geometry.attributes.size.array as Float32Array;
      const now = Date.now();

      // Update Drones (Cleanup logic)
      dronesRef.current = dronesRef.current.filter(d => now - d.startTime < DRONE_DURATION);

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const p = particlesRef.current[i];
        
        if (p.isRemoved) {
          // Dynamic regeneration based on state
          const regenRate = isRegenerating ? REGEN_RATE_BASE * 8 : REGEN_RATE_BASE;
          if (Math.random() < regenRate) {
            p.isRemoved = false;
            p.opacity = 1;
            sizes[i] = Math.random() * 0.15 + 0.05;
            p.position.copy(p.target).add(new THREE.Vector3((Math.random() - 0.5) * 5, (Math.random() - 0.5) * 5, 0));
          }
          positions[i * 3 + 1] = -20; 
          continue;
        }

        // Return to shape force (Spring-like)
        const diff = p.target.clone().sub(p.position);
        p.velocity.add(diff.multiplyScalar(0.02 * (1 + Math.sin(time * 0.5 + i * 0.01) * 0.5)));

        // Fluid drifting / Ambient motion
        p.velocity.x += Math.sin(time + p.position.y * 0.5) * 0.003;
        p.velocity.y += Math.cos(time + p.position.x * 0.5) * 0.003;

        // Mouse influence (Pushing)
        const distToMouse = p.position.distanceTo(new THREE.Vector3(mousePos.current.x, mousePos.current.y, 0));
        if (distToMouse < MOUSE_INFLUENCE_RADIUS) {
          const pushDir = p.position.clone().sub(new THREE.Vector3(mousePos.current.x, mousePos.current.y, 0)).normalize();
          const force = (1 - distToMouse / MOUSE_INFLUENCE_RADIUS) * 0.2;
          p.velocity.add(pushDir.multiplyScalar(force));
        }

        // Drone influence (Attraction + Removal)
        for (const drone of dronesRef.current) {
          const distToDrone = p.position.distanceTo(new THREE.Vector3(drone.pos.x, drone.pos.y, 0));
          if (distToDrone < 2.0) {
            const pullDir = new THREE.Vector3(drone.pos.x, drone.pos.y, 0).sub(p.position).normalize();
            const pullForce = (1 - distToDrone / 2.0) * DRONE_ATTRACTION_STRENGTH;
            p.velocity.add(pullDir.multiplyScalar(pullForce));
            
            // Satisfying shrink animation before removal
            if (distToDrone < 0.6) {
              sizes[i] *= 0.9;
              if (sizes[i] < 0.01) {
                p.isRemoved = true;
                setCleanedCount(prev => prev + 1);
              }
            }
          }
        }

        // Apply velocity
        p.velocity.multiplyScalar(0.94); // Damping
        p.position.add(p.velocity);

        positions[i * 3] = p.position.x;
        positions[i * 3 + 1] = p.position.y;
        positions[i * 3 + 2] = p.position.z;
      }

      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.size.needsUpdate = true;
      
      // Animate light rays
      bgGroup.children.forEach((ray, i) => {
        ray.position.x += Math.sin(time * 0.5 + i) * 0.002;
        (ray as THREE.Mesh).material.opacity = 0.02 + Math.sin(time + i) * 0.02;
      });

      renderer.render(scene, camera);
    };

    animate();

    // Cleanup
    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('click', onClick);
      geometry.dispose();
      material.dispose();
      renderer.dispose();
    };
  }, [initParticles, isRegenerating]);

  const toggleMute = () => {
    const newMute = !isMuted;
    setIsMuted(newMute);
    soundManager.init();
    soundManager.setMute(newMute);
  };

  return (
    <div 
      ref={containerRef} 
      className="relative w-full h-screen overflow-hidden bg-[#020617] selection:bg-none"
      id="app-container"
    >
      {/* Background radial gradient mask */}
      <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_50%_40%,_#004e92_0%,_#001220_100%)] opacity-40" />
      <div className="absolute inset-0 pointer-events-none bg-[linear-gradient(135deg,_rgba(255,255,255,0.05)_0%,_transparent_40%,_transparent_60%,_rgba(0,242,255,0.05)_100%)]" />

      <canvas ref={canvasRef} className="block w-full h-full cursor-none z-10 relative" id="experience-canvas" />
      
      <AnimatePresence>
        {isRegenerating && (
          <motion.div
            initial={{ opacity: 0, y: -50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -50 }}
            className="absolute top-44 left-0 w-full flex justify-center pointer-events-none z-50"
          >
            <div className="bg-[#00f2ff]/10 border border-[#00f2ff]/30 text-[#00f2ff] px-6 py-2 rounded-full backdrop-blur-md flex items-center gap-3 shadow-[0_0_20px_rgba(0,242,255,0.2)]">
              <div className="w-2 h-2 bg-[#00f2ff] rounded-full animate-ping" />
              <span className="text-[10px] font-bold uppercase tracking-[0.3em]">Quantum Regeneration Active</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Interactive Ripples */}
      <AnimatePresence>
        {ripples.map(ripple => (
          <motion.div
            key={ripple.id}
            initial={{ scale: 0, opacity: 0.8 }}
            animate={{ scale: 4, opacity: 0 }}
            exit={{ opacity: 0 }}
            onAnimationComplete={() => setRipples(prev => prev.filter(r => r.id !== ripple.id))}
            className="fixed pointer-events-none w-32 h-32 -ml-16 -mt-16 rounded-full border-2 border-cyan-400/40 z-40 bg-cyan-400/5 backdrop-blur-sm"
            style={{ left: ripple.x, top: ripple.y }}
          />
        ))}
      </AnimatePresence>

      {/* Hero UI Overlay: Top Section */}
      <div className="absolute top-0 left-0 w-full p-10 pointer-events-none flex justify-between items-start z-50">
        <motion.div 
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          className="flex flex-col"
        >
          <span className="text-[12px] uppercase tracking-[0.4em] text-[#00f2ff]/80 font-bold mb-2">
            Project Deep-Eight
          </span>
          <h1 className="text-2xl md:text-3xl font-extralight text-white tracking-widest leading-tight">
            Oceanic Microplastic <br/>
            <span className="font-bold">Concentration Index</span>
          </h1>
        </motion.div>

        <motion.div 
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-[#00f2ff]/10 backdrop-blur-xl border border-[#00f2ff]/30 rounded-xl p-6 flex flex-col items-center gap-1 shadow-[0_0_40px_rgba(0,242,255,0.05)] pointer-events-auto"
        >
          <span className="text-[10px] text-[#00f2ff] uppercase tracking-[0.2em] font-bold mb-1">
            Microplastics Cleaned
          </span>
          <div className="text-5xl md:text-6xl font-extrabold text-white font-mono tabular-nums leading-none">
            {cleanedCount.toLocaleString()}
          </div>
        </motion.div>
      </div>

      {/* Bottom Controls/Info */}
      <div className="absolute bottom-10 left-0 w-full px-10 flex justify-between items-end pointer-events-none z-50">
        <div className="flex flex-col gap-4 max-w-sm">
          <p className="text-white/60 text-[11px] leading-relaxed uppercase tracking-wider font-light">
            Interactive Simulation: Drag to create currents. Click to deploy cleanup nanobots. 
            Watch as the ecosystem regenerates the numeric signal 8.
          </p>
        </div>

        <div className="flex flex-col items-end gap-6">
          <div className="flex gap-4 items-center">
            <div className="w-12 h-[2px] bg-[#00f2ff]" />
            <p className="text-[10px] text-white/80 uppercase tracking-[0.2em] font-bold">
              System Status: {isRegenerating ? 'Repairing' : 'Optimal'}
            </p>
          </div>
          
          <div className="flex gap-3 pointer-events-auto">
            <button 
              onClick={toggleMute}
              className="w-10 h-10 rounded-full border border-white/20 flex items-center justify-center text-white/40 hover:text-[#00f2ff] hover:border-[#00f2ff] hover:bg-[#00f2ff]/10 transition-all active:scale-95 backdrop-blur-sm"
            >
              {isMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
            <button 
              onClick={() => setShowInfo(!showInfo)}
              className="w-10 h-10 rounded-full border border-white/20 flex items-center justify-center text-white/40 hover:text-[#00f2ff] hover:border-[#00f2ff] hover:bg-[#00f2ff]/10 transition-all active:scale-95 group backdrop-blur-sm"
            >
              <Info size={18} className="group-hover:rotate-12 transition-transform" />
            </button>
          </div>
        </div>
      </div>

      {/* Info Modal */}
      <AnimatePresence>
        {showInfo && (
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="absolute inset-x-0 bottom-24 mx-auto max-w-sm pointer-events-auto p-8 bg-[#020617]/90 backdrop-blur-2xl border border-[#00f2ff]/20 rounded-3xl shadow-[0_0_50px_rgba(0,242,255,0.1)] text-center z-[60]"
          >
            <h3 className="text-[#00f2ff] font-bold text-xl mb-4 tracking-tight">System Manual</h3>
            <ul className="text-white/70 text-xs space-y-4 text-left leading-relaxed">
              <li className="flex gap-4">
                <span className="bg-[#00f2ff]/20 text-[#00f2ff] w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-bold shrink-0 border border-[#00f2ff]/30">1</span>
                Interaction: Drag the viewport to initiate ocean currents and scatter microplastics.
              </li>
              <li className="flex gap-4">
                <span className="bg-[#00f2ff]/20 text-[#00f2ff] w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-bold shrink-0 border border-[#00f2ff]/30">2</span>
                Removal: Deploy cleanup nanobots via click/tap to polarize and collect particles.
              </li>
              <li className="flex gap-4">
                <span className="bg-[#00f2ff]/20 text-[#00f2ff] w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-bold shrink-0 border border-[#00f2ff]/30">3</span>
                Regen: Systems will automatically reform the figure-eight matrix from local matter.
              </li>
            </ul>
            <button 
              onClick={() => setShowInfo(false)}
              className="mt-8 w-full py-4 bg-[#00f2ff] hover:bg-cyan-300 text-[#020617] font-black rounded-xl transition-all uppercase text-[11px] tracking-widest shadow-[0_4px_20px_rgba(0,242,255,0.3)]"
            >
              Resume Operation
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Interactive Cursor Current visualizer (Small dot) */}
      <CursorDot />
    </div>
  );
}

function CursorDot() {
  // Simpler approach: native mouse listener for CSS dot
  const [pxPos, setPxPos] = useState({ x: -100, y: -100 });
  useEffect(() => {
    const handleMove = (e: MouseEvent) => {
      setPxPos({ x: e.clientX, y: e.clientY });
    };
    window.addEventListener('mousemove', handleMove);
    return () => window.removeEventListener('mousemove', handleMove);
  }, []);

  return (
    <div 
      className="fixed top-0 left-0 w-10 h-10 -ml-5 -mt-5 border border-[#00f2ff]/30 rounded-full pointer-events-none mix-blend-screen transition-transform duration-200 ease-out z-[100] flex items-center justify-center"
      style={{ transform: `translate3d(${pxPos.x}px, ${pxPos.y}px, 0)` }}
    >
      <div className="w-1.5 h-1.5 bg-[#00f2ff] rounded-full shadow-[0_0_15px_#00f2ff]" />
    </div>
  );
}
