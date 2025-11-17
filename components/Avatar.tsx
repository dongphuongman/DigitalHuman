import React, { useRef, useEffect } from 'react';

// Define the PIXI object with Live2D extension on the window for TypeScript
declare global {
  interface Window {
    PIXI: any;
  }
}

interface AvatarProps {
  mouthShape: {
    openness: number;
    width: number;
  };
  modelUrl: string; // New prop for dynamic model loading
}

const Avatar: React.FC<AvatarProps> = ({ mouthShape, modelUrl }) => {
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<any>(null); // To store PIXI.Application instance
  const modelRef = useRef<any>(null); // To store Live2D model instance

  useEffect(() => {
    const parentElement = canvasContainerRef.current;
    if (!parentElement) {
      return; 
    }

    // If there's an existing Pixi app, this cleanup function (from the previous render) will destroy it.
    // React runs the cleanup before running the effect again.
    let intervalId: number;

    const initPixi = () => {
      // Libraries are loaded, proceed with initialization
      const pixiApp = new window.PIXI.Application({
        backgroundAlpha: 0, // Transparent background
        resizeTo: parentElement,
      });
      appRef.current = pixiApp;
      parentElement.appendChild(pixiApp.canvas);

      // Load the Live2D model
      const loadModel = async () => {
        try {
          const model = await window.PIXI.live2d.Live2DModel.from(modelUrl);
          modelRef.current = model;

          pixiApp.stage.addChild(model);
          
          // Scale and position the model to fit nicely in the container
          const scale = (parentElement.offsetHeight / model.height) * 0.9;
          model.scale.set(scale);
          model.anchor.set(0.5, 0.5);
          model.position.set(parentElement.offsetWidth / 2, parentElement.offsetHeight / 2);
          
          // Start idle animation
          model.motion('Idle');

        } catch (error) {
          console.error('Failed to load Live2D model:', error);
        }
      };

      loadModel();
    };

    const checkForLibsAndInit = () => {
      if (window.PIXI && window.PIXI.live2d) {
        if (intervalId) {
          clearInterval(intervalId);
        }
        initPixi();
      }
    };
    
    // Check immediately, and if not ready, set up an interval to poll
    checkForLibsAndInit();
    intervalId = window.setInterval(checkForLibsAndInit, 100);

    // Cleanup function to destroy the Pixi app and clear interval when the component unmounts or modelUrl changes
    return () => {
      if (intervalId) {
        clearInterval(intervalId);
      }
      if (appRef.current) {
        appRef.current.destroy(true, { children: true, texture: true, baseTexture: true });
        appRef.current = null;
        modelRef.current = null;
      }
    };
  }, [modelUrl]); // Re-run this effect when modelUrl changes

  // This effect synchronizes the lip movement with the audio input
  useEffect(() => {
    if (modelRef.current && modelRef.current.internalModel?.coreModel) {
      // 'ParamMouthOpenY' is a standard parameter ID in Live2D for mouth openness.
      modelRef.current.internalModel.coreModel.setParameterValueById(
        'ParamMouthOpenY',
        mouthShape.openness * 1.5 // Multiply for more pronounced movement
      );
    }
  }, [mouthShape.openness]);

  return <div ref={canvasContainerRef} className="w-full h-full" />;
};

export default Avatar;