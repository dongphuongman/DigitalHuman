import React, { useState, useRef, useCallback } from 'react';
import { GoogleGenAI, Modality, FunctionDeclaration, Type } from '@google/genai';
import type { LiveServerMessage } from '@google/genai';

import type { ConnectionState, ActivityState, TranscriptEntry } from './types';
import { Speaker } from './types';
import { decode, decodeAudioData, createPcmBlob } from './services/audioUtils';

import Avatar from './components/Avatar';
import Transcript from './components/Transcript';
import StatusIndicator from './components/StatusIndicator';

const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const MIC_BUFFER_SIZE = 4096;

// --- Function Declarations for Gemini ---
const getWeatherFunctionDeclaration: FunctionDeclaration = {
  name: 'getWeather',
  description: 'Get the current weather in a given location',
  parameters: {
    type: Type.OBJECT,
    properties: {
      location: {
        type: Type.STRING,
        description: 'The city and state, e.g. San Francisco, CA',
      },
    },
    required: ['location'],
  },
};

const getGoldPriceFunctionDeclaration: FunctionDeclaration = {
  name: 'getGoldPrice',
  description: 'Get the current price of gold',
  parameters: {
    type: Type.OBJECT,
    properties: {},
  },
};

// --- Mock Function Implementations ---
const getWeather = async (args: { location: string }) => {
  // In a real app, you'd call a weather API. This is a mock response.
  return Promise.resolve(JSON.stringify({
    location: args.location,
    temperature: `${Math.floor(Math.random() * 30 + 50)}°F`,
    condition: ['Sunny', 'Cloudy', 'Rainy', 'Windy'][Math.floor(Math.random() * 4)],
  }));
};

const getGoldPrice = async () => {
    // In a real app, you'd call a financial data API. This is a mock response.
  return Promise.resolve(JSON.stringify({
    price_per_ounce: `${(2300 + Math.random() * 100).toFixed(2)}`,
    currency: 'USD',
  }));
};

// --- Available Models ---
const availableModels = [
    { name: 'Mao', url: 'https://cdn.jsdelivr.net/gh/guansss/pixi-live2d-display/test/assets/mao/mao_pro.model3.json' },
    { name: 'Hiyori', url: 'https://cdn.jsdelivr.net/gh/guansss/pixi-live2d-display/test/assets/hiyori/hiyori_pro_t10.model3.json' },
];

const App: React.FC = () => {
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [activityState, setActivityState] = useState<ActivityState>('idle');
  const [mouthShape, setMouthShape] = useState({ openness: 0, width: 0 });
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [currentModelUrl, setCurrentModelUrl] = useState(availableModels[0].url);

  const sessionPromiseRef = useRef<Promise<any> | null>(null);
  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const mediaStreamSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const nextAudioStartTimeRef = useRef<number>(0);
  const audioPlaybackQueueRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animationFrameIdRef = useRef<number | null>(null);
  const errorOccurredRef = useRef(false);

  const currentUserTranscriptRef = useRef('');
  const currentModelTranscriptRef = useRef('');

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
    const timeDomainData = new Uint8Array(bufferLength);
    const frequencyData = new Uint8Array(bufferLength);

    analyser.getByteTimeDomainData(timeDomainData);
    analyser.getByteFrequencyData(frequencyData);

    let sumSquares = 0.0;
    for (const amplitude of timeDomainData) {
      const normalizedAmplitude = (amplitude / 128.0) - 1.0;
      sumSquares += normalizedAmplitude * normalizedAmplitude;
    }
    const rms = Math.sqrt(sumSquares / timeDomainData.length);
    const openness = Math.min(1, rms * 3);

    // Calculate energy in high frequencies (sibilants, consonants)
    const highFrequencyStart = Math.floor(bufferLength * 0.25);
    let highFrequencyEnergy = 0;
    for (let i = highFrequencyStart; i < bufferLength; i++) {
      highFrequencyEnergy += frequencyData[i];
    }
    const avgHighFreq = highFrequencyEnergy / (bufferLength - highFrequencyStart) / 256;
    const width = Math.min(1, avgHighFreq * 4);

    setMouthShape({ openness, width });

    animationFrameIdRef.current = requestAnimationFrame(animateLipSync);
  }, []);

  const cleanup = useCallback(() => {
    if (animationFrameIdRef.current) {
      cancelAnimationFrame(animationFrameIdRef.current);
      animationFrameIdRef.current = null;
    }
    analyserRef.current?.disconnect();

    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    scriptProcessorRef.current?.disconnect();
    mediaStreamSourceRef.current?.disconnect();
    inputAudioContextRef.current?.close().catch(console.error);
    outputAudioContextRef.current?.close().catch(console.error);

    sessionPromiseRef.current = null;
    inputAudioContextRef.current = null;
    outputAudioContextRef.current = null;
    mediaStreamRef.current = null;
    scriptProcessorRef.current = null;
    mediaStreamSourceRef.current = null;
    analyserRef.current = null;

    nextAudioStartTimeRef.current = 0;
    audioPlaybackQueueRef.current.forEach((source) => source.stop());
    audioPlaybackQueueRef.current.clear();
    setMouthShape({ openness: 0, width: 0 });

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

  const handleStart = async () => {
    if (connectionState !== 'disconnected' && connectionState !== 'error') return;

    errorOccurredRef.current = false;
    setConnectionState('connecting');
    setActivityState('idle');
    setTranscript([]);

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });

      sessionPromiseRef.current = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-09-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [{ functionDeclarations: [getWeatherFunctionDeclaration, getGoldPriceFunctionDeclaration] }],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } }, // Male voice
          },
          systemInstruction:
            'You are a friendly and helpful digital human. When asked for weather or gold prices, use the provided tools to get the information and then answer conversationally. Keep your responses concise.',
        },
        callbacks: {
          onopen: async () => {
            setConnectionState('connected');
            setActivityState('listening');

            const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
            outputAudioContextRef.current = new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE });

            analyserRef.current = outputAudioContextRef.current.createAnalyser();
            analyserRef.current.fftSize = 256;
            analyserRef.current.connect(outputAudioContextRef.current.destination);

            mediaStreamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });
            inputAudioContextRef.current = new AudioContext({ sampleRate: INPUT_SAMPLE_RATE });

            mediaStreamSourceRef.current = inputAudioContextRef.current.createMediaStreamSource(
              mediaStreamRef.current,
            );
            scriptProcessorRef.current = inputAudioContextRef.current.createScriptProcessor(
              MIC_BUFFER_SIZE,
              1,
              1,
            );

            scriptProcessorRef.current.onaudioprocess = (audioProcessingEvent) => {
              const inputData = audioProcessingEvent.inputBuffer.getChannelData(0);
              const pcmBlob = createPcmBlob(inputData);
              if (sessionPromiseRef.current) {
                sessionPromiseRef.current
                  .then((session) => {
                    session.sendRealtimeInput({ media: pcmBlob });
                  })
                  .catch((e) => console.error('Error sending realtime input:', e));
              }
            };

            mediaStreamSourceRef.current.connect(scriptProcessorRef.current);
            scriptProcessorRef.current.connect(inputAudioContextRef.current.destination);
          },
          onmessage: async (message: LiveServerMessage) => {
            // Handle audio
            const audioData = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (audioData && outputAudioContextRef.current && analyserRef.current) {
              setActivityState('speaking');
              const ctx = outputAudioContextRef.current;
              const decodedBytes = decode(audioData);
              const audioBuffer = await decodeAudioData(decodedBytes, ctx, OUTPUT_SAMPLE_RATE, 1);

              const source = ctx.createBufferSource();
              source.buffer = audioBuffer;
              source.connect(analyserRef.current);

              source.onended = () => {
                audioPlaybackQueueRef.current.delete(source);
                if (audioPlaybackQueueRef.current.size === 0) {
                  setActivityState('listening');
                  if (animationFrameIdRef.current) {
                    cancelAnimationFrame(animationFrameIdRef.current);
                    animationFrameIdRef.current = null;
                  }
                  setMouthShape({ openness: 0, width: 0 });
                }
              };

              if (!animationFrameIdRef.current) {
                animateLipSync();
              }

              nextAudioStartTimeRef.current = Math.max(
                nextAudioStartTimeRef.current,
                ctx.currentTime,
              );
              source.start(nextAudioStartTimeRef.current);
              nextAudioStartTimeRef.current += audioBuffer.duration;
              audioPlaybackQueueRef.current.add(source);
            }
            
            // Handle function calling
            if (message.toolCall) {
              for (const fc of message.toolCall.functionCalls) {
                let result: string;
                let toolMessage = '';
          
                switch (fc.name) {
                  case 'getWeather':
                    toolMessage = `Calling weather API for ${(fc.args as any).location}...`;
                    result = await getWeather(fc.args as { location: string });
                    break;
                  case 'getGoldPrice':
                    toolMessage = 'Calling gold price API...';
                    result = await getGoldPrice();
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

            // Handle transcription
            if (message.serverContent?.inputTranscription) {
              currentUserTranscriptRef.current += message.serverContent.inputTranscription.text;
            }
            if (message.serverContent?.outputTranscription) {
              currentModelTranscriptRef.current += message.serverContent.outputTranscription.text;
            }
            if (message.serverContent?.turnComplete) {
              const userText = currentUserTranscriptRef.current.trim();
              const modelText = currentModelTranscriptRef.current.trim();
              
              setTranscript((prev) => {
                const newTranscript = [...prev];
                // Check if the last entry was a tool call placeholder
                const lastEntry = newTranscript[newTranscript.length - 1];
                const wasToolCall = lastEntry?.isToolCall;

                // Add user text if it exists
                if (userText) {
                    newTranscript.push({ speaker: Speaker.USER, text: userText });
                }

                if (modelText) {
                    if (wasToolCall) {
                        // If the last entry was a tool call, there will be a new tool message,
                        // so we replace it with the final model output.
                        newTranscript.push({ speaker: Speaker.MODEL, text: modelText });
                    } else {
                        newTranscript.push({ speaker: Speaker.MODEL, text: modelText });
                    }
                }
                // Filter out old tool call messages that are now followed by the model's response
                return newTranscript.filter((entry, index) => {
                    if (entry.isToolCall) {
                        const nextEntry = newTranscript[index + 1];
                        // If the next entry is the model's response, hide the tool call message
                        return !(nextEntry && nextEntry.speaker === Speaker.MODEL && !nextEntry.isToolCall);
                    }
                    return true;
                });
              });

              currentUserTranscriptRef.current = '';
              currentModelTranscriptRef.current = '';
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
    } catch (error) {
      console.error('Failed to start session:', error);
      setConnectionState('error');
      cleanup();
    }
  };

  const isInteracting = connectionState === 'connected' || connectionState === 'connecting';

  return (
    <div className="min-h-screen bg-gray-100 flex justify-center items-center p-2 sm:p-4">
      <div className="relative w-full max-w-md h-[95vh] bg-white rounded-3xl shadow-2xl flex flex-col overflow-hidden border">
        <header className="flex items-center justify-between p-4 border-b border-gray-200 flex-shrink-0">
          <h1 className="text-lg font-bold text-gray-800">Digital Human</h1>
          <div className="flex items-center gap-4">
            <select
                value={currentModelUrl}
                onChange={(e) => setCurrentModelUrl(e.target.value)}
                disabled={isInteracting}
                className="block w-full max-w-[120px] text-sm border-gray-300 focus:outline-none focus:ring-red-500 focus:border-red-500 rounded-md disabled:opacity-50 bg-white"
                aria-label="Select Avatar Model"
              >
                {availableModels.map(model => (
                  <option key={model.name} value={model.url}>
                    {model.name}
                  </option>
                ))}
              </select>
            <StatusIndicator connectionState={connectionState} activityState={activityState} />
          </div>
        </header>

        <Transcript transcript={transcript} />

        <div className="flex-shrink-0 h-[45%] relative">
          <div className="absolute inset-0 bg-gradient-to-t from-white to-transparent z-10"></div>
          <main className="h-full flex items-center justify-center p-4 overflow-hidden">
            <Avatar mouthShape={mouthShape} modelUrl={currentModelUrl} />
          </main>
        </div>

        <footer className="p-4 flex-shrink-0 border-t border-gray-200">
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
  );
};

export default App;