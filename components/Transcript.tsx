import React, { useRef, useEffect } from 'react';
import { Speaker, type TranscriptEntry } from '../types';

interface TranscriptProps {
  transcript: TranscriptEntry[];
}

const Transcript: React.FC<TranscriptProps> = ({ transcript }) => {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [transcript]);

  return (
    <div ref={scrollRef} className="flex-grow p-4 space-y-4 overflow-y-auto bg-gray-50/50">
      {transcript.length === 0 && (
        <div className="flex items-center justify-center h-full">
          <p className="text-gray-500 text-center">
            Press the microphone button to start the conversation.
          </p>
        </div>
      )}
      {transcript.map((entry, index) => (
        <div
          key={index}
          className={`flex items-end gap-2 ${
            entry.speaker === Speaker.USER ? 'justify-end' : 'justify-start'
          }`}
        >
          <div
            className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm md:text-base shadow-sm ${
              entry.isToolCall
                ? 'bg-gray-100 text-gray-600 italic rounded-lg'
                : entry.speaker === Speaker.USER
                ? 'bg-red-500 text-white rounded-br-lg'
                : 'bg-white text-gray-800 rounded-bl-lg border'
            }`}
          >
            <p style={{ whiteSpace: 'pre-wrap' }}>{entry.text}</p>
          </div>
        </div>
      ))}
    </div>
  );
};

export default Transcript;
