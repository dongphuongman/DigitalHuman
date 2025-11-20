import React, { useState, useRef, useCallback, useEffect } from 'react';
import { GoogleGenAI } from '@google/genai';

import type { ConnectionState, ActivityState, TranscriptEntry } from './types';
import { Speaker } from './types';
import { decode, decodeAudioData, createPcmBlob } from './services/audioUtils';
import { createNewSession, startSession, sendTextTask, closeSession } from './services/heygenUtils';

import Avatar, { AvatarHandle } from './components/Avatar';
import Transcript from './components/Transcript';
import StatusIndicator from './components/StatusIndicator';

const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const MIC_BUFFER_SIZE = 4096;

// Access API Keys
const GEMINI_API_KEY = process.env.API_KEY as string;
// Note: In a production environment, HeyGen tokens should be generated on a secure backend.
// For this demo, we assume a key is available in env or hardcoded.
const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY || 'sk_V2_hgu_kw9VPBIreG7_awaDxczkG4boJfc5dPDzAiJvt1BC0J1G';

// --- Function Declarations for Gemini ---
// Use uppercase types ('OBJECT', 'STRING') to match SDK Type Enum expectations.
const getWeatherFunctionDeclaration = {
  name: 'getWeather',
  description: 'Get the current weather in a given location',
  parameters: {
    type: 'OBJECT',
    properties: {
      location: {
        type: 'STRING',
        description: 'The city and state, e.g. San Francisco, CA',
      },
    },
    required: ['location'],
  },
};

const getGoldPriceFunctionDeclaration = {
  name: 'getGoldPrice',
  description: 'Get the current price of gold',
  parameters: {
    type: 'OBJECT',
    properties: {
      currency: {
        type: 'STRING',
        description: 'The currency to check price in, e.g. USD',
      },
    },
    required: ['currency'],
  },
};

const setThemeFunctionDeclaration = {
  name: 'setTheme',
  description: 'Set the application theme',
  parameters: {
    type: 'OBJECT',
    properties: {
      theme: {
        type: 'STRING',
        description: 'The theme to switch to, either "light" or "dark"',
      },
    },
    required: ['theme'],
  },
};

// --- Mock Function Implementations ---
const getWeather = async (args: { location: string }) => {
  return Promise.resolve(JSON.stringify({
    location: args.location,
    temperature: `${Math.floor(Math.random() * 30 + 50)}°F`,
    condition: ['Sunny', 'Cloudy', 'Rainy', 'Windy'][Math.floor(Math.random() * 4)],
  }));
};

const getGoldPrice = async () => {
  return Promise.resolve(JSON.stringify({
    price_per_ounce: `${(2300 + Math.random() * 100).toFixed(2)}`,
    currency: 'USD',
  }));
};

// --- Available Models ---
const availableModels = [
    { name: 'Custom HeyGen Avatar', url: 'custom_heygen' },
    { name: 'HeyGen Avatar (Anna)', url: 'heygen:Anna_public_3_20240108' },
    { name: 'HeyGen Avatar (Kevin)', url: 'heygen:Kevin_public_2_20240108' },
    { name: 'HeyGen Avatar (Tyler)', url: 'heygen:Tyler-incasualsuit-20220721' },
    { name: 'Realistic Human (Wav2Lip)', url: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?ixlib=rb-1.2.1&auto=format&fit=facearea&facepad=2&w=1000&h=1000&q=80' },
    { name: 'Friendly Agent (Wav2Lip)', url: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?ixlib=rb-1.2.1&auto=format&fit=facearea&facepad=2&w=1000&h=1000&q=80' },
    { name: 'Creative Persona (Wav2Lip)', url: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?ixlib=rb-1.2.1&auto=format&fit=facearea&facepad=2&w=1000&h=1000&q=80' },
];

// --- Available Voices ---
const availableVoices = [
  { name: 'Puck (Male)', value: 'Puck' },
  { name: 'Charon (Male)', value: 'Charon' },
  { name: 'Kore (Female)', value: 'Kore' },
  { name: 'Fenrir (Male)', value: 'Fenrir' },
  { name: 'Zephyr (Female)', value: 'Zephyr' },
];

const App: React.FC = () => {
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [activityState, setActivityState] = useState<ActivityState>('idle');
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [currentModelUrl, setCurrentModelUrl] = useState(availableModels[0].url);
  const [customHeyGenId, setCustomHeyGenId] = useState('');
  const [currentVoiceName, setCurrentVoiceName] = useState('Puck');
  const [volume, setVolume] = useState(0.5);
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [showModelChangeNotification, setShowModelChangeNotification] = useState(false);
  
  // HeyGen States
  const [heyGenStream, setHeyGenStream] = useState<MediaStream | null>(null);
  const heyGenSessionRef = useRef<{ id: string; pc: RTCPeerConnection } | null>(null);

  const sessionPromiseRef = useRef<Promise<any> | null>(null);
  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const mediaStreamSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const nextAudioStartTimeRef = useRef<number>(0);
  const audioPlaybackQueueRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animationFrameIdRef = useRef<number | null>(null);
  const errorOccurredRef = useRef(false);
  
  const smoothedMouthShapeRef = useRef({ openness: 0, width: 0, volume: 0 });
  const currentUserTranscriptRef = useRef('');
  const currentModelTranscriptRef = useRef('');
  
  // Avatar Ref
  const avatarRef = useRef<AvatarHandle>(null);

  // --- HeyGen Connection Logic ---
  const connectHeyGen = async () => {
      if (!HEYGEN_API_KEY) {
          alert("HeyGen API Key is missing in environment variables!");
          return;
      }
      
      console.log("Initializing HeyGen Session...");
      try {
          // Extract Avatar ID from the selected model URL
          let avatarId = currentModelUrl.replace('heygen:', '');
          if (currentModelUrl === 'custom_heygen') {
             // Validation happens in handleStart, but double check here
             if (!customHeyGenId.trim()) {
                 throw new Error("Missing Custom Avatar ID");
             }
             avatarId = customHeyGenId.trim();
          }

          // 1. Get Session Data FIRST to get the correct ICE servers
          const sessionData = await createNewSession(HEYGEN_API_KEY, avatarId);
          
          // 2. Create Peer Connection with HeyGen's ICE servers
          const pc = new RTCPeerConnection({
              iceServers: sessionData.ice_servers && sessionData.ice_servers.length > 0
                ? sessionData.ice_servers 
                : [{ urls: 'stun:stun.l.google.com:19302' }]
          });

          pc.ontrack = (event) => {
              console.log("HeyGen Track Received", event.streams[0]);
              if (event.streams[0]) {
                setHeyGenStream(event.streams[0]);
              }
          };
          
          // 3. Set Remote Description (Offer)
          await pc.setRemoteDescription(new RTCSessionDescription(sessionData.sdp));
          
          // 4. Create Answer
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          
          // Handle ICE Candidates
          pc.onicecandidate = (event) => {
              if (event.candidate) {
                   console.log("ICE Candidate", event.candidate);
              }
          };
          
          // Wait for connection to stabilize
          pc.oniceconnectionstatechange = () => {
             console.log("ICE State:", pc.iceConnectionState);
          }

          // 5. Start Session with Answer
          await startSession(HEYGEN_API_KEY, sessionData.sessionId, answer);
          
          heyGenSessionRef.current = { id: sessionData.sessionId, pc };
          console.log("HeyGen Connected!");

      } catch (err) {
          console.error("HeyGen Connection Failed", err);
          setConnectionState('error');
          throw err; // Propagate error to main handler
      }
  };

  // --- Audio Viz Loop ---
  const animateLipSync = useCallback(() => {
    if (!analyserRef.current) {
      if (animationFrameIdRef.current) {
        cancelAnimationFrame(animationFrameIdRef.current);
        animationFrameIdRef.current = null;
      }
      return;
    }
    const analyser = analyserRef.current;
    const bufferLength = analyser.frequencyBinCount;
    const frequencyData = new Uint8Array(bufferLength);
    analyser.getByteFrequencyData(frequencyData);

    // Spectral Analysis: Focus on human speech range (approx 100Hz - 4kHz)
    // With sample rate 24k -> Nyquist 12k. FFT 256 -> 128 bins. ~93Hz per bin.
    // We analyze bins ~1 to ~50.
    const speechBinsStart = 1;
    const speechBinsEnd = 50;
    
    let weightedSum = 0;
    let totalEnergy = 0;
    
    // Only iterate over speech-relevant bins to reduce background noise influence
    for (let i = speechBinsStart; i < speechBinsEnd && i < bufferLength; i++) {
       const val = frequencyData[i];
       weightedSum += i * val;
       totalEnergy += val;
    }
    
    // Spectral Centroid: Lower = rounder (O/U), Higher = wider (E/I/S)
    const centroid = totalEnergy > 0 ? weightedSum / totalEnergy : 10;
    
    // Normalize Energy over the subset
    const volumeEnergy = totalEnergy / ((speechBinsEnd - speechBinsStart) * 255);
    
    // Target Values - Boosted Sensitivity
    // Use a multiplier of 5.0 to make normal speech open the mouth fully
    const targetOpenness = Math.min(1, volumeEnergy * 5.0);
    
    // Width logic: Map centroid to width. 
    // Low freq (centroid ~5-10) -> Pucker (width ~0.2)
    // High freq (centroid ~20-30) -> Spread (width ~0.8)
    const targetWidth = Math.min(1, Math.max(0, (centroid - 5) / 25));

    const current = smoothedMouthShapeRef.current;
    // Fast attack for responsiveness, moderate decay for smoothness
    const OPEN_ATTACK = 0.6; 
    const OPEN_DECAY = 0.3; // Slightly faster decay to close mouth during silence
    const WIDTH_SMOOTH = 0.3;

    let nextOpenness = current.openness + (targetOpenness - current.openness) * (targetOpenness > current.openness ? OPEN_ATTACK : OPEN_DECAY);
    let nextWidth = current.width + (targetWidth - current.width) * WIDTH_SMOOTH;

    // Noise Gate
    if (nextOpenness < 0.05) nextOpenness = 0;

    smoothedMouthShapeRef.current = { 
      openness: nextOpenness, 
      width: nextWidth, 
      volume: volumeEnergy 
    };

    animationFrameIdRef.current = requestAnimationFrame(animateLipSync);
  }, []);

  const cleanup = useCallback(async () => {
    if (animationFrameIdRef.current) {
      cancelAnimationFrame(animationFrameIdRef.current);
      animationFrameIdRef.current = null;
    }
    
    // Audio Cleanup
    analyserRef.current?.disconnect();
    gainNodeRef.current?.disconnect();
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    scriptProcessorRef.current?.disconnect();
    mediaStreamSourceRef.current?.disconnect();
    inputAudioContextRef.current?.close().catch(console.error);
    outputAudioContextRef.current?.close().catch(console.error);

    // HeyGen Cleanup
    if (heyGenSessionRef.current) {
        if (HEYGEN_API_KEY) {
             closeSession(HEYGEN_API_KEY, heyGenSessionRef.current.id).catch(console.error);
        }
        heyGenSessionRef.current.pc.close();
        heyGenSessionRef.current = null;
        setHeyGenStream(null);
    }

    sessionPromiseRef.current = null;
    inputAudioContextRef.current = null;
    outputAudioContextRef.current = null;
    gainNodeRef.current = null;
    mediaStreamRef.current = null;
    scriptProcessorRef.current = null;
    mediaStreamSourceRef.current = null;
    analyserRef.current = null;

    nextAudioStartTimeRef.current = 0;
    audioPlaybackQueueRef.current.forEach((source) => source.stop());
    audioPlaybackQueueRef.current.clear();
    smoothedMouthShapeRef.current = { openness: 0, width: 0, volume: 0 };

    currentUserTranscriptRef.current = '';
    currentModelTranscriptRef.current = '';
  }, []);

  const handleStop = useCallback(async () => {
    if (sessionPromiseRef.current) {
      try {
        const session = await sessionPromiseRef.current;
        session.close();
      } catch (e) {
        console.error('Error closing session:', e);
      }
    }
    cleanup();
    setConnectionState('disconnected');
    setActivityState('idle');
  }, [cleanup]);

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newVolume = parseFloat(e.target.value);
    setVolume(newVolume);
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = newVolume;
    }
  };

  const handleModelChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
      setCurrentModelUrl(e.target.value);
      setShowModelChangeNotification(true);
      setTimeout(() => setShowModelChangeNotification(false), 2000);
  };

  const handleStart = async () => {
    if (connectionState !== 'disconnected' && connectionState !== 'error') return;

    if (!GEMINI_API_KEY) {
        console.error("API_KEY is missing");
        alert("API Key is missing. Please check your metadata/env configuration.");
        setConnectionState('error');
        return;
    }

    if (!navigator.onLine) {
      alert("You are offline. Please check your internet connection.");
      setConnectionState('error');
      return;
    }

    // Check Custom HeyGen ID validation BEFORE starting
    if (currentModelUrl === 'custom_heygen' && !customHeyGenId.trim()) {
        alert("Please enter a valid HeyGen Avatar ID.");
        // Do not set connection state to error, just return to allow user to input
        return;
    }

    errorOccurredRef.current = false;
    setConnectionState('connecting');
    setActivityState('idle');
    setTranscript([]);

    // Check if we are using HeyGen
    const isHeyGenMode = currentModelUrl.startsWith('heygen') || currentModelUrl === 'custom_heygen';

    try {
      // If HeyGen, connect that first
      if (isHeyGenMode) {
          await connectHeyGen();
      }

      const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

      const tools = [
          { functionDeclarations: [getWeatherFunctionDeclaration, getGoldPriceFunctionDeclaration, setThemeFunctionDeclaration] }
      ];

      // UNIFIED CONFIGURATION
      const config: any = {
          responseModalities: ['AUDIO'], 
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: currentVoiceName } },
          },
          outputAudioTranscription: {}, 
          inputAudioTranscription: {},
          systemInstruction: isHeyGenMode 
            ? 'You are a helpful AI assistant powering a video avatar. Keep your answers concise and conversational.' 
            : 'You are a friendly and helpful digital human. When asked for weather or gold prices, use the provided tools. Keep your responses concise.',
          tools: tools,
      };
      
      console.log('Connecting to Gemini with config:', JSON.stringify(config, null, 2));

      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-09-2025',
        config: config,
        callbacks: {
          onopen: async () => {
            setConnectionState('connected');
            setActivityState('listening');

            try {
                // Setup Audio for Mic Input (Always needed)
                mediaStreamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });
                inputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: INPUT_SAMPLE_RATE });
                
                // Output Audio Setup (Needed for local playback/analysis)
                // Even in HeyGen mode, we might want to analyze, but we won't play it.
                outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: OUTPUT_SAMPLE_RATE });
                if (outputAudioContextRef.current.state === 'suspended') {
                    await outputAudioContextRef.current.resume();
                }
                const gainNode = outputAudioContextRef.current.createGain();
                gainNode.gain.value = volume;
                gainNodeRef.current = gainNode;

                analyserRef.current = outputAudioContextRef.current.createAnalyser();
                analyserRef.current.fftSize = 256;
                gainNode.connect(analyserRef.current);
                analyserRef.current.connect(outputAudioContextRef.current.destination);

                mediaStreamSourceRef.current = inputAudioContextRef.current.createMediaStreamSource(mediaStreamRef.current);
                scriptProcessorRef.current = inputAudioContextRef.current.createScriptProcessor(MIC_BUFFER_SIZE, 1, 1);

                scriptProcessorRef.current.onaudioprocess = (audioProcessingEvent) => {
                    const inputData = audioProcessingEvent.inputBuffer.getChannelData(0);
                    const pcmBlob = createPcmBlob(inputData);
                    if (sessionPromiseRef.current) {
                        sessionPromiseRef.current.then((session) => {
                            session.sendRealtimeInput({ media: pcmBlob });
                        }).catch((e) => console.error('Error sending input:', e));
                    }
                };

                mediaStreamSourceRef.current.connect(scriptProcessorRef.current);
                scriptProcessorRef.current.connect(inputAudioContextRef.current.destination);

            } catch (e) {
                console.error("Audio Init Error", e);
                setConnectionState('error');
                cleanup();
            }
          },
          onmessage: async (message: any) => {
            const serverContent = message.serverContent;
            
            // 1. Handle Transcriptions (User Input & Model Output)
            if (serverContent?.inputTranscription) {
              currentUserTranscriptRef.current += serverContent.inputTranscription.text;
            }
            if (serverContent?.outputTranscription) {
                currentModelTranscriptRef.current += serverContent.outputTranscription.text;
            }

            // 2. Handle Audio Output
            // If HeyGen mode: Ignore audio data (don't play it).
            // If Native mode: Play audio data.
            const audioData = serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
            if (audioData && !isHeyGenMode && outputAudioContextRef.current && analyserRef.current) {
                setActivityState('speaking');
                const ctx = outputAudioContextRef.current;
                const decodedBytes = decode(audioData);
                const audioBuffer = await decodeAudioData(decodedBytes, ctx, OUTPUT_SAMPLE_RATE, 1);

                const source = ctx.createBufferSource();
                source.buffer = audioBuffer;
                source.connect(gainNodeRef.current!);

                source.onended = () => {
                    audioPlaybackQueueRef.current.delete(source);
                    if (audioPlaybackQueueRef.current.size === 0) {
                        setActivityState('listening');
                        if (animationFrameIdRef.current) {
                            cancelAnimationFrame(animationFrameIdRef.current);
                            animationFrameIdRef.current = null;
                        }
                        smoothedMouthShapeRef.current = { openness: 0, width: 0, volume: 0 };
                    }
                };

                if (!animationFrameIdRef.current) animateLipSync();

                nextAudioStartTimeRef.current = Math.max(nextAudioStartTimeRef.current, ctx.currentTime);
                source.start(nextAudioStartTimeRef.current);
                nextAudioStartTimeRef.current += audioBuffer.duration;
                audioPlaybackQueueRef.current.add(source);
            }

            // 3. Handle Turn Completion (Trigger HeyGen if needed)
            if (serverContent?.turnComplete) {
                const userText = currentUserTranscriptRef.current.trim();
                const modelText = currentModelTranscriptRef.current.trim();
                
                // Trigger HeyGen using the text transcript from the audio response
                if (isHeyGenMode && modelText && heyGenSessionRef.current) {
                     setActivityState('speaking');
                     await sendTextTask(HEYGEN_API_KEY, heyGenSessionRef.current.id, modelText);
                     // Reset UI to listening after approximate duration (HeyGen doesn't push speaking events easily)
                     setTimeout(() => setActivityState('listening'), modelText.length * 100);
                }

                setTranscript((prev) => {
                    const newTranscript = [...prev];
                    const lastEntry = newTranscript[newTranscript.length - 1];
                    const wasToolCall = lastEntry?.isToolCall;

                    if (userText) newTranscript.push({ speaker: Speaker.USER, text: userText });

                    if (modelText) {
                        if (wasToolCall) {
                            newTranscript.push({ speaker: Speaker.MODEL, text: modelText });
                        } else {
                            newTranscript.push({ speaker: Speaker.MODEL, text: modelText });
                        }
                    }
                    return newTranscript.filter((entry, index) => {
                        if (entry.isToolCall) {
                            const nextEntry = newTranscript[index + 1];
                            return !(nextEntry && nextEntry.speaker === Speaker.MODEL && !nextEntry.isToolCall);
                        }
                        return true;
                    });
                });

                currentUserTranscriptRef.current = '';
                currentModelTranscriptRef.current = '';
            }

            // 4. Handle Function Call
            if (message.toolCall) {
              for (const fc of message.toolCall.functionCalls) {
                let result: string;
                let toolMessage = '';
          
                switch (fc.name) {
                  case 'getWeather':
                    toolMessage = `Checking weather in ${(fc.args as any).location}...`;
                    result = await getWeather(fc.args as { location: string });
                    break;
                  case 'getGoldPrice':
                    toolMessage = 'Checking gold price...';
                    result = await getGoldPrice();
                    break;
                  case 'setTheme':
                    const theme = (fc.args as any).theme;
                    toolMessage = `Switching to ${theme} mode...`;
                    setIsDarkMode(theme === 'dark');
                    result = JSON.stringify({ success: true });
                    break;
                  default:
                    console.error(`Unknown function call: ${fc.name}`);
                    continue;
                }
                
                setTranscript(prev => [...prev, { speaker: Speaker.MODEL, text: toolMessage, isToolCall: true }]);
          
                sessionPromiseRef.current?.then((session) => {
                  session.sendToolResponse({
                    functionResponses: {
                      id: fc.id,
                      name: fc.name,
                      response: { result: result },
                    },
                  });
                });
              }
            }
          },
          onerror: (e: ErrorEvent) => {
            console.error('Connection error:', e);
            errorOccurredRef.current = true;
            setConnectionState('error');
            cleanup();
          },
          onclose: (e: CloseEvent) => {
            console.log('Connection closed:', e);
            cleanup();
            if (!errorOccurredRef.current) {
              setConnectionState('disconnected');
              setActivityState('idle');
            }
          },
        },
      });
      
      sessionPromiseRef.current = sessionPromise;
      sessionPromise.catch((e) => {
          console.error('Session connection failed:', e);
          errorOccurredRef.current = true;
          setConnectionState('error');
          cleanup();
      });

    } catch (error) {
      console.error('Failed to start session:', error);
      setConnectionState('error');
      cleanup();
    }
  };

  const isInteracting = connectionState === 'connected' || connectionState === 'connecting';

  return (
    <div className={`min-h-screen flex justify-center items-center p-2 sm:p-4 transition-colors duration-300 ${isDarkMode ? 'bg-gray-950' : 'bg-gray-100'}`}>
      <div className={`relative w-full max-w-7xl h-[90vh] rounded-3xl shadow-2xl flex flex-col overflow-hidden border transition-colors duration-300 ${isDarkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}`}>
        {/* UPDATED HEADER FOR MOBILE RESPONSIVENESS */}
        <header className={`flex flex-wrap items-center justify-between p-3 sm:p-4 border-b flex-shrink-0 transition-colors duration-300 ${isDarkMode ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`}>
          <h1 className={`text-lg font-bold mr-4 hidden md:block ${isDarkMode ? 'text-white' : 'text-gray-800'}`}>Digital Human</h1>
          
          <div className="flex flex-wrap items-center gap-2 sm:gap-4 w-full md:w-auto justify-between md:justify-end">
            
            <div className="flex items-center gap-2">
                <button 
                  onClick={() => setIsDarkMode(!isDarkMode)}
                  className={`p-2 rounded-full transition-colors ${isDarkMode ? 'bg-gray-700 text-yellow-400 hover:bg-gray-600' : 'bg-gray-200 text-gray-600 hover:bg-gray-300'}`}
                  aria-label={isDarkMode ? "Switch to light mode" : "Switch to dark mode"}
                >
                  {isDarkMode ? (
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
                    </svg>
                  ) : (
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
                    </svg>
                  )}
                </button>
                
                <div className="flex items-center gap-2">
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className={`w-5 h-5 ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                    <path d="M13.5 4.06c0-1.336-1.616-2.005-2.56-1.06l-4.5 4.5H4.508c-1.141 0-2.318.664-2.66 1.905A9.76 9.76 0 001.5 12c0 .898.121 1.768.35 2.595.341 1.24 1.518 1.905 2.659 1.905h1.93l4.5 4.5c.945.945 2.561.276 2.561-1.06V4.06zM18.584 5.106a.75.75 0 011.06 0c3.808 3.807 3.808 9.98 0 13.788a.75.75 0 11-1.06-1.06 8.25 8.25 0 000-11.668.75.75 0 010-1.06z" />
                    <path d="M15.932 7.757a.75.75 0 011.061 0 6 6 0 010 8.486.75.75 0 01-1.06-1.061 4.5 4.5 0 000-6.364.75.75 0 010-1.06z" />
                  </svg>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    value={volume}
                    onChange={handleVolumeChange}
                    disabled={currentModelUrl.startsWith('heygen') || currentModelUrl === 'custom_heygen'}
                    className={`w-16 sm:w-20 h-1 rounded-lg appearance-none cursor-pointer accent-blue-500 ${isDarkMode ? 'bg-gray-600' : 'bg-gray-200'}`}
                    aria-label="Volume Control"
                  />
                </div>
            </div>

             <div className="flex items-center gap-2">
                 <select
                    value={currentVoiceName}
                    onChange={(e) => setCurrentVoiceName(e.target.value)}
                    disabled={isInteracting}
                    className={`block w-24 sm:w-28 text-sm rounded-md disabled:opacity-50 focus:outline-none focus:ring-red-500 focus:border-red-500 ${isDarkMode ? 'bg-gray-700 text-white border-gray-600' : 'bg-white text-gray-900 border-gray-300'}`}
                    aria-label="Select Voice"
                  >
                    {availableVoices.map(voice => (
                      <option key={voice.value} value={voice.value}>
                        {voice.name}
                      </option>
                    ))}
                  </select>
                <select
                    value={currentModelUrl}
                    onChange={handleModelChange}
                    disabled={isInteracting}
                    className={`block w-24 sm:w-28 text-sm rounded-md disabled:opacity-50 focus:outline-none focus:ring-red-500 focus:border-red-500 ${isDarkMode ? 'bg-gray-700 text-white border-gray-600' : 'bg-white text-gray-900 border-gray-300'}`}
                    aria-label="Select Avatar Model"
                  >
                    {availableModels.map(model => (
                      <option key={model.name} value={model.url}>
                        {model.name}
                      </option>
                    ))}
                  </select>
             </div>
            
            {currentModelUrl === 'custom_heygen' && (
               <input
                type="text"
                value={customHeyGenId}
                onChange={(e) => setCustomHeyGenId(e.target.value)}
                placeholder="Avatar ID"
                disabled={isInteracting}
                autoFocus
                className={`block w-full sm:w-48 text-sm rounded-md p-1 disabled:opacity-50 focus:outline-none focus:ring-red-500 focus:border-red-500 ${isDarkMode ? 'bg-gray-700 text-white border-gray-600' : 'bg-white text-gray-900 border-gray-300'} order-last sm:order-none mt-2 sm:mt-0`}
               />
            )}

            <StatusIndicator connectionState={connectionState} activityState={activityState} isDarkMode={isDarkMode} />
          </div>
        </header>

        <div className="flex flex-1 overflow-hidden flex-col md:flex-row">
            {/* Left Side: Avatar */}
            <div className={`relative w-full md:w-1/2 h-[40%] md:h-full flex-shrink-0 flex items-center justify-center overflow-hidden transition-colors duration-300 ${isDarkMode ? 'bg-gray-900' : 'bg-gray-200'}`}>
               <Avatar 
                 ref={avatarRef}
                 mouthShapeRef={smoothedMouthShapeRef} 
                 modelUrl={currentModelUrl} 
                 stream={heyGenStream} 
               />
               {showModelChangeNotification && (
                 <div className="absolute top-4 left-1/2 transform -translate-x-1/2 z-50 pointer-events-none">
                    <div className="bg-black/70 backdrop-blur-md text-white px-6 py-2 rounded-full text-sm font-medium shadow-lg animate-bounce">
                       Model Updated
                    </div>
                 </div>
               )}
            </div>

            {/* Right Side: Transcript + Controls */}
            <div className="flex flex-col w-full md:w-1/2 h-[60%] md:h-full border-t md:border-t-0 md:border-l border-gray-200 dark:border-gray-700">
                <Transcript transcript={transcript} isDarkMode={isDarkMode} />
                
                <footer className={`p-4 flex-shrink-0 border-t transition-colors duration-300 ${isDarkMode ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`}>
                  <div className="flex items-center justify-center">
                    <button
                      onClick={isInteracting ? handleStop : handleStart}
                      className={`w-16 h-16 rounded-full flex items-center justify-center transition-colors duration-200 ${
                        isInteracting
                          ? 'bg-red-500 hover:bg-red-600'
                          : 'bg-green-500 hover:bg-green-600'
                      }`}
                      aria-label={isInteracting ? 'End Conversation' : 'Start Conversation'}
                    >
                      {isInteracting ? (
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          className="h-8 w-8 text-white"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M6 18L18 6M6 6l12 12"
                          />
                        </svg>
                      ) : (
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          className="h-8 w-8 text-white"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"
                          />
                        </svg>
                      )}
                    </button>
                  </div>
                </footer>
            </div>
        </div>
      </div>
    </div>
  );
};

export default App;