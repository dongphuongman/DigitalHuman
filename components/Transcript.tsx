
import React, { useRef, useEffect } from 'react';
import { Speaker, type TranscriptEntry } from '../types';

interface TranscriptProps {
  transcript: TranscriptEntry[];
  isDarkMode: boolean;
}

const Transcript: React.FC<TranscriptProps> = ({ transcript, isDarkMode }) => {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [transcript]);

  return (
    <div 
      ref={scrollRef} 
      className={`flex-grow p-4 space-y-4 overflow-y-auto transition-colors duration-300 ${isDarkMode ? 'bg-gray-900/50' : 'bg-gray-50/50'}`}
    >
      {transcript.length === 0 && (
        <div className="flex items-center justify-center h-full">
          <p className={`text-center ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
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
                ? isDarkMode
                  ? 'bg-gray-800 text-gray-300 italic rounded-lg border border-gray-700'
                  : 'bg-gray-100 text-gray-600 italic rounded-lg'
                : entry.speaker === Speaker.USER
                ? 'bg-red-500 text-white rounded-br-lg'
                : isDarkMode
                  ? 'bg-gray-700 text-gray-100 rounded-bl-lg border border-gray-600'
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
