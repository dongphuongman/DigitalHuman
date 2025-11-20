
import React from 'react';
import type { ConnectionState, ActivityState } from '../types';

interface StatusIndicatorProps {
  connectionState: ConnectionState;
  activityState: ActivityState;
  isDarkMode: boolean;
}

const StatusIndicator: React.FC<StatusIndicatorProps> = ({ connectionState, activityState, isDarkMode }) => {
  let color = 'bg-gray-400';
  let text = 'Disconnected';
  let pulse = false;

  if (connectionState === 'connecting') {
    color = 'bg-yellow-400';
    text = 'Connecting...';
    pulse = true;
  } else if (connectionState === 'error') {
    color = 'bg-red-500';
    text = 'Error - Please try again';
  } else if (connectionState === 'connected') {
    if (activityState === 'listening') {
      color = 'bg-green-500';
      text = 'Listening';
      pulse = true;
    } else if (activityState === 'speaking') {
      color = 'bg-blue-500';
      text = 'Speaking';
    } else {
        color = 'bg-green-500';
        text = 'Connected';
    }
  }

  return (
    <div className="flex items-center space-x-2">
      <div className={`w-3 h-3 rounded-full ${color} ${pulse ? 'animate-pulse' : ''}`}></div>
      <span className={`text-sm font-semibold ${isDarkMode ? 'text-gray-300' : 'text-gray-700'}`}>{text}</span>
    </div>
  );
};

export default StatusIndicator;
