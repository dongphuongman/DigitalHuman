import React, { useRef, useEffect, useState, useImperativeHandle, forwardRef } from 'react';

// Define the PIXI object on the window for TypeScript
declare global {
  interface Window {
    PIXI: any;
  }
}

export interface AvatarHandle {
  triggerGreeting: () => void;
}

interface AvatarProps {
  mouthShapeRef: React.MutableRefObject<{
    openness: number;
    width: number;
    volume: number;
  }>;
  modelUrl: string;
  stream?: MediaStream | null; // Added for HeyGen video stream
}

// --- HeyGen Video Renderer ---
const HeyGenVideoAvatar = forwardRef<AvatarHandle, { stream: MediaStream | null }>(({ stream }, ref) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [interactionAnim, setInteractionAnim] = useState(false);

  useImperativeHandle(ref, () => ({
    triggerGreeting: () => {
      setInteractionAnim(true);
      setTimeout(() => setInteractionAnim(false), 300);
    }
  }));

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
      videoRef.current.play().catch(e => console.error("Video play failed", e));
    }
  }, [stream]);

  const handleInteraction = () => {
    setInteractionAnim(true);
    setTimeout(() => setInteractionAnim(false), 300);
  };

  return (
    <div 
        className={`w-full h-full flex items-center justify-center bg-black rounded-3xl overflow-hidden cursor-pointer transition-transform duration-300 ${interactionAnim ? 'scale-105' : 'scale-100'}`}
        onClick={handleInteraction}
    >
        {stream ? (
             <video 
             ref={videoRef} 
             autoPlay 
             playsInline 
             className="w-full h-full object-cover pointer-events-none"
           />
        ) : (
            <div className="flex flex-col items-center text-gray-400 animate-pulse">
                <div className="w-12 h-12 border-4 border-t-blue-500 border-gray-600 rounded-full animate-spin mb-4"></div>
                <p>Connecting to HeyGen...</p>
            </div>
        )}
    </div>
  );
});

// --- Simulated Wav2Lip (WebGL Shader Engine) ---
const ImageAvatar = forwardRef<AvatarHandle, AvatarProps>(({ mouthShapeRef, modelUrl }, ref) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  
  // We use a ref to hold the PIXI app so we can destroy it properly
  const appRef = useRef<any>(null);
  const meshRef = useRef<any>(null);
  
  // Internal state for smoothing/interpolation and interaction
  const internalState = useRef({ openness: 0, width: 0, volume: 0, reaction: 0 });

  const triggerReaction = () => {
      // Set reaction energy to 1.0 (Max)
      internalState.current.reaction = 1.0;
  };

  useImperativeHandle(ref, () => ({
    triggerGreeting: () => {
      triggerReaction();
    }
  }));

  useEffect(() => {
    // Reset if model changes
    setIsLoaded(false);
    internalState.current = { openness: 0, width: 0, volume: 0, reaction: 0 };
    if (appRef.current) {
        // CRITICAL: Do NOT destroy textures/baseTextures here to preserve cache integrity
        appRef.current.destroy(true, { children: true, texture: false, baseTexture: false });
        appRef.current = null;
    }
  }, [modelUrl]);

  useEffect(() => {
    if (!canvasRef.current) return;
    if (!window.PIXI) return;

    // Safe settings for Shader Compilation
    if (window.PIXI.settings) {
        window.PIXI.settings.PRECISION_FRAGMENT = window.PIXI.PRECISION.MEDIUM;
    }
    
    // Initialize PIXI Application
    const app = new window.PIXI.Application({
        view: canvasRef.current,
        resizeTo: canvasRef.current.parentElement, // Resizes canvas to match parent div
        backgroundAlpha: 0,
        antialias: true,
        autoDensity: true,
        resolution: window.devicePixelRatio || 1,
    });
    appRef.current = app;

    // Robust Texture Loading Strategy
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = modelUrl;
    
    const texture = window.PIXI.Texture.from(img);

    const setupMesh = (loadedTexture: any) => {
        if (!appRef.current) return;
        if (!loadedTexture.valid) {
            console.error("Texture invalid after load");
            return;
        }

        setIsLoaded(true);

        // --- SHADER CONFIG ---
        // Reduced segments to prevent "Max If Statements" shader errors on some GPUs
        const segsW = 20; 
        const segsH = 24;
        
        const plane = new window.PIXI.SimplePlane(loadedTexture, segsW, segsH);
        
        // CRITICAL: Set the pivot to the center of the texture so it scales/rotates from the middle
        plane.pivot.set(loadedTexture.width / 2, loadedTexture.height / 2);

        // Function to maintain aspect ratio and center alignment
        const resizePlane = () => {
            const screenW = app.screen.width;
            const screenH = app.screen.height;
            const texW = loadedTexture.width;
            const texH = loadedTexture.height;
            
            // Calculate scale to fit within the container with some padding
            const scale = Math.min(screenW / texW, screenH / texH) * 0.85;
            
            plane.scale.set(scale);
            plane.position.set(screenW / 2, screenH / 2);
        };

        // Initial sizing
        resizePlane();
        
        // Listen for window/container resizes
        app.renderer.on('resize', resizePlane);

        app.stage.addChild(plane);
        meshRef.current = plane;

        // Store original vertex positions
        const buffer = plane.geometry.getBuffer('aVertexPosition');
        const originalPositions = Float32Array.from(buffer.data);

        // --- WAV2LIP SIMULATION LOOP ---
        app.ticker.add(() => {
            if (!mouthShapeRef.current) return;
            if (!meshRef.current || !meshRef.current.texture || !meshRef.current.texture.baseTexture) return;

            const target = mouthShapeRef.current;
            const current = internalState.current;

            // Smoothing Factors for Fluidity
            const SMOOTH_OPEN_ATTACK = 0.3; 
            const SMOOTH_OPEN_DECAY = 0.15; 
            const SMOOTH_WIDTH = 0.1; 
            const SMOOTH_VOLUME = 0.1;
            const REACTION_DECAY = 0.95; // Controls how fast the "nod/smile" fades

            // Apply Linear Interpolation (Lerp)
            current.openness += (target.openness - current.openness) * (target.openness > current.openness ? SMOOTH_OPEN_ATTACK : SMOOTH_OPEN_DECAY);
            current.width += (target.width - current.width) * SMOOTH_WIDTH;
            current.volume += (target.volume - current.volume) * SMOOTH_VOLUME;
            
            // Handle Reaction Physics (Click Interaction)
            current.reaction *= REACTION_DECAY;
            if (current.reaction < 0.01) current.reaction = 0;

            const { openness, width, volume, reaction } = current;
            const time = Date.now() / 1000;

            // Physics Constants - Increased amplitude for visibility
            const jawDropAmt = openness * 60.0; 
            // Mix normal speaking width with reaction width (Force smile on reaction)
            const effectiveWidth = Math.min(1.0, width + (reaction * 0.6));
            
            const lipSpreadAmt = (effectiveWidth - 0.2) * 15.0; 
            const breathAmt = Math.sin(time * 2.0) * 1.5;
            const headBob = Math.sin(time * 12.0) * (volume * 5.0); 
            
            // Reaction Nod: Sine wave that plays once based on reaction magnitude
            const reactionNod = Math.sin(reaction * Math.PI) * 15.0; 

            const positions = buffer.data;
            const textureWidth = loadedTexture.width || 1;
            const textureHeight = loadedTexture.height || 1;
            
            for (let i = 0; i < positions.length; i += 2) {
                const x = originalPositions[i];
                const y = originalPositions[i + 1];
                
                // Normalize coordinates (0..1) relative to texture
                const u = x / textureWidth;
                const v = y / textureHeight;

                let offX = 0;
                let offY = 0;

                // --- ANATOMY MAPPING ---
                // Global Head Bob/Breath + Reaction Nod
                offY += breathAmt + headBob + reactionNod;

                // Jaw Movement (Weighted)
                if (v > 0.5) {
                    const jawWeight = Math.pow((v - 0.5) / 0.5, 2);
                    offY += jawDropAmt * jawWeight;
                }

                // Lip Shaping (Wav2Lip style)
                const lipLine = 0.62;
                const distToLip = Math.abs(v - lipLine);
                
                if (distToLip < 0.15) {
                    // Horizontal Stretch (Smile/Pucker)
                    const distFromCenter = u - 0.5;
                    offX += distFromCenter * lipSpreadAmt * (1.0 - distToLip * 5.0);

                    // Vertical Lip Roll (Pucker effect)
                    // Disable pucker if reacting (we want a smile)
                    if (effectiveWidth < 0.3) {
                         const sign = v > lipLine ? -1 : 1;
                         offY += sign * (1.0 - effectiveWidth) * 2.0 * (1.0 - distToLip*5);
                    }
                }
                
                // Upper Lip Stability
                if (v < lipLine && v > 0.5) {
                     const jawWeight = Math.pow((v - 0.5) / 0.5, 2);
                     offY -= (jawDropAmt * jawWeight) * 0.9; 
                }

                positions[i] = x + offX;
                positions[i + 1] = y + offY;
            }
            
            buffer.update();
        });
    };

    if (texture.baseTexture.valid) {
        setupMesh(texture);
    } else {
        texture.baseTexture.once('loaded', () => setupMesh(texture));
        texture.baseTexture.once('error', (e: any) => console.error("Failed to load texture:", e));
    }

    return () => {
       if (appRef.current) {
           appRef.current.destroy(true, { children: true, texture: false, baseTexture: false });
           appRef.current = null;
       }
    };
  }, [modelUrl]);

  return (
    <div className="w-full h-full flex items-center justify-center cursor-pointer group" onClick={triggerReaction}>
       <canvas 
         ref={canvasRef} 
         className="w-full h-full block shadow-2xl rounded-xl transition-transform duration-200 group-active:scale-95" 
       />
    </div>
  );
});

const Avatar = forwardRef<AvatarHandle, AvatarProps>((props, ref) => {
  const isHeyGen = props.modelUrl.startsWith('heygen') || props.modelUrl === 'custom_heygen';

  if (isHeyGen) {
    return <HeyGenVideoAvatar ref={ref} stream={props.stream || null} />;
  }
  
  // Default to ImageAvatar for all non-HeyGen models
  return <ImageAvatar ref={ref} {...props} />;
});

export default React.memo(Avatar);