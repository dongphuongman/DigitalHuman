
export interface HeyGenSession {
  sessionId: string;
  sdp: RTCSessionDescriptionInit;
  ice_servers: RTCIceServer[];
}

const HEYGEN_API_URL = 'https://api.heygen.com';

// Default to Tyler (Standard Public Interactive Avatar)
export async function createNewSession(apiKey: string, avatarId: string = 'Tyler-incasualsuit-20220721'): Promise<HeyGenSession> {
  const response = await fetch(`${HEYGEN_API_URL}/v1/streaming.new`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': apiKey,
    },
    body: JSON.stringify({
      quality: 'medium',
      avatar_name: avatarId,
      // voice parameter removed to allow default avatar voice and prevent conflicts
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`HeyGen Session Creation Failed: ${response.status} - ${errorText}`);
  }

  const data = await response.json();
  return {
    sessionId: data.data.session_id,
    sdp: data.data.sdp,
    ice_servers: data.data.ice_servers,
  };
}

export async function startSession(apiKey: string, sessionId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
  const response = await fetch(`${HEYGEN_API_URL}/v1/streaming.start`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': apiKey,
    },
    body: JSON.stringify({
      session_id: sessionId,
      sdp: sdp,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`HeyGen Session Start Failed: ${response.statusText} - ${errorText}`);
  }
}

export async function sendTextTask(apiKey: string, sessionId: string, text: string): Promise<void> {
  if (!text.trim()) return;
  
  const response = await fetch(`${HEYGEN_API_URL}/v1/streaming.task`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': apiKey,
    },
    body: JSON.stringify({
      session_id: sessionId,
      text: text,
      task_type: 'repeat', // Forces the avatar to say exactly what we send
    }),
  });

  if (!response.ok) {
    console.error('Failed to send text to HeyGen:', await response.text());
  }
}

export async function closeSession(apiKey: string, sessionId: string): Promise<void> {
  await fetch(`${HEYGEN_API_URL}/v1/streaming.stop`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': apiKey,
    },
    body: JSON.stringify({ session_id: sessionId }),
  });
}
