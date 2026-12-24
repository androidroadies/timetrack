export type ChatCallType = 'audio' | 'video';
export type ChatCallMode = 'direct' | 'group';
export type ChatCallStatus = 'ringing' | 'active' | 'ended' | 'missed' | 'declined';
export type ChatCallParticipantStatus = 'ringing' | 'joined' | 'declined' | 'left' | 'missed';
export type ChatCallSignalType = 'offer' | 'answer' | 'ice' | 'renegotiate';

export interface ChatCallIceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface ChatCallParticipant {
  id: string;
  call_id: string;
  organization_id: string;
  employee_email: string;
  name?: string;
  status: ChatCallParticipantStatus;
  audio_muted: boolean;
  video_enabled: boolean;
  screen_sharing: boolean;
  joined_at: string | null;
  left_at: string | null;
  last_heartbeat_at: string;
}

export interface ChatCall {
  id: string;
  organization_id: string;
  conversation_id: string;
  conversation_name?: string | null;
  call_type: ChatCallType;
  mode: ChatCallMode;
  status: ChatCallStatus;
  initiated_by: string;
  initiated_by_name?: string;
  started_at: string;
  connected_at: string | null;
  ended_at: string | null;
  end_reason: string | null;
  peak_participants: number;
  participants: ChatCallParticipant[];
}

export interface ChatCallSignal {
  id: string;
  call_id: string;
  from_email: string;
  to_email: string;
  signal_type: ChatCallSignalType;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface ChatCallPollResponse {
  call: ChatCall | null;
  signals: ChatCallSignal[];
  iceServers?: ChatCallIceServer[];
  maxVideoSenders?: number;
}

export interface ChatCallStartResponse {
  call: ChatCall;
  iceServers: ChatCallIceServer[];
  maxVideoSenders: number;
  videoCapReached?: boolean;
}

export const MAX_MESH_VIDEO_SENDERS = 6;

export function formatCallDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatCallDurationWords(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

export interface AdaptiveVideoConstraints {
  deviceId?: { exact: string };
  width: { ideal: number; max: number };
  height: { ideal: number; max: number };
  frameRate: { ideal: number; max: number };
}

/**
 * Computes adaptive camera constraints based on current active peer count
 * so P2P mesh calls stay responsive on typical office networks and CPUs.
 */
export function getAdaptiveVideoConstraints(
  peerCount: number,
  deviceId?: string,
): AdaptiveVideoConstraints {
  const base: Partial<AdaptiveVideoConstraints> = deviceId ? { deviceId: { exact: deviceId } } : {};
  if (peerCount <= 2) {
    return {
      ...base,
      width: { ideal: 1280, max: 1280 },
      height: { ideal: 720, max: 720 },
      frameRate: { ideal: 24, max: 30 },
    };
  }
  if (peerCount <= 4) {
    return {
      ...base,
      width: { ideal: 640, max: 640 },
      height: { ideal: 360, max: 480 },
      frameRate: { ideal: 18, max: 24 },
    };
  }
  return {
    ...base,
    width: { ideal: 480, max: 480 },
    height: { ideal: 270, max: 360 },
    frameRate: { ideal: 15, max: 15 },
  };
}

/**
 * Deterministic perfect-negotiation role check:
 * the lexicographically smaller email acts as the polite peer.
 */
export function isPolitePeer(myEmail: string, remoteEmail: string): boolean {
  return myEmail.trim().toLowerCase() < remoteEmail.trim().toLowerCase();
}
