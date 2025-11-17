
export enum Speaker {
  USER = 'user',
  MODEL = 'model',
}

export interface TranscriptEntry {
  speaker: Speaker;
  text: string;
  isToolCall?: boolean;
}

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';
export type ActivityState = 'idle' | 'listening' | 'speaking';