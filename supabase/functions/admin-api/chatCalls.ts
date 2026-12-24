import type { ChatActor, ChatHelpers } from './chat.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RING_TIMEOUT_MS = 45_000
const HEARTBEAT_TIMEOUT_MS = 30_000
const MAX_MESH_VIDEO_SENDERS = 6
const MAX_SIGNAL_PAYLOAD_BYTES = 65_536
const MAX_SIGNALS_PER_MINUTE = 120
const MAX_ICE_CANDIDATES_PER_SIGNAL = 50

const VALID_SIGNAL_TYPES = new Set(['offer', 'answer', 'ice', 'renegotiate'])
const VALID_SDP_TYPES = new Set(['offer', 'answer', 'pranswer', 'rollback'])

function validateAndSanitizeSignalPayload(
  signalType: string,
  payload: Record<string, unknown>,
  fail: (status: number, message: string) => never,
): Record<string, unknown> {
  if (signalType === 'offer' || signalType === 'answer' || signalType === 'renegotiate') {
    const rawSdp = payload.sdp
    if (!rawSdp || typeof rawSdp !== 'object' || Array.isArray(rawSdp)) {
      fail(400, 'Valid SDP description is required')
    }
    const sdpObj = rawSdp as Record<string, unknown>
    const sdpType = typeof sdpObj.type === 'string' ? sdpObj.type : ''
    const sdpText = typeof sdpObj.sdp === 'string' ? sdpObj.sdp : ''
    if (!VALID_SDP_TYPES.has(sdpType) || !sdpText.startsWith('v=0') || sdpText.length > 60_000) {
      fail(400, 'Invalid SDP description')
    }
    const sanitized: Record<string, unknown> = {
      sdp: { type: sdpType, sdp: sdpText },
    }
    if (payload.screenStreamId !== undefined) {
      if (payload.screenStreamId !== null && (typeof payload.screenStreamId !== 'string' || payload.screenStreamId.length > 128)) {
        fail(400, 'Invalid screenStreamId')
      }
      sanitized.screenStreamId = payload.screenStreamId
    }
    return sanitized
  }

  const sanitizeCandidate = (raw: unknown) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      fail(400, 'Invalid ICE candidate entry')
    }
    const obj = raw as Record<string, unknown>
    if (typeof obj.candidate !== 'string' || obj.candidate.length > 2048) {
      fail(400, 'Invalid ICE candidate string')
    }
    const out: Record<string, unknown> = { candidate: obj.candidate }
    if (obj.sdpMid !== undefined) {
      if (obj.sdpMid !== null && (typeof obj.sdpMid !== 'string' || obj.sdpMid.length > 128)) {
        fail(400, 'Invalid ICE sdpMid')
      }
      out.sdpMid = obj.sdpMid
    }
    if (obj.sdpMLineIndex !== undefined) {
      if (obj.sdpMLineIndex !== null && (!Number.isInteger(obj.sdpMLineIndex) || Number(obj.sdpMLineIndex) < 0 || Number(obj.sdpMLineIndex) > 64)) {
        fail(400, 'Invalid ICE sdpMLineIndex')
      }
      out.sdpMLineIndex = obj.sdpMLineIndex
    }
    if (obj.usernameFragment !== undefined) {
      if (obj.usernameFragment !== null && (typeof obj.usernameFragment !== 'string' || obj.usernameFragment.length > 128)) {
        fail(400, 'Invalid ICE usernameFragment')
      }
      out.usernameFragment = obj.usernameFragment
    }
    return out
  }

  // ICE candidate batch or single candidate
  if (Array.isArray(payload.candidates)) {
    if (payload.candidates.length === 0 || payload.candidates.length > MAX_ICE_CANDIDATES_PER_SIGNAL) {
      fail(400, 'Invalid ICE candidates batch')
    }
    return { candidates: payload.candidates.map(sanitizeCandidate) }
  }
  if (payload.candidate && typeof payload.candidate === 'object' && !Array.isArray(payload.candidate)) {
    return { candidate: sanitizeCandidate(payload.candidate) }
  }
  fail(400, 'ICE signal must include candidate or candidates')
}

function normEmail(email: string): string {
  return email.trim().toLowerCase()
}

function formatDurationWords(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = safe % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`
  return `${s}s`
}

export interface CallOrgSettings {
  chat_enabled: boolean
  allow_calls?: boolean
  allow_video_calls?: boolean
}

export interface CallEmployeePerms {
  chat_enabled: boolean
  can_make_calls?: boolean
}

export interface CallContext {
  ctx: ChatHelpers
  actor: ChatActor
  orgId: string
  orgSettings: CallOrgSettings
  myPerms: CallEmployeePerms
  requireActiveMembership: (
    ctx: ChatHelpers,
    orgId: string,
    actorEmail: string,
    conversationId: string,
  ) => Promise<{ conv: Record<string, unknown>; member: Record<string, unknown> }>
  loadUserNames: (ctx: ChatHelpers, orgId: string) => Promise<Map<string, string>>
  getIceServers: () => Array<{ urls: string | string[]; username?: string; credential?: string }>
}

async function postCallSystemMessage(
  ctx: ChatHelpers,
  orgId: string,
  call: Record<string, unknown>,
  status: string,
  senderEmail: string,
) {
  const callId = String(call.id)
  const conversationId = String(call.conversation_id)
  const isVideo = call.call_type === 'video'
  const isGroup = call.mode === 'group'
  const label = isGroup ? (isVideo ? 'Group video call' : 'Group voice call') : isVideo ? 'Video call' : 'Voice call'

  let content = `${label} ended`
  if (status === 'missed') {
    content = isVideo ? 'Missed video call' : 'Missed voice call'
  } else if (status === 'declined') {
    content = isVideo ? 'Declined video call' : 'Declined voice call'
  } else if (call.connected_at) {
    const startMs = Date.parse(String(call.connected_at))
    const endMs = call.ended_at ? Date.parse(String(call.ended_at)) : Date.now()
    const durSec = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(1, Math.round((endMs - startMs) / 1000)) : 0
    content = durSec > 0 ? `${label} · ${formatDurationWords(durSec)}` : `${label} ended`
  }

  const nowIso = new Date().toISOString()
  const dedupKey = `call-log:${callId}`
  try {
    const inserted = await ctx.db
      .from('chat_messages')
      .upsert(
        {
          conversation_id: conversationId,
          organization_id: orgId,
          sender_email: normEmail(senderEmail),
          client_message_id: dedupKey,
          content,
          message_type: 'system',
        },
        { onConflict: 'conversation_id,sender_email,client_message_id', ignoreDuplicates: true },
      )
      .select('id,created_at')
      .maybeSingle()

    const msgCreatedAt = String(inserted?.data?.created_at ?? nowIso)
    await ctx.db
      .from('chat_conversations')
      .update({
        last_message_at: msgCreatedAt,
        last_message_preview: content.slice(0, 120),
        updated_at: nowIso,
      })
      .eq('id', conversationId)
      .eq('organization_id', orgId)
  } catch {
    // Do not fail call teardown if logging the system bubble hits a race
  }
}

async function hydrateCall(
  ctx: ChatHelpers,
  orgId: string,
  call: Record<string, unknown>,
  nameMap?: Map<string, string>,
  convNameMap?: Map<string, string | null>,
  prefetchedParts?: Array<Record<string, unknown>>,
) {
  const callId = String(call.id)
  const parts =
    prefetchedParts ??
    ((ctx.checked(
      await ctx.db
        .from('chat_call_participants')
        .select('*')
        .eq('call_id', callId)
        .eq('organization_id', orgId)
        .order('created_at', { ascending: true }),
    ) ?? []) as Array<Record<string, unknown>>)

  const initiator = normEmail(String(call.initiated_by))
  const convId = String(call.conversation_id)

  return {
    id: callId,
    organization_id: orgId,
    conversation_id: convId,
    conversation_name: convNameMap?.get(convId) ?? null,
    call_type: String(call.call_type),
    mode: String(call.mode),
    status: String(call.status),
    initiated_by: initiator,
    initiated_by_name: nameMap?.get(initiator) ?? initiator,
    started_at: String(call.started_at ?? call.created_at),
    connected_at: call.connected_at ? String(call.connected_at) : null,
    ended_at: call.ended_at ? String(call.ended_at) : null,
    end_reason: call.end_reason ? String(call.end_reason) : null,
    peak_participants: Number(call.peak_participants ?? 1),
    participants: parts.map((p) => {
      const em = normEmail(String(p.employee_email))
      return {
        id: String(p.id),
        call_id: callId,
        organization_id: orgId,
        employee_email: em,
        name: nameMap?.get(em) ?? em,
        status: String(p.status),
        audio_muted: Boolean(p.audio_muted),
        video_enabled: Boolean(p.video_enabled),
        screen_sharing: Boolean(p.screen_sharing),
        joined_at: p.joined_at ? String(p.joined_at) : null,
        left_at: p.left_at ? String(p.left_at) : null,
        last_heartbeat_at: String(p.last_heartbeat_at ?? p.created_at),
      }
    }),
  }
}

async function finalizeCall(
  ctx: ChatHelpers,
  orgId: string,
  call: Record<string, unknown>,
  nextStatus: 'ended' | 'missed' | 'declined',
  endReason: string,
  actorEmail: string,
): Promise<Record<string, unknown>> {
  const callId = String(call.id)
  const nowIso = new Date().toISOString()
  const updated = ctx.checked(
    await ctx.db
      .from('chat_calls')
      .update({
        status: nextStatus,
        ended_at: nowIso,
        end_reason: endReason,
        updated_at: nowIso,
      })
      .eq('id', callId)
      .eq('organization_id', orgId)
      .in('status', ['ringing', 'active'])
      .select('*')
      .maybeSingle(),
  ) as Record<string, unknown> | null

  if (!updated) {
    // Another request already finalized this call
    const current = ctx.checked(
      await ctx.db
        .from('chat_calls')
        .select('*')
        .eq('id', callId)
        .eq('organization_id', orgId)
        .maybeSingle(),
    )
    return (current as Record<string, unknown>) ?? { ...call, status: nextStatus, ended_at: nowIso, end_reason: endReason }
  }

  // Mark any still-ringing or joined participants accordingly
  await ctx.db
    .from('chat_call_participants')
    .update({
      status: nextStatus === 'missed' ? 'missed' : 'left',
      video_enabled: false,
      screen_sharing: false,
      left_at: nowIso,
    })
    .eq('call_id', callId)
    .eq('organization_id', orgId)
    .in('status', ['ringing', 'joined'])

  // Clean up unconsumed signals for this finished call
  await ctx.db
    .from('chat_call_signals')
    .delete()
    .eq('call_id', callId)
    .eq('organization_id', orgId)

  await postCallSystemMessage(ctx, orgId, updated, nextStatus, String(updated.initiated_by ?? actorEmail))
  return updated
}

/**
 * Cleans up stale participants (missed heartbeats) and unanswered ringing timeouts
 * on a single active/ringing call.
 */
export async function reconcileCall(
  ctx: ChatHelpers,
  orgId: string,
  call: Record<string, unknown>,
  nowMs = Date.now(),
  prefetchedParts?: Array<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  if (call.status !== 'ringing' && call.status !== 'active') return call

  const callId = String(call.id)
  const parts =
    prefetchedParts ??
    ((ctx.checked(
      await ctx.db
        .from('chat_call_participants')
        .select('*')
        .eq('call_id', callId)
        .eq('organization_id', orgId)
        .order('created_at', { ascending: true }),
    ) ?? []) as Array<Record<string, unknown>>)

  const nowIso = new Date(nowMs).toISOString()
  const staleParticipantIds: string[] = []

  for (const p of parts) {
    if (p.status === 'joined') {
      const hbMs = Date.parse(String(p.last_heartbeat_at ?? p.joined_at ?? p.created_at))
      if (Number.isFinite(hbMs) && nowMs - hbMs > HEARTBEAT_TIMEOUT_MS) {
        staleParticipantIds.push(String(p.id))
        p.status = 'left'
        p.video_enabled = false
        p.screen_sharing = false
        p.left_at = nowIso
      }
    }
  }
  const mutatedParts = staleParticipantIds.length > 0
  if (mutatedParts) {
    await ctx.db
      .from('chat_call_participants')
      .update({
        status: 'left',
        video_enabled: false,
        screen_sharing: false,
        left_at: nowIso,
      })
      .in('id', staleParticipantIds)
      .eq('organization_id', orgId)
  }

  const joined = parts.filter((p) => p.status === 'joined')
  const ringing = parts.filter((p) => p.status === 'ringing')
  const startedMs = Date.parse(String(call.started_at ?? call.created_at))

  // Unanswered call ringing timeout
  if (call.status === 'ringing' && Number.isFinite(startedMs) && nowMs - startedMs > RING_TIMEOUT_MS) {
    if (call.mode === 'direct' || joined.length <= 1) {
      return await finalizeCall(ctx, orgId, call, 'missed', 'no_answer', String(call.initiated_by))
    }
  }

  // Everyone left
  if (joined.length === 0) {
    const nextStatus = call.connected_at ? 'ended' : 'missed'
    return await finalizeCall(ctx, orgId, call, nextStatus, 'all_left', String(call.initiated_by))
  }

  // Direct call where the other party already left/declined/timed out after connection
  if (call.mode === 'direct' && call.status === 'active' && joined.length <= 1 && ringing.length === 0) {
    return await finalizeCall(ctx, orgId, call, 'ended', 'peer_disconnected', String(call.initiated_by))
  }

  // If initiator dropped out while direct call was still ringing
  if (mutatedParts && call.mode === 'direct' && call.status === 'ringing' && joined.length === 0) {
    return await finalizeCall(ctx, orgId, call, 'missed', 'caller_disconnected', String(call.initiated_by))
  }

  return call
}

/**
 * Removes a user from any active/ringing calls in an organization (optionally scoped to one conversation)
 * and finalizes calls that can no longer continue. Called on employee suspend/delete, session revoke,
 * and group removal/leave.
 */
export async function cleanupUserCalls(
  ctx: Pick<ChatHelpers, 'db' | 'checked'>,
  orgId: string,
  userEmail: string,
  conversationId?: string,
): Promise<void> {
  const normalized = normEmail(userEmail)
  if (!normalized) return
  try {
    const activeParts = (ctx.checked(
      await ctx.db
        .from('chat_call_participants')
        .select('id,call_id,status')
        .eq('organization_id', orgId)
        .eq('employee_email', normalized)
        .in('status', ['ringing', 'joined']),
    ) ?? []) as Array<{ id: string; call_id: string; status: string }>

    if (activeParts.length === 0) return

    const candidateCallIds = [...new Set(activeParts.map((p) => String(p.call_id)))]
    let callQuery = ctx.db
      .from('chat_calls')
      .select('*')
      .eq('organization_id', orgId)
      .in('id', candidateCallIds)
      .in('status', ['ringing', 'active'])
    if (conversationId) callQuery = callQuery.eq('conversation_id', conversationId)

    const liveCalls = (ctx.checked(await callQuery) ?? []) as Array<Record<string, unknown>>
    const targetCallIds = conversationId
      ? new Set(liveCalls.map((c) => String(c.id)))
      : new Set(candidateCallIds)

    if (targetCallIds.size === 0) return
    const targetIdsArr = [...targetCallIds]
    const nowIso = new Date().toISOString()

    await ctx.db
      .from('chat_call_participants')
      .update({
        status: 'left',
        video_enabled: false,
        screen_sharing: false,
        left_at: nowIso,
      })
      .eq('organization_id', orgId)
      .eq('employee_email', normalized)
      .in('call_id', targetIdsArr)
      .in('status', ['ringing', 'joined'])

    await ctx.db
      .from('chat_call_signals')
      .delete()
      .eq('organization_id', orgId)
      .in('call_id', targetIdsArr)
      .eq('from_email', normalized)
    await ctx.db
      .from('chat_call_signals')
      .delete()
      .eq('organization_id', orgId)
      .in('call_id', targetIdsArr)
      .eq('to_email', normalized)

    if (liveCalls.length === 0) return
    const allCallParts = (ctx.checked(
      await ctx.db
        .from('chat_call_participants')
        .select('*')
        .eq('organization_id', orgId)
        .in('call_id', liveCalls.map((c) => String(c.id))),
    ) ?? []) as Array<Record<string, unknown>>
    const partsByCall = new Map<string, Array<Record<string, unknown>>>()
    for (const p of allCallParts) {
      const cid = String(p.call_id)
      const list = partsByCall.get(cid)
      if (list) list.push(p)
      else partsByCall.set(cid, [p])
    }

    const fullCtx: ChatHelpers = {
      db: ctx.db,
      checked: ctx.checked,
      fail: (_s, m) => {
        throw new Error(m)
      },
    }
    for (const call of liveCalls) {
      const parts = partsByCall.get(String(call.id)) ?? []
      const remainingJoined = parts.filter((p) => p.status === 'joined')
      const remainingRinging = parts.filter((p) => p.status === 'ringing')
      if (remainingJoined.length === 0) {
        const nextStatus = call.connected_at ? 'ended' : 'missed'
        await finalizeCall(fullCtx, orgId, call, nextStatus, 'participant_removed', normalized)
      } else if (call.mode === 'direct' && remainingJoined.length <= 1 && remainingRinging.length === 0) {
        const nextStatus = call.connected_at ? 'ended' : 'missed'
        await finalizeCall(fullCtx, orgId, call, nextStatus, 'participant_removed', normalized)
      }
    }
  } catch {
    // Best-effort cleanup so rolling migrations without chat_calls do not fail user lifecycle actions
  }
}

/**
 * Ends all active/ringing calls for an organization (e.g., when organization is deactivated).
 */
export async function cleanupOrgCalls(
  ctx: Pick<ChatHelpers, 'db' | 'checked'>,
  orgId: string,
): Promise<void> {
  try {
    const nowIso = new Date().toISOString()
    const ended = (ctx.checked(
      await ctx.db
        .from('chat_calls')
        .update({ status: 'ended', ended_at: nowIso, end_reason: 'org_deactivated', updated_at: nowIso })
        .eq('organization_id', orgId)
        .in('status', ['ringing', 'active'])
        .select('id'),
    ) ?? []) as Array<{ id: string }>
    if (ended.length === 0) return
    const callIds = ended.map((c) => String(c.id))
    await ctx.db
      .from('chat_call_participants')
      .update({ status: 'left', video_enabled: false, screen_sharing: false, left_at: nowIso })
      .eq('organization_id', orgId)
      .in('call_id', callIds)
      .in('status', ['ringing', 'joined'])
    await ctx.db
      .from('chat_call_signals')
      .delete()
      .eq('organization_id', orgId)
      .in('call_id', callIds)
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Fetches live active/ringing calls for the user's conversations (used by bootstrap & inbox poll).
 * Batches all participant fetches into a single O(1) query to eliminate N+1 DB round-trips.
 */
export async function loadActiveCallsForUser(
  ctx: ChatHelpers,
  orgId: string,
  actorEmail: string,
  convIds: string[],
  nameMap: Map<string, string>,
  convNameMap: Map<string, string | null>,
) {
  if (convIds.length === 0) {
    return {
      activeCallsByConv: {} as Record<string, Record<string, unknown>>,
      incomingCalls: [] as Array<Record<string, unknown>>,
    }
  }

  const rows = (ctx.checked(
    await ctx.db
      .from('chat_calls')
      .select('*')
      .eq('organization_id', orgId)
      .in('conversation_id', convIds)
      .in('status', ['ringing', 'active'])
      .order('created_at', { ascending: false }),
  ) ?? []) as Array<Record<string, unknown>>

  const activeCallsByConv: Record<string, Record<string, unknown>> = {}
  const incomingCalls: Array<Record<string, unknown>> = []
  if (rows.length === 0) return { activeCallsByConv, incomingCalls }

  // Single batched query for all participants across all active/ringing calls (eliminates 2N N+1 queries)
  const callIds = rows.map((r) => String(r.id))
  const allParts = (ctx.checked(
    await ctx.db
      .from('chat_call_participants')
      .select('*')
      .eq('organization_id', orgId)
      .in('call_id', callIds)
      .order('created_at', { ascending: true }),
  ) ?? []) as Array<Record<string, unknown>>

  const partsByCallId = new Map<string, Array<Record<string, unknown>>>()
  for (const p of allParts) {
    const cid = String(p.call_id)
    const list = partsByCallId.get(cid)
    if (list) list.push(p)
    else partsByCallId.set(cid, [p])
  }

  const nowMs = Date.now()
  for (const rawCall of rows) {
    const cid = String(rawCall.id)
    const callParts = partsByCallId.get(cid) ?? []
    const reconciled = await reconcileCall(ctx, orgId, rawCall, nowMs, callParts)
    if (reconciled.status !== 'ringing' && reconciled.status !== 'active') continue

    const hydrated = await hydrateCall(ctx, orgId, reconciled, nameMap, convNameMap, callParts)
    activeCallsByConv[hydrated.conversation_id] = hydrated

    const myPart = hydrated.participants.find((p) => p.employee_email === actorEmail)
    if (myPart && myPart.status === 'ringing' && hydrated.initiated_by !== actorEmail) {
      incomingCalls.push(hydrated)
    }
  }

  return { activeCallsByConv, incomingCalls }
}

export async function handleDesktopChatCall(
  callCtx: CallContext,
  operation: string,
  body: Record<string, unknown>,
) {
  const { ctx, actor, orgId, orgSettings, myPerms, requireActiveMembership, loadUserNames, getIceServers } = callCtx
  const actorEmail = normEmail(actor.email)

  function assertCallsAllowed(requireVideo = false) {
    if (!orgSettings.chat_enabled || !myPerms.chat_enabled) {
      ctx.fail(403, 'Chat is disabled by your organisation administrator')
    }
    if (orgSettings.allow_calls === false) {
      ctx.fail(403, 'Calls are disabled by your organisation policy')
    }
    if (myPerms.can_make_calls === false) {
      ctx.fail(403, 'You do not have permission to place or join calls')
    }
    if (requireVideo && orgSettings.allow_video_calls === false) {
      ctx.fail(403, 'Video calls are disabled by your organisation policy')
    }
  }

  async function loadCallAndVerifyMember(callIdRaw: unknown) {
    const callId = String(callIdRaw ?? '').trim()
    if (!UUID_RE.test(callId)) ctx.fail(400, 'Invalid call ID')
    const call = ctx.checked(
      await ctx.db
        .from('chat_calls')
        .select('*')
        .eq('id', callId)
        .eq('organization_id', orgId)
        .maybeSingle(),
    ) as Record<string, unknown> | null
    if (!call) ctx.fail(404, 'Call not found in your organisation')
    const { conv, member } = await requireActiveMembership(ctx, orgId, actorEmail, String(call.conversation_id))
    return { call, conv, member }
  }

  if (operation === 'call_start') {
    const callType = body.callType === 'video' ? 'video' : 'audio'
    assertCallsAllowed(callType === 'video')

    const conversationId = String(body.conversationId ?? '').trim()
    const { conv } = await requireActiveMembership(ctx, orgId, actorEmail, conversationId)
    if (conv.archived_at) ctx.fail(403, 'Cannot start a call in an archived conversation')

    const nameMap = await loadUserNames(ctx, orgId)
    const convNameMap = new Map<string, string | null>([[conversationId, conv.name ? String(conv.name) : null]])

    async function autoJoinExistingCall(
      reconciled: Record<string, unknown>,
      wantVideo: boolean,
      audioMuted: boolean,
      convNameMap: Map<string, string | null>,
      nameMap: Map<string, string>,
    ) {
      const nowIso = new Date().toISOString()
      const parts = (ctx.checked(
        await ctx.db
          .from('chat_call_participants')
          .select('*')
          .eq('call_id', reconciled.id)
          .eq('organization_id', orgId)
          .order('created_at', { ascending: true }),
      ) ?? []) as Array<Record<string, unknown>>

      const currentVideoCount = parts.filter(
        (p) => p.status === 'joined' && p.video_enabled && normEmail(String(p.employee_email)) !== actorEmail,
      ).length
      const allowVideoSlot = wantVideo && orgSettings.allow_video_calls !== false && currentVideoCount < MAX_MESH_VIDEO_SENDERS
      const videoCapReached = wantVideo && !allowVideoSlot

      const upsertedPart = ctx.checked(
        await ctx.db
          .from('chat_call_participants')
          .upsert(
            {
              call_id: reconciled.id,
              organization_id: orgId,
              employee_email: actorEmail,
              status: 'joined',
              audio_muted: audioMuted,
              video_enabled: allowVideoSlot,
              screen_sharing: false,
              joined_at: nowIso,
              left_at: null,
              last_heartbeat_at: nowIso,
            },
            { onConflict: 'call_id,employee_email' },
          )
          .select('*')
          .maybeSingle(),
      ) as Record<string, unknown> | null

      const nextParts = parts.filter((p) => normEmail(String(p.employee_email)) !== actorEmail)
      if (upsertedPart) nextParts.push(upsertedPart)

      const joinedCount = nextParts.filter((p) => p.status === 'joined').length
      const nextCallStatus = joinedCount >= 2 || reconciled.status === 'active' ? 'active' : String(reconciled.status)
      const updatedCall = ctx.checked(
        await ctx.db
          .from('chat_calls')
          .update({
            status: nextCallStatus,
            connected_at: reconciled.connected_at ?? (nextCallStatus === 'active' ? nowIso : null),
            peak_participants: Math.max(Number(reconciled.peak_participants ?? 1), joinedCount),
            updated_at: nowIso,
          })
          .eq('id', reconciled.id)
          .eq('organization_id', orgId)
          .in('status', ['ringing', 'active'])
          .select('*')
          .maybeSingle(),
      )
      if (!updatedCall) {
        await ctx.db
          .from('chat_call_participants')
          .update({ status: 'left', video_enabled: false, screen_sharing: false, left_at: nowIso })
          .eq('call_id', reconciled.id)
          .eq('organization_id', orgId)
          .eq('employee_email', actorEmail)
        ctx.fail(409, 'This call has already ended')
      }

      return {
        call: await hydrateCall(ctx, orgId, updatedCall, nameMap, convNameMap, upsertedPart ? nextParts : undefined),
        iceServers: getIceServers(),
        maxVideoSenders: MAX_MESH_VIDEO_SENDERS,
        videoCapReached,
      }
    }

    // Check for an existing active/ringing call in this conversation
    const existingRows = (ctx.checked(
      await ctx.db
        .from('chat_calls')
        .select('*')
        .eq('organization_id', orgId)
        .eq('conversation_id', conversationId)
        .in('status', ['ringing', 'active'])
        .limit(5),
    ) ?? []) as Array<Record<string, unknown>>

    for (const existing of existingRows) {
      const reconciled = await reconcileCall(ctx, orgId, existing)
      if (reconciled.status === 'ringing' || reconciled.status === 'active') {
        return await autoJoinExistingCall(reconciled, callType === 'video', false, convNameMap, nameMap)
      }
    }

    // Load active conversation members to ring
    const members = (ctx.checked(
      await ctx.db
        .from('chat_conversation_members')
        .select('employee_email')
        .eq('conversation_id', conversationId)
        .eq('organization_id', orgId)
        .is('removed_at', null),
    ) ?? []) as Array<{ employee_email: string }>

    const uniqueEmails = [...new Set(members.map((m) => normEmail(m.employee_email)))]
    const others = uniqueEmails.filter((em) => em !== actorEmail && nameMap.has(em))
    if (conv.type === 'direct' && others.length === 0) {
      ctx.fail(400, 'No active recipient available to call in this conversation')
    }

    const nowIso = new Date().toISOString()
    const insertRes = await ctx.db
      .from('chat_calls')
      .insert({
        organization_id: orgId,
        conversation_id: conversationId,
        call_type: callType,
        mode: conv.type === 'group' ? 'group' : 'direct',
        status: 'ringing',
        initiated_by: actorEmail,
        started_at: nowIso,
        connected_at: null,
        ended_at: null,
        end_reason: null,
        peak_participants: 1,
      })
      .select('*')
      .single()

    if (insertRes.error?.code === '23505') {
      // Simultaneous call_start race: auto-join the winning active call instead of returning 409
      const winner = ctx.checked(
        await ctx.db
          .from('chat_calls')
          .select('*')
          .eq('organization_id', orgId)
          .eq('conversation_id', conversationId)
          .in('status', ['ringing', 'active'])
          .limit(1)
          .maybeSingle(),
      ) as Record<string, unknown> | null
      if (winner) {
        return await autoJoinExistingCall(winner, callType === 'video', false, convNameMap, nameMap)
      }
      ctx.fail(409, 'A call is already active in this conversation. Try joining it.')
    }
    const call = ctx.checked(insertRes) as Record<string, unknown>

    const participantRows = [
      {
        call_id: call.id,
        organization_id: orgId,
        employee_email: actorEmail,
        status: 'joined',
        audio_muted: false,
        video_enabled: callType === 'video',
        screen_sharing: false,
        joined_at: nowIso,
        left_at: null,
        last_heartbeat_at: nowIso,
      },
      ...others.map((em) => ({
        call_id: call.id,
        organization_id: orgId,
        employee_email: em,
        status: 'ringing',
        audio_muted: false,
        video_enabled: false,
        screen_sharing: false,
        joined_at: null,
        left_at: null,
        last_heartbeat_at: nowIso,
      })),
    ]

    ctx.checked(await ctx.db.from('chat_call_participants').insert(participantRows))

    await ctx.db.from('chat_audit_events').insert({
      organization_id: orgId,
      actor_email: actorEmail,
      action: 'call_started',
      target_type: 'chat_call',
      target_id: String(call.id),
      metadata: { conversation_id: conversationId, call_type: callType, mode: conv.type },
    })

    return {
      call: await hydrateCall(ctx, orgId, call, nameMap, convNameMap),
      iceServers: getIceServers(),
      maxVideoSenders: MAX_MESH_VIDEO_SENDERS,
      videoCapReached: false,
    }
  }

  if (operation === 'call_join') {
    const wantVideo = body.videoEnabled === true
    assertCallsAllowed(wantVideo)

    const { call, conv } = await loadCallAndVerifyMember(body.callId)
    if (conv.archived_at) ctx.fail(403, 'Cannot join a call in an archived conversation')
    const reconciled = await reconcileCall(ctx, orgId, call)
    if (reconciled.status !== 'ringing' && reconciled.status !== 'active') {
      ctx.fail(409, 'This call has already ended')
    }

    const parts = (ctx.checked(
      await ctx.db
        .from('chat_call_participants')
        .select('*')
        .eq('call_id', reconciled.id)
        .eq('organization_id', orgId),
    ) ?? []) as Array<Record<string, unknown>>

    const activeVideoOthers = parts.filter(
      (p) => p.status === 'joined' && p.video_enabled && normEmail(String(p.employee_email)) !== actorEmail,
    ).length
    const allowVideoSlot = wantVideo && activeVideoOthers < MAX_MESH_VIDEO_SENDERS
    const videoCapReached = wantVideo && !allowVideoSlot

    const nowIso = new Date().toISOString()
    ctx.checked(
      await ctx.db.from('chat_call_participants').upsert(
        {
          call_id: reconciled.id,
          organization_id: orgId,
          employee_email: actorEmail,
          status: 'joined',
          audio_muted: Boolean(body.audioMuted),
          video_enabled: allowVideoSlot,
          screen_sharing: false,
          joined_at: nowIso,
          left_at: null,
          last_heartbeat_at: nowIso,
        },
        { onConflict: 'call_id,employee_email' },
      ),
    )

    const joinedCount =
      parts.filter((p) => p.status === 'joined' && normEmail(String(p.employee_email)) !== actorEmail).length + 1
    const nextStatus = joinedCount >= 2 || reconciled.status === 'active' ? 'active' : 'ringing'
    const updatedCall = ctx.checked(
      await ctx.db
        .from('chat_calls')
        .update({
          status: nextStatus,
          connected_at: reconciled.connected_at ?? (nextStatus === 'active' ? nowIso : null),
          peak_participants: Math.max(Number(reconciled.peak_participants ?? 1), joinedCount),
          updated_at: nowIso,
        })
        .eq('id', reconciled.id)
        .eq('organization_id', orgId)
        .in('status', ['ringing', 'active'])
        .select('*')
        .maybeSingle(),
    )
    if (!updatedCall) {
      await ctx.db
        .from('chat_call_participants')
        .update({ status: 'left', video_enabled: false, screen_sharing: false, left_at: nowIso })
        .eq('call_id', reconciled.id)
        .eq('organization_id', orgId)
        .eq('employee_email', actorEmail)
      ctx.fail(409, 'This call has already ended')
    }

    const nameMap = await loadUserNames(ctx, orgId)
    const convNameMap = new Map<string, string | null>([
      [String(reconciled.conversation_id), conv.name ? String(conv.name) : null],
    ])

    return {
      call: await hydrateCall(ctx, orgId, updatedCall, nameMap, convNameMap),
      iceServers: getIceServers(),
      maxVideoSenders: MAX_MESH_VIDEO_SENDERS,
      videoCapReached,
    }
  }

  if (operation === 'call_decline') {
    const { call, conv } = await loadCallAndVerifyMember(body.callId)
    const nameMap = await loadUserNames(ctx, orgId)
    const convNameMap = new Map<string, string | null>([
      [String(call.conversation_id), conv.name ? String(conv.name) : null],
    ])

    // Do not mutate participant state on an already-finalized call
    if (call.status !== 'ringing' && call.status !== 'active') {
      return { ok: true, call: await hydrateCall(ctx, orgId, call, nameMap, convNameMap) }
    }
    if (normEmail(String(call.initiated_by)) === actorEmail) {
      ctx.fail(400, 'Call initiator cannot decline their own call')
    }

    const myPart = ctx.checked(
      await ctx.db
        .from('chat_call_participants')
        .select('id,status')
        .eq('call_id', call.id)
        .eq('organization_id', orgId)
        .eq('employee_email', actorEmail)
        .maybeSingle(),
    ) as { id: string; status: string } | null
    if (myPart?.status === 'joined') {
      ctx.fail(409, 'Cannot decline a call you have already joined')
    }

    const nowIso = new Date().toISOString()
    await ctx.db
      .from('chat_call_participants')
      .update({
        status: 'declined',
        video_enabled: false,
        screen_sharing: false,
        left_at: nowIso,
      })
      .eq('call_id', call.id)
      .eq('organization_id', orgId)
      .eq('employee_email', actorEmail)
      .eq('status', 'ringing')

    let latestCall = call
    if (call.mode === 'direct' && call.status === 'ringing') {
      latestCall = await finalizeCall(ctx, orgId, call, 'declined', 'declined', actorEmail)
    }

    return { ok: true, call: await hydrateCall(ctx, orgId, latestCall, nameMap, convNameMap) }
  }

  if (operation === 'call_leave') {
    const { call, conv } = await loadCallAndVerifyMember(body.callId)
    const nameMap = await loadUserNames(ctx, orgId)
    const convNameMap = new Map<string, string | null>([
      [String(call.conversation_id), conv.name ? String(conv.name) : null],
    ])

    // Do not overwrite finalized call participant history
    if (call.status !== 'ringing' && call.status !== 'active') {
      return { ok: true, call: await hydrateCall(ctx, orgId, call, nameMap, convNameMap) }
    }

    const nowIso = new Date().toISOString()
    await ctx.db
      .from('chat_call_participants')
      .update({
        status: 'left',
        video_enabled: false,
        screen_sharing: false,
        left_at: nowIso,
      })
      .eq('call_id', call.id)
      .eq('organization_id', orgId)
      .eq('employee_email', actorEmail)
      .in('status', ['ringing', 'joined'])

    const parts = (ctx.checked(
      await ctx.db
        .from('chat_call_participants')
        .select('*')
        .eq('call_id', call.id)
        .eq('organization_id', orgId)
        .order('created_at', { ascending: true }),
    ) ?? []) as Array<Record<string, unknown>>

    const remainingJoined = parts.filter((p) => p.status === 'joined')
    let latestCall = call
    if (remainingJoined.length === 0) {
      const endStatus = call.connected_at ? 'ended' : 'missed'
      latestCall = await finalizeCall(ctx, orgId, call, endStatus, 'completed', actorEmail)
    } else if (call.mode === 'direct' && remainingJoined.length <= 1 && call.status === 'active') {
      latestCall = await finalizeCall(ctx, orgId, call, 'ended', 'completed', actorEmail)
    }

    return { ok: true, call: await hydrateCall(ctx, orgId, latestCall, nameMap, convNameMap) }
  }

  if (operation === 'call_end') {
    const { call, conv, member } = await loadCallAndVerifyMember(body.callId)
    const isHost = normEmail(String(call.initiated_by)) === actorEmail
    const isGroupMod = conv.type === 'group' && (member.role === 'owner' || member.role === 'admin')
    if (conv.type === 'group' && !isHost && !isGroupMod) {
      ctx.fail(403, 'Only the call host or a group admin can end a group call for everyone')
    }

    const endStatus = call.connected_at ? 'ended' : 'missed'
    const endedCall = await finalizeCall(ctx, orgId, call, endStatus, 'ended_by_user', actorEmail)
    await ctx.db.from('chat_audit_events').insert({
      organization_id: orgId,
      actor_email: actorEmail,
      action: 'call_ended',
      target_type: 'chat_call',
      target_id: String(call.id),
      metadata: { conversation_id: call.conversation_id, status: endStatus },
    })

    const nameMap = await loadUserNames(ctx, orgId)
    const convNameMap = new Map<string, string | null>([
      [String(call.conversation_id), conv.name ? String(conv.name) : null],
    ])
    return { ok: true, call: await hydrateCall(ctx, orgId, endedCall, nameMap, convNameMap) }
  }

  if (operation === 'call_signal_send') {
    assertCallsAllowed(false)
    const { call } = await loadCallAndVerifyMember(body.callId)
    if (call.status !== 'ringing' && call.status !== 'active') {
      ctx.fail(409, 'Call is no longer active')
    }

    // Per-user rate limit on WebRTC signaling to prevent DB flooding
    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString()
    const recentSignalsRes = await ctx.db
      .from('chat_call_signals')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId)
      .eq('from_email', actorEmail)
      .gte('created_at', oneMinuteAgo)
    if ((recentSignalsRes.count ?? 0) >= MAX_SIGNALS_PER_MINUTE) {
      ctx.fail(429, 'Too many call signals sent. Please wait a moment.')
    }

    const toEmail = normEmail(String(body.toEmail ?? ''))
    const signalType = String(body.signalType ?? '').trim()
    if (!toEmail || toEmail === actorEmail) ctx.fail(400, 'Invalid signal recipient')
    if (!VALID_SIGNAL_TYPES.has(signalType)) ctx.fail(400, 'Invalid signal type')

    const rawPayload = body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
      ? (body.payload as Record<string, unknown>)
      : null
    if (!rawPayload) ctx.fail(400, 'Signal payload is required')
    const serialized = JSON.stringify(rawPayload)
    if (serialized.length > MAX_SIGNAL_PAYLOAD_BYTES) {
      ctx.fail(413, 'Signal payload too large')
    }
    const payload = validateAndSanitizeSignalPayload(signalType, rawPayload, ctx.fail)

    const [partsRes, targetMemRes, activeUsers] = await Promise.all([
      ctx.db
        .from('chat_call_participants')
        .select('employee_email,status')
        .eq('call_id', call.id)
        .eq('organization_id', orgId)
        .in('employee_email', [actorEmail, toEmail]),
      ctx.db
        .from('chat_conversation_members')
        .select('id')
        .eq('conversation_id', String(call.conversation_id))
        .eq('organization_id', orgId)
        .eq('employee_email', toEmail)
        .is('removed_at', null)
        .maybeSingle(),
      loadUserNames(ctx, orgId),
    ])

    const parts = (ctx.checked(partsRes) ?? []) as Array<{ employee_email: string; status: string }>
    const senderPart = parts.find((p) => normEmail(p.employee_email) === actorEmail)
    const targetPart = parts.find((p) => normEmail(p.employee_email) === toEmail)
    if (!senderPart || senderPart.status !== 'joined') {
      ctx.fail(403, 'You must be joined in the call to send signals')
    }
    if (!targetPart || targetPart.status !== 'joined' || !ctx.checked(targetMemRes) || !activeUsers.has(toEmail)) {
      return { ok: false, skipped: 'recipient_not_joined' }
    }

    const inserted = ctx.checked(
      await ctx.db
        .from('chat_call_signals')
        .insert({
          call_id: call.id,
          organization_id: orgId,
          from_email: actorEmail,
          to_email: toEmail,
          signal_type: signalType,
          payload,
          consumed_at: null,
        })
        .select('id')
        .single(),
    )

    return { ok: true, id: inserted.id }
  }

  if (operation === 'call_media_state') {
    assertCallsAllowed(body.videoEnabled === true)
    const { call, conv } = await loadCallAndVerifyMember(body.callId)
    if (call.status !== 'ringing' && call.status !== 'active') {
      ctx.fail(409, 'Call is no longer active')
    }

    const parts = (ctx.checked(
      await ctx.db
        .from('chat_call_participants')
        .select('employee_email,status,video_enabled')
        .eq('call_id', call.id)
        .eq('organization_id', orgId),
    ) ?? []) as Array<{ employee_email: string; status: string; video_enabled: boolean }>

    const myPart = parts.find((p) => normEmail(p.employee_email) === actorEmail)
    if (!myPart || myPart.status !== 'joined') {
      ctx.fail(403, 'You must be joined in the call to update media state')
    }

    const patch: Record<string, unknown> = { last_heartbeat_at: new Date().toISOString() }
    if (typeof body.audioMuted === 'boolean') patch.audio_muted = body.audioMuted
    if (typeof body.screenSharing === 'boolean') patch.screen_sharing = body.screenSharing

    let videoCapReached = false
    if (typeof body.videoEnabled === 'boolean') {
      if (body.videoEnabled) {
        if (orgSettings.allow_video_calls === false) {
          ctx.fail(403, 'Video calls are disabled by your organisation policy')
        }
        const otherVideoCount = parts.filter(
          (p) => p.status === 'joined' && p.video_enabled && normEmail(p.employee_email) !== actorEmail,
        ).length
        if (otherVideoCount >= MAX_MESH_VIDEO_SENDERS) {
          videoCapReached = true
          patch.video_enabled = false
        } else {
          patch.video_enabled = true
        }
      } else {
        patch.video_enabled = false
      }
    }

    const updatedPart = ctx.checked(
      await ctx.db
        .from('chat_call_participants')
        .update(patch)
        .eq('call_id', call.id)
        .eq('organization_id', orgId)
        .eq('employee_email', actorEmail)
        .eq('status', 'joined')
        .select('id')
        .maybeSingle(),
    )
    if (!updatedPart) {
      ctx.fail(403, 'You must be joined in the call to update media state')
    }

    // Promote call_type to video if a joined participant turns on camera during a voice call
    if (patch.video_enabled === true && call.call_type === 'audio') {
      await ctx.db
        .from('chat_calls')
        .update({ call_type: 'video', updated_at: new Date().toISOString() })
        .eq('id', call.id)
        .eq('organization_id', orgId)
      call.call_type = 'video'
    }

    const nameMap = await loadUserNames(ctx, orgId)
    const convNameMap = new Map<string, string | null>([
      [String(call.conversation_id), conv.name ? String(conv.name) : null],
    ])
    return {
      call: await hydrateCall(ctx, orgId, call, nameMap, convNameMap),
      videoCapReached,
      maxVideoSenders: MAX_MESH_VIDEO_SENDERS,
    }
  }

  if (operation === 'call_poll') {
    const callId = typeof body.callId === 'string' ? body.callId.trim() : ''
    const nameMap = await loadUserNames(ctx, orgId)

    if (callId) {
      assertCallsAllowed(false)
      const { call, conv } = await loadCallAndVerifyMember(callId)
      const nowIso = new Date().toISOString()

      // Refresh heartbeat for joined caller
      await ctx.db
        .from('chat_call_participants')
        .update({ last_heartbeat_at: nowIso })
        .eq('call_id', call.id)
        .eq('organization_id', orgId)
        .eq('employee_email', actorEmail)
        .eq('status', 'joined')

      const callParts = (ctx.checked(
        await ctx.db
          .from('chat_call_participants')
          .select('*')
          .eq('call_id', call.id)
          .eq('organization_id', orgId)
          .order('created_at', { ascending: true }),
      ) ?? []) as Array<Record<string, unknown>>

      const reconciled = await reconcileCall(ctx, orgId, call, Date.now(), callParts)
      const convNameMap = new Map<string, string | null>([
        [String(reconciled.conversation_id), conv.name ? String(conv.name) : null],
      ])
      const hydrated = await hydrateCall(
        ctx,
        orgId,
        reconciled,
        nameMap,
        convNameMap,
        reconciled.status === 'ringing' || reconciled.status === 'active' ? callParts : undefined,
      )

      // Atomically claim & consume pending signals addressed to actorEmail (prevents duplicate delivery on concurrent polls)
      let signals: Array<Record<string, unknown>> = []
      if (reconciled.status === 'ringing' || reconciled.status === 'active') {
        const pendingIds = (ctx.checked(
          await ctx.db
            .from('chat_call_signals')
            .select('id')
            .eq('call_id', call.id)
            .eq('organization_id', orgId)
            .eq('to_email', actorEmail)
            .is('consumed_at', null)
            .order('created_at', { ascending: true })
            .limit(100),
        ) ?? []) as Array<{ id: string }>

        if (pendingIds.length > 0) {
          const ids = pendingIds.map((s) => String(s.id))
          signals = ((ctx.checked(
            await ctx.db
              .from('chat_call_signals')
              .update({ consumed_at: nowIso })
              .in('id', ids)
              .eq('organization_id', orgId)
              .eq('to_email', actorEmail)
              .is('consumed_at', null)
              .select('id,call_id,from_email,to_email,signal_type,payload,created_at'),
          ) ?? []) as Array<Record<string, unknown>>).sort(
            (a, b) => Date.parse(String(a.created_at)) - Date.parse(String(b.created_at)),
          )
        }
      }

      return {
        call: hydrated,
        signals,
        iceServers: getIceServers(),
        maxVideoSenders: MAX_MESH_VIDEO_SENDERS,
      }
    }

    // Inbox poll across all active conversations — respect chat/call disable flags & avoid leaking ICE/TURN creds
    if (!orgSettings.chat_enabled || !myPerms.chat_enabled || orgSettings.allow_calls === false || myPerms.can_make_calls === false) {
      return {
        activeCallsByConv: {},
        incomingCalls: [],
        maxVideoSenders: MAX_MESH_VIDEO_SENDERS,
      }
    }

    const myMemberships = (ctx.checked(
      await ctx.db
        .from('chat_conversation_members')
        .select('conversation_id')
        .eq('employee_email', actorEmail)
        .eq('organization_id', orgId)
        .is('removed_at', null),
    ) ?? []) as Array<{ conversation_id: string }>

    const convIds = myMemberships.map((m) => String(m.conversation_id))
    const convNameMap = new Map<string, string | null>()
    if (convIds.length > 0) {
      const convs = (ctx.checked(
        await ctx.db
          .from('chat_conversations')
          .select('id,name')
          .in('id', convIds)
          .eq('organization_id', orgId),
      ) ?? []) as Array<{ id: string; name: string | null }>
      for (const c of convs) convNameMap.set(c.id, c.name)
    }

    const { activeCallsByConv, incomingCalls } = await loadActiveCallsForUser(
      ctx,
      orgId,
      actorEmail,
      convIds,
      nameMap,
      convNameMap,
    )

    return {
      activeCallsByConv,
      incomingCalls,
      iceServers: getIceServers(),
      maxVideoSenders: MAX_MESH_VIDEO_SENDERS,
    }
  }

  ctx.fail(400, `Unknown chat call operation: ${operation}`)
}
