import type { ChatActor, ChatHelpers } from './chat.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RING_TIMEOUT_MS = 45_000
const HEARTBEAT_TIMEOUT_MS = 30_000
const MAX_MESH_VIDEO_SENDERS = 6
const MAX_SIGNAL_PAYLOAD_BYTES = 65_536

const VALID_SIGNAL_TYPES = new Set(['offer', 'answer', 'ice', 'renegotiate'])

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
) {
  const callId = String(call.id)
  const parts = (ctx.checked(
    await ctx.db
      .from('chat_call_participants')
      .select('*')
      .eq('call_id', callId)
      .eq('organization_id', orgId)
      .order('created_at', { ascending: true }),
  ) ?? []) as Array<Record<string, unknown>>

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
): Promise<Record<string, unknown>> {
  if (call.status !== 'ringing' && call.status !== 'active') return call

  const callId = String(call.id)
  const parts = (ctx.checked(
    await ctx.db
      .from('chat_call_participants')
      .select('*')
      .eq('call_id', callId)
      .eq('organization_id', orgId),
  ) ?? []) as Array<Record<string, unknown>>

  const nowIso = new Date(nowMs).toISOString()
  let mutatedParts = false

  for (const p of parts) {
    if (p.status === 'joined') {
      const hbMs = Date.parse(String(p.last_heartbeat_at ?? p.joined_at ?? p.created_at))
      if (Number.isFinite(hbMs) && nowMs - hbMs > HEARTBEAT_TIMEOUT_MS) {
        await ctx.db
          .from('chat_call_participants')
          .update({
            status: 'left',
            video_enabled: false,
            screen_sharing: false,
            left_at: nowIso,
          })
          .eq('id', p.id)
          .eq('organization_id', orgId)
        p.status = 'left'
        mutatedParts = true
      }
    }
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
 * Fetches live active/ringing calls for the user's conversations (used by bootstrap & inbox poll).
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

  for (const rawCall of rows) {
    const reconciled = await reconcileCall(ctx, orgId, rawCall)
    if (reconciled.status !== 'ringing' && reconciled.status !== 'active') continue

    const hydrated = await hydrateCall(ctx, orgId, reconciled, nameMap, convNameMap)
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
        // Auto-join existing active/ringing call in this conversation
        const nowIso = new Date().toISOString()
        const parts = (ctx.checked(
          await ctx.db
            .from('chat_call_participants')
            .select('*')
            .eq('call_id', reconciled.id)
            .eq('organization_id', orgId),
        ) ?? []) as Array<Record<string, unknown>>

        const currentVideoCount = parts.filter(
          (p) => p.status === 'joined' && p.video_enabled && normEmail(String(p.employee_email)) !== actorEmail,
        ).length
        const wantVideo = callType === 'video' && orgSettings.allow_video_calls !== false
        const allowVideoSlot = wantVideo && currentVideoCount < MAX_MESH_VIDEO_SENDERS
        const videoCapReached = wantVideo && !allowVideoSlot

        ctx.checked(
          await ctx.db.from('chat_call_participants').upsert(
            {
              call_id: reconciled.id,
              organization_id: orgId,
              employee_email: actorEmail,
              status: 'joined',
              audio_muted: false,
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
        const nextCallStatus = joinedCount >= 2 ? 'active' : String(reconciled.status)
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
            .select('*')
            .single(),
        )

        return {
          call: await hydrateCall(ctx, orgId, updatedCall, nameMap, convNameMap),
          iceServers: getIceServers(),
          maxVideoSenders: MAX_MESH_VIDEO_SENDERS,
          videoCapReached,
        }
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
        .select('*')
        .single(),
    )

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

    let latestCall = call
    if (call.mode === 'direct' && call.status === 'ringing') {
      latestCall = await finalizeCall(ctx, orgId, call, 'declined', 'declined', actorEmail)
    }

    const nameMap = await loadUserNames(ctx, orgId)
    const convNameMap = new Map<string, string | null>([
      [String(call.conversation_id), conv.name ? String(conv.name) : null],
    ])
    return { ok: true, call: await hydrateCall(ctx, orgId, latestCall, nameMap, convNameMap) }
  }

  if (operation === 'call_leave') {
    const { call, conv } = await loadCallAndVerifyMember(body.callId)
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

    const parts = (ctx.checked(
      await ctx.db
        .from('chat_call_participants')
        .select('*')
        .eq('call_id', call.id)
        .eq('organization_id', orgId),
    ) ?? []) as Array<Record<string, unknown>>

    const remainingJoined = parts.filter((p) => p.status === 'joined')
    let latestCall = call
    if (call.status === 'ringing' || call.status === 'active') {
      if (remainingJoined.length === 0) {
        const endStatus = call.connected_at ? 'ended' : 'missed'
        latestCall = await finalizeCall(ctx, orgId, call, endStatus, 'completed', actorEmail)
      } else if (call.mode === 'direct' && remainingJoined.length <= 1 && call.status === 'active') {
        latestCall = await finalizeCall(ctx, orgId, call, 'ended', 'completed', actorEmail)
      }
    }

    const nameMap = await loadUserNames(ctx, orgId)
    const convNameMap = new Map<string, string | null>([
      [String(call.conversation_id), conv.name ? String(conv.name) : null],
    ])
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
    const { call } = await loadCallAndVerifyMember(body.callId)
    if (call.status !== 'ringing' && call.status !== 'active') {
      ctx.fail(409, 'Call is no longer active')
    }

    const toEmail = normEmail(String(body.toEmail ?? ''))
    const signalType = String(body.signalType ?? '').trim()
    if (!toEmail || toEmail === actorEmail) ctx.fail(400, 'Invalid signal recipient')
    if (!VALID_SIGNAL_TYPES.has(signalType)) ctx.fail(400, 'Invalid signal type')

    const payload = body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
      ? (body.payload as Record<string, unknown>)
      : null
    if (!payload) ctx.fail(400, 'Signal payload is required')
    const serialized = JSON.stringify(payload)
    if (serialized.length > MAX_SIGNAL_PAYLOAD_BYTES) {
      ctx.fail(413, 'Signal payload too large')
    }

    const parts = (ctx.checked(
      await ctx.db
        .from('chat_call_participants')
        .select('employee_email,status')
        .eq('call_id', call.id)
        .eq('organization_id', orgId)
        .in('employee_email', [actorEmail, toEmail]),
    ) ?? []) as Array<{ employee_email: string; status: string }>

    const senderPart = parts.find((p) => normEmail(p.employee_email) === actorEmail)
    const targetPart = parts.find((p) => normEmail(p.employee_email) === toEmail)
    if (!senderPart || senderPart.status !== 'joined') {
      ctx.fail(403, 'You must be joined in the call to send signals')
    }
    if (!targetPart || targetPart.status !== 'joined') {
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
    const { call, conv } = await loadCallAndVerifyMember(body.callId)
    if (call.status !== 'ringing' && call.status !== 'active') {
      ctx.fail(409, 'Call is no longer active')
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
        const parts = (ctx.checked(
          await ctx.db
            .from('chat_call_participants')
            .select('employee_email,status,video_enabled')
            .eq('call_id', call.id)
            .eq('organization_id', orgId),
        ) ?? []) as Array<{ employee_email: string; status: string; video_enabled: boolean }>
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

    ctx.checked(
      await ctx.db
        .from('chat_call_participants')
        .update(patch)
        .eq('call_id', call.id)
        .eq('organization_id', orgId)
        .eq('employee_email', actorEmail)
        .eq('status', 'joined'),
    )

    // Promote call_type to video if someone turns on camera during a voice call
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

      const reconciled = await reconcileCall(ctx, orgId, call)
      const convNameMap = new Map<string, string | null>([
        [String(reconciled.conversation_id), conv.name ? String(conv.name) : null],
      ])
      const hydrated = await hydrateCall(ctx, orgId, reconciled, nameMap, convNameMap)

      // Fetch unconsumed signals addressed to actorEmail
      let signals: Array<Record<string, unknown>> = []
      if (reconciled.status === 'ringing' || reconciled.status === 'active') {
        const rawSignals = (ctx.checked(
          await ctx.db
            .from('chat_call_signals')
            .select('id,call_id,from_email,to_email,signal_type,payload,created_at')
            .eq('call_id', call.id)
            .eq('organization_id', orgId)
            .eq('to_email', actorEmail)
            .is('consumed_at', null)
            .order('created_at', { ascending: true })
            .limit(100),
        ) ?? []) as Array<Record<string, unknown>>

        if (rawSignals.length > 0) {
          const ids = rawSignals.map((s) => String(s.id))
          await ctx.db
            .from('chat_call_signals')
            .update({ consumed_at: nowIso })
            .in('id', ids)
            .eq('organization_id', orgId)
          signals = rawSignals
        }
      }

      return {
        call: hydrated,
        signals,
        iceServers: getIceServers(),
        maxVideoSenders: MAX_MESH_VIDEO_SENDERS,
      }
    }

    // Inbox poll across all active conversations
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
