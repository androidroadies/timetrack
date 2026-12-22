export type LiveScreenRequest = {
  id: string;
  requester_email: string;
  requester_id: string;
  status: 'pending' | 'approved';
  offer: string | null;
};

export type LiveScreenInbox = {
  request: LiveScreenRequest | null;
  iceServers?: { urls: string | string[]; username?: string; credential?: string }[];
  unavailable?: boolean;
  lifetimeAvailable?: boolean;
  lifetimeOnly?: boolean;
  lifetimeApproval?: { adminId: string; adminEmail: string };
};

export type LiveScreenOperation = 'poll' | 'approve' | 'approve_shift' | 'approve_with_shift' |
  'approve_lifetime' | 'approve_with_lifetime' | 'decline' | 'end';
