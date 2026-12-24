import { describe, expect, it } from 'vitest';
import {
  formatCallDuration,
  formatCallDurationWords,
  getAdaptiveVideoConstraints,
  isPolitePeer,
  MAX_MESH_VIDEO_SENDERS,
  type ChatCall,
  type ChatCallPollResponse,
  type ChatCallStartResponse,
} from '../src/shared/chatCalls';
import { handleAdminChat, handleDesktopChat, type ChatActor, type ChatHelpers } from '../supabase/functions/admin-api/chat';
import { createMockFullSupabase } from './helpers/mockSupabaseDb';

class HttpFailure extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function setupHarness() {
  const mock = createMockFullSupabase();
  mock.tables.organizations.push(
    { id: 'org_A', name: 'Org A', slug: 'org-a', status: 'active' },
    { id: 'org_B', name: 'Org B', slug: 'org-b', status: 'active' },
  );

  const users = [
    { user_id: 'u_a1', name: 'Alice OrgA', email: 'alice@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' },
    { user_id: 'u_a2', name: 'Bob OrgA', email: 'bob@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' },
    { user_id: 'u_a3', name: 'Cara OrgA', email: 'cara@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' },
    { user_id: 'u_a4', name: 'Dan OrgA', email: 'dan@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' },
    { user_id: 'u_a5', name: 'Eve OrgA', email: 'eve@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' },
    { user_id: 'u_a6', name: 'Frank OrgA', email: 'frank@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' },
    { user_id: 'u_a7', name: 'Grace OrgA', email: 'grace@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' },
    { user_id: 'u_a8', name: 'Hank OrgA', email: 'hank@orga.com', role: 'employee', status: 'active', organization_id: 'org_A' },
    { user_id: 'u_a_admin', name: 'Admin OrgA', email: 'admin@orga.com', role: 'admin', status: 'active', organization_id: 'org_A' },
    { user_id: 'u_b1', name: 'Zoe OrgB', email: 'zoe@orgb.com', role: 'employee', status: 'active', organization_id: 'org_B' },
  ];
  mock.tables.approved_users.push(...users);

  const ctx: ChatHelpers = {
    db: mock.db,
    fail(status: number, message: string): never {
      throw new HttpFailure(status, message);
    },
    checked<T>(res: { data: T; error: unknown }): T {
      if (res.error) throw new Error(String((res.error as { message?: string }).message ?? 'DB error'));
      return res.data;
    },
    getIceServers: () => [{ urls: 'stun:stun.cloudflare.com:3478' }],
  };

  const actorOf = (email: string): ChatActor => {
    const u = users.find((x) => x.email === email)!;
    return {
      user_id: u.user_id,
      name: u.name,
      email: u.email,
      role: u.role,
      status: u.status,
      organization_id: u.organization_id,
    };
  };

  return { mock, ctx, actorOf };
}

describe('Chat call shared helpers', () => {
  it('formats durations cleanly for live timers and call log messages', () => {
    expect(formatCallDuration(0)).toBe('0:00');
    expect(formatCallDuration(65)).toBe('1:05');
    expect(formatCallDuration(3661)).toBe('1:01:01');
    expect(formatCallDurationWords(42)).toBe('42s');
    expect(formatCallDurationWords(252)).toBe('4m 12s');
    expect(formatCallDurationWords(3720)).toBe('1h 2m');
  });

  it('assigns strictly opposite polite roles for deterministic WebRTC perfect negotiation', () => {
    expect(isPolitePeer('alice@orga.com', 'bob@orga.com')).toBe(true);
    expect(isPolitePeer('bob@orga.com', 'alice@orga.com')).toBe(false);
    expect(isPolitePeer('ALICE@ORGA.COM', 'bob@orga.com')).toBe(true);
  });

  it('scales video resolution down as mesh participant count grows', () => {
    const twoPeer = getAdaptiveVideoConstraints(2);
    const fourPeer = getAdaptiveVideoConstraints(4);
    const sixPeer = getAdaptiveVideoConstraints(6);
    expect((twoPeer.height as { ideal: number }).ideal).toBe(720);
    expect((fourPeer.height as { ideal: number }).ideal).toBe(360);
    expect((sixPeer.height as { ideal: number }).ideal).toBe(270);
  });
});

describe('Direct 1-on-1 chat calling lifecycle & WebRTC signaling', () => {
  it('runs start -> bootstrap incoming -> join -> signal exchange -> media toggle -> leave with system call log', async () => {
    const { mock, ctx, actorOf } = setupHarness();
    const alice = actorOf('alice@orga.com');
    const bob = actorOf('bob@orga.com');

    const dm = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'create_direct_conversation',
      targetEmail: bob.email,
    })) as { conversation: { id: string } };
    const convId = dm.conversation.id;

    // 1. Alice initiates a voice call
    const started = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'call_start',
      conversationId: convId,
      callType: 'audio',
    })) as ChatCallStartResponse;

    expect(started.call.status).toBe('ringing');
    expect(started.call.mode).toBe('direct');
    expect(started.call.call_type).toBe('audio');
    expect(started.iceServers[0]?.urls).toBe('stun:stun.cloudflare.com:3478');
    expect(started.call.participants).toHaveLength(2);
    expect(started.call.participants.find((p) => p.employee_email === alice.email)?.status).toBe('joined');
    expect(started.call.participants.find((p) => p.employee_email === bob.email)?.status).toBe('ringing');

    // 2. Bob's bootstrap discovers the incoming call
    const bobBoot = (await handleDesktopChat(ctx, bob, 'org_A', {
      operation: 'bootstrap',
    })) as { incomingCalls: ChatCall[]; activeCallsByConv: Record<string, ChatCall> };
    expect(bobBoot.incomingCalls).toHaveLength(1);
    expect(bobBoot.incomingCalls[0]?.id).toBe(started.call.id);
    expect(bobBoot.activeCallsByConv[convId]?.id).toBe(started.call.id);

    // 3. Bob answers
    const joined = (await handleDesktopChat(ctx, bob, 'org_A', {
      operation: 'call_join',
      callId: started.call.id,
      videoEnabled: false,
    })) as ChatCallStartResponse;
    expect(joined.call.status).toBe('active');
    expect(joined.call.connected_at).toBeTruthy();
    expect(joined.call.peak_participants).toBe(2);

    // 4. WebRTC signaling: Alice sends offer + ICE to Bob
    await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'call_signal_send',
      callId: started.call.id,
      toEmail: bob.email,
      signalType: 'offer',
      payload: { sdp: { type: 'offer', sdp: 'v=0\r\nfake-offer' }, screenStreamId: null },
    });
    await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'call_signal_send',
      callId: started.call.id,
      toEmail: bob.email,
      signalType: 'ice',
      payload: { candidates: [{ candidate: 'candidate:1 1 UDP 1 127.0.0.1 5000 typ host' }] },
    });

    // Bob polls and consumes both signals exactly once in chronological order
    const bobPoll1 = (await handleDesktopChat(ctx, bob, 'org_A', {
      operation: 'call_poll',
      callId: started.call.id,
    })) as ChatCallPollResponse;
    expect(bobPoll1.signals).toHaveLength(2);
    expect(bobPoll1.signals[0]?.signal_type).toBe('offer');
    expect(bobPoll1.signals[1]?.signal_type).toBe('ice');
    expect(Date.parse(bobPoll1.signals[0]!.created_at)).toBeLessThanOrEqual(
      Date.parse(bobPoll1.signals[1]!.created_at),
    );

    const bobPoll2 = (await handleDesktopChat(ctx, bob, 'org_A', {
      operation: 'call_poll',
      callId: started.call.id,
    })) as ChatCallPollResponse;
    expect(bobPoll2.signals).toHaveLength(0);

    // 5. Alice enables camera & screen sharing mid-call (promotes call_type to video)
    const mediaRes = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'call_media_state',
      callId: started.call.id,
      videoEnabled: true,
      screenSharing: true,
    })) as { call: ChatCall; videoCapReached: boolean };
    expect(mediaRes.videoCapReached).toBe(false);
    expect(mediaRes.call.call_type).toBe('video');
    expect(mediaRes.call.participants.find((p) => p.employee_email === alice.email)?.screen_sharing).toBe(true);

    // 6. Alice hangs up -> direct call ends and logs a system message in conversation
    const left = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'call_leave',
      callId: started.call.id,
    })) as { ok: boolean; call: ChatCall };
    expect(left.ok).toBe(true);
    expect(left.call.status).toBe('ended');
    expect(mock.tables.chat_call_signals).toHaveLength(0);

    const sysMsgs = mock.tables.chat_messages.filter(
      (m) => m.conversation_id === convId && m.message_type === 'system',
    );
    expect(sysMsgs).toHaveLength(1);
    expect(String(sysMsgs[0]?.content)).toMatch(/Video call/i);
  });

  it('handles declining an incoming direct call and logs a declined system message', async () => {
    const { mock, ctx, actorOf } = setupHarness();
    const alice = actorOf('alice@orga.com');
    const bob = actorOf('bob@orga.com');

    const dm = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'create_direct_conversation',
      targetEmail: bob.email,
    })) as { conversation: { id: string } };

    const started = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'call_start',
      conversationId: dm.conversation.id,
      callType: 'video',
    })) as ChatCallStartResponse;

    const declined = (await handleDesktopChat(ctx, bob, 'org_A', {
      operation: 'call_decline',
      callId: started.call.id,
    })) as { ok: boolean; call: ChatCall };

    expect(declined.call.status).toBe('declined');
    const sysMsg = mock.tables.chat_messages.find(
      (m) => m.conversation_id === dm.conversation.id && m.message_type === 'system',
    );
    expect(String(sysMsg?.content)).toBe('Declined video call');
  });

  it('marks unanswered direct calls as missed after the 45s ring timeout', async () => {
    const { mock, ctx, actorOf } = setupHarness();
    const alice = actorOf('alice@orga.com');
    const bob = actorOf('bob@orga.com');

    const dm = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'create_direct_conversation',
      targetEmail: bob.email,
    })) as { conversation: { id: string } };

    const started = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'call_start',
      conversationId: dm.conversation.id,
      callType: 'audio',
    })) as ChatCallStartResponse;

    // Backdate started_at by 60 seconds
    const callRow = mock.tables.chat_calls.find((c) => c.id === started.call.id)!;
    callRow.started_at = new Date(Date.now() - 60_000).toISOString();

    const polled = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'call_poll',
      callId: started.call.id,
    })) as ChatCallPollResponse;

    expect(polled.call?.status).toBe('missed');
    const sysMsg = mock.tables.chat_messages.find(
      (m) => m.conversation_id === dm.conversation.id && m.message_type === 'system',
    );
    expect(String(sysMsg?.content)).toBe('Missed voice call');
  });
});

describe('Group calls, mesh camera cap, org isolation & admin policies', () => {
  it('keeps group call alive when one member leaves, enforces host end-for-all, and caps simultaneous cameras', async () => {
    const { ctx, actorOf } = setupHarness();
    const members = [
      'alice@orga.com',
      'bob@orga.com',
      'cara@orga.com',
      'dan@orga.com',
      'eve@orga.com',
      'frank@orga.com',
      'grace@orga.com',
    ].map(actorOf);

    const group = (await handleDesktopChat(ctx, members[0]!, 'org_A', {
      operation: 'create_group_conversation',
      name: 'Engineering Standup',
      memberIds: members.slice(1).map((m) => m.email),
    })) as { conversation: { id: string } };

    const started = (await handleDesktopChat(ctx, members[0]!, 'org_A', {
      operation: 'call_start',
      conversationId: group.conversation.id,
      callType: 'video',
    })) as ChatCallStartResponse;
    expect(started.call.mode).toBe('group');

    // Join 5 more members with video (total 6 cameras = MAX_MESH_VIDEO_SENDERS)
    for (let i = 1; i < MAX_MESH_VIDEO_SENDERS; i++) {
      const joinRes = (await handleDesktopChat(ctx, members[i]!, 'org_A', {
        operation: 'call_join',
        callId: started.call.id,
        videoEnabled: true,
      })) as ChatCallStartResponse;
      expect(joinRes.videoCapReached).toBe(false);
    }

    // 7th member requesting video joins audio-first gracefully with videoCapReached = true
    const seventh = (await handleDesktopChat(ctx, members[6]!, 'org_A', {
      operation: 'call_join',
      callId: started.call.id,
      videoEnabled: true,
    })) as ChatCallStartResponse;
    expect(seventh.videoCapReached).toBe(true);
    expect(seventh.call.participants.find((p) => p.employee_email === members[6]!.email)?.video_enabled).toBe(false);
    expect(seventh.call.peak_participants).toBe(7);

    // Non-host member cannot end group call for everyone
    await expect(
      handleDesktopChat(ctx, members[1]!, 'org_A', {
        operation: 'call_end',
        callId: started.call.id,
      }),
    ).rejects.toMatchObject({ status: 403 });

    // One member leaving does NOT end the group call
    const bobLeft = (await handleDesktopChat(ctx, members[1]!, 'org_A', {
      operation: 'call_leave',
      callId: started.call.id,
    })) as { call: ChatCall };
    expect(bobLeft.call.status).toBe('active');

    // Host can end the group call for everyone
    const ended = (await handleDesktopChat(ctx, members[0]!, 'org_A', {
      operation: 'call_end',
      callId: started.call.id,
    })) as { call: ChatCall };
    expect(ended.call.status).toBe('ended');
  });

  it('blocks cross-organisation access and non-members from joining or signaling calls', async () => {
    const { ctx, actorOf } = setupHarness();
    const alice = actorOf('alice@orga.com');
    const bob = actorOf('bob@orga.com');
    const hank = actorOf('hank@orga.com'); // same org, NOT in DM
    const zoe = actorOf('zoe@orgb.com'); // different org

    const dm = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'create_direct_conversation',
      targetEmail: bob.email,
    })) as { conversation: { id: string } };

    const started = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'call_start',
      conversationId: dm.conversation.id,
      callType: 'audio',
    })) as ChatCallStartResponse;

    // Cross-org join rejected
    await expect(
      handleDesktopChat(ctx, zoe, 'org_B', {
        operation: 'call_join',
        callId: started.call.id,
      }),
    ).rejects.toMatchObject({ status: 404 });

    // Same-org non-member join & signal rejected
    await expect(
      handleDesktopChat(ctx, hank, 'org_A', {
        operation: 'call_join',
        callId: started.call.id,
      }),
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      handleDesktopChat(ctx, hank, 'org_A', {
        operation: 'call_signal_send',
        callId: started.call.id,
        toEmail: alice.email,
        signalType: 'offer',
        payload: { sdp: { type: 'offer', sdp: 'v=0' } },
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('enforces admin org call policies, per-employee can_make_calls, and exposes call stats', async () => {
    const { ctx, actorOf } = setupHarness();
    const admin = actorOf('admin@orga.com');
    const alice = actorOf('alice@orga.com');
    const bob = actorOf('bob@orga.com');

    const dm = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'create_direct_conversation',
      targetEmail: bob.email,
    })) as { conversation: { id: string } };

    // Disable video calls only
    await handleAdminChat(ctx, admin, 'org_A', {
      operation: 'update_settings',
      settings: { allow_calls: true, allow_video_calls: false },
    });

    await expect(
      handleDesktopChat(ctx, alice, 'org_A', {
        operation: 'call_start',
        conversationId: dm.conversation.id,
        callType: 'video',
      }),
    ).rejects.toMatchObject({ status: 403 });

    // Voice call still succeeds
    const voiceCall = (await handleDesktopChat(ctx, alice, 'org_A', {
      operation: 'call_start',
      conversationId: dm.conversation.id,
      callType: 'audio',
    })) as ChatCallStartResponse;
    expect(voiceCall.call.call_type).toBe('audio');

    // Admin overview reports 1 active call and 1 total call
    const overview = (await handleAdminChat(ctx, admin, 'org_A', {
      operation: 'overview',
    })) as { stats: { totalCalls: number; activeCalls: number }; employees: Array<{ email: string; can_make_calls: boolean }> };
    expect(overview.stats.totalCalls).toBe(1);
    expect(overview.stats.activeCalls).toBe(1);

    await handleDesktopChat(ctx, alice, 'org_A', { operation: 'call_end', callId: voiceCall.call.id });

    // Disable calling for Alice specifically
    await handleAdminChat(ctx, admin, 'org_A', {
      operation: 'update_employee_permissions',
      employeeEmail: alice.email,
      can_make_calls: false,
    });

    await expect(
      handleDesktopChat(ctx, alice, 'org_A', {
        operation: 'call_start',
        conversationId: dm.conversation.id,
        callType: 'audio',
      }),
    ).rejects.toMatchObject({ status: 403 });

    // Bob can still place calls
    const bobCall = (await handleDesktopChat(ctx, bob, 'org_A', {
      operation: 'call_start',
      conversationId: dm.conversation.id,
      callType: 'audio',
    })) as ChatCallStartResponse;
    expect(bobCall.call.initiated_by).toBe(bob.email);
    await handleDesktopChat(ctx, bob, 'org_A', { operation: 'call_end', callId: bobCall.call.id });

    // Disable calls org-wide
    await handleAdminChat(ctx, admin, 'org_A', {
      operation: 'update_settings',
      settings: { allow_calls: false },
    });

    await expect(
      handleDesktopChat(ctx, bob, 'org_A', {
        operation: 'call_start',
        conversationId: dm.conversation.id,
        callType: 'audio',
      }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
