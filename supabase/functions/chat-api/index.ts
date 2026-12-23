import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function sanitizeText(input: string): string {
  return input
    .replace(/\u0000/g, '')
    .replace(/[<>]/g, (ch) => (ch === '<' ? '&lt;' : '&gt;'))
    .trim();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!supabaseUrl || !serviceKey || !authHeader) {
      return json({ error: 'Unauthorized' }, 401);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const token = authHeader.replace(/^Bearer\s+/i, '');
    const { data: userData, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userData?.user?.email) {
      return json({ error: 'Invalid session' }, 401);
    }

    // Resolve active approved_users record (enforces deactivation revocation & org binding)
    const { data: actor, error: actorErr } = await admin
      .from('approved_users')
      .select('id, email, name, role, organization_id, status')
      .ilike('email', userData.user.email)
      .eq('status', 'active')
      .maybeSingle();

    if (actorErr || !actor) {
      return json({ error: 'Account is inactive or not authorized' }, 403);
    }

    const orgId = actor.organization_id as string;
    const body = await req.json();
    const action = String(body?.action ?? '');

    // Helper: verify conversation belongs to actor's org AND actor is an active member
    async function requireMembership(conversationId: string) {
      const { data: conv } = await admin
        .from('chat_conversations')
        .select('*')
        .eq('id', conversationId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!conv) return null;

      const { data: member } = await admin
        .from('chat_conversation_members')
        .select('*')
        .eq('conversation_id', conversationId)
        .eq('employee_id', actor.id)
        .eq('organization_id', orgId)
        .is('removed_at', null)
        .maybeSingle();
      if (!member) return null;
      return { conv, member };
    }

    switch (action) {
      case 'list_org_employees': {
        const query = String(body?.query ?? '').trim();
        let reqQ = admin
          .from('approved_users')
          .select('id, name, email, role, organization_id, status')
          .eq('organization_id', orgId)
          .eq('status', 'active')
          .neq('id', actor.id)
          .order('name', { ascending: true })
          .limit(100);
        if (query) {
          reqQ = reqQ.or(`name.ilike.%${query}%,email.ilike.%${query}%`);
        }
        const { data: employees, error } = await reqQ;
        if (error) return json({ error: error.message }, 400);

        const { data: presences } = await admin
          .from('chat_user_presence')
          .select('employee_id, status, last_seen_at')
          .eq('organization_id', orgId);

        const presenceMap = new Map((presences ?? []).map((p) => [p.employee_id, p]));
        const enriched = (employees ?? []).map((e) => ({
          ...e,
          presence: presenceMap.get(e.id)?.status ?? 'offline',
          last_seen_at: presenceMap.get(e.id)?.last_seen_at ?? null,
        }));
        return json({ employees: enriched });
      }

      case 'list_conversations': {
        const { data: memberships, error } = await admin
          .from('chat_conversation_members')
          .select('conversation_id, role, muted_until, pinned_at, last_read_at, mark_unread, notification_pref')
          .eq('employee_id', actor.id)
          .eq('organization_id', orgId)
          .is('removed_at', null);
        if (error) return json({ error: error.message }, 400);

        const convIds = (memberships ?? []).map((m) => m.conversation_id);
        if (convIds.length === 0) return json({ conversations: [] });

        const { data: conversations } = await admin
          .from('chat_conversations')
          .select('*')
          .in('id', convIds)
          .eq('organization_id', orgId)
          .order('last_message_at', { ascending: false, nullsFirst: false });

        const { data: allMembers } = await admin
          .from('chat_conversation_members')
          .select('*, employee:approved_users(id, name, email, role, organization_id, status)')
          .in('conversation_id', convIds)
          .eq('organization_id', orgId)
          .is('removed_at', null);

        const memMap = new Map((memberships ?? []).map((m) => [m.conversation_id, m]));
        const result = (conversations ?? []).map((c) => {
          const myMem = memMap.get(c.id);
          return {
            ...c,
            is_muted: Boolean(myMem?.muted_until && new Date(myMem.muted_until) > new Date()),
            is_pinned: Boolean(myMem?.pinned_at),
            mark_unread: Boolean(myMem?.mark_unread),
            members: (allMembers ?? []).filter((m) => m.conversation_id === c.id),
          };
        });
        return json({ conversations: result });
      }

      case 'create_direct_conversation': {
        const targetId = String(body?.targetEmployeeId ?? '');
        const { data: target } = await admin
          .from('approved_users')
          .select('id, email, organization_id, status')
          .eq('id', targetId)
          .eq('organization_id', orgId)
          .eq('status', 'active')
          .maybeSingle();

        if (!target) {
          return json({ error: 'Employee not found in your organisation' }, 403);
        }

        const a = actor.email.toLowerCase();
        const b = target.email.toLowerCase();
        const pairKey = a < b ? `${a}|${b}` : `${b}|${a}`;

        const { data: existing } = await admin
          .from('chat_conversations')
          .select('*')
          .eq('organization_id', orgId)
          .eq('type', 'direct')
          .eq('direct_pair_key', pairKey)
          .maybeSingle();

        if (existing) {
          return json({ conversation: existing });
        }

        const { data: created, error: createErr } = await admin
          .from('chat_conversations')
          .insert({
            organization_id: orgId,
            type: 'direct',
            direct_pair_key: pairKey,
            created_by: actor.id,
          })
          .select('*')
          .single();

        if (createErr) return json({ error: createErr.message }, 400);

        await admin.from('chat_conversation_members').insert([
          { conversation_id: created.id, organization_id: orgId, employee_id: actor.id, role: 'member' },
          { conversation_id: created.id, organization_id: orgId, employee_id: target.id, role: 'member' },
        ]);

        return json({ conversation: created });
      }

      case 'create_group_conversation': {
        const name = sanitizeText(String(body?.name ?? ''));
        const description = sanitizeText(String(body?.description ?? ''));
        const memberIds = Array.isArray(body?.memberIds) ? (body.memberIds as string[]) : [];
        if (!name) return json({ error: 'Group name is required' }, 400);

        // Validate all members belong to the same organisation
        const { data: validMembers } = await admin
          .from('approved_users')
          .select('id')
          .eq('organization_id', orgId)
          .eq('status', 'active')
          .in('id', memberIds);

        const validIds = new Set((validMembers ?? []).map((m) => m.id));
        validIds.delete(actor.id);

        const { data: created, error: createErr } = await admin
          .from('chat_conversations')
          .insert({
            organization_id: orgId,
            type: 'group',
            name,
            description: description || null,
            avatar_url: body?.avatarUrl ? String(body.avatarUrl) : null,
            created_by: actor.id,
          })
          .select('*')
          .single();

        if (createErr) return json({ error: createErr.message }, 400);

        const rows = [
          { conversation_id: created.id, organization_id: orgId, employee_id: actor.id, role: 'owner' },
          ...[...validIds].map((id) => ({
            conversation_id: created.id,
            organization_id: orgId,
            employee_id: id,
            role: 'member',
          })),
        ];
        await admin.from('chat_conversation_members').insert(rows);

        return json({ conversation: created });
      }

      case 'list_messages': {
        const conversationId = String(body?.conversationId ?? '');
        const membership = await requireMembership(conversationId);
        if (!membership) return json({ error: 'Forbidden' }, 403);

        const limit = Math.min(Math.max(Number(body?.limit ?? 50), 1), 100);
        const before = body?.before ? String(body.before) : null;

        let q = admin
          .from('chat_messages')
          .select('*, attachments:chat_message_attachments(*), reactions:chat_message_reactions(*), receipts:chat_message_receipts(*)')
          .eq('conversation_id', conversationId)
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(limit);

        if (before) {
          q = q.lt('created_at', before);
        }

        const { data: messages, error } = await q;
        if (error) return json({ error: error.message }, 400);

        return json({ messages: (messages ?? []).reverse() });
      }

      case 'send_message': {
        const conversationId = String(body?.conversationId ?? '');
        const membership = await requireMembership(conversationId);
        if (!membership) return json({ error: 'Forbidden' }, 403);

        const clientMessageId = String(body?.clientMessageId ?? crypto.randomUUID());
        const content = sanitizeText(String(body?.content ?? ''));
        const messageType = body?.messageType === 'file' || body?.messageType === 'announcement' ? body.messageType : 'text';

        const { data: inserted, error } = await admin
          .from('chat_messages')
          .upsert(
            {
              conversation_id: conversationId,
              organization_id: orgId,
              sender_id: actor.id,
              client_message_id: clientMessageId,
              content,
              message_type: messageType,
              reply_to_id: body?.replyToId ?? null,
              forwarded_from_id: body?.forwardedFromId ?? null,
              mentions: Array.isArray(body?.mentions) ? body.mentions : [],
              is_announcement: Boolean(body?.isAnnouncement),
            },
            { onConflict: 'conversation_id,sender_id,client_message_id' },
          )
          .select('*')
          .single();

        if (error) return json({ error: error.message }, 400);

        await admin
          .from('chat_conversations')
          .update({
            last_message_at: inserted.created_at,
            last_message_preview: content.slice(0, 120) || (messageType === 'file' ? 'Shared a file' : ''),
            updated_at: new Date().toISOString(),
          })
          .eq('id', conversationId)
          .eq('organization_id', orgId);

        return json({ message: inserted });
      }

      case 'update_presence': {
        const status = body?.status === 'online' || body?.status === 'away' ? body.status : 'offline';
        await admin.from('chat_user_presence').upsert({
          employee_id: actor.id,
          organization_id: orgId,
          status,
          last_seen_at: new Date().toISOString(),
          typing_conversation_id: body?.typingConversationId ?? null,
          typing_at: body?.typingConversationId ? new Date().toISOString() : null,
        });
        return json({ ok: true });
      }

      case 'admin_overview': {
        if (actor.role !== 'admin' && actor.role !== 'super_admin') {
          return json({ error: 'Admin access required' }, 403);
        }
        const [{ count: groupCount }, { count: messageCount }, { data: settings }, { data: attachments }] =
          await Promise.all([
            admin.from('chat_conversations').select('*', { count: 'exact', head: true }).eq('organization_id', orgId).eq('type', 'group'),
            admin.from('chat_messages').select('*', { count: 'exact', head: true }).eq('organization_id', orgId),
            admin.from('chat_org_settings').select('*').eq('organization_id', orgId).maybeSingle(),
            admin.from('chat_message_attachments').select('file_size').eq('organization_id', orgId),
          ]);

        const totalStorageBytes = (attachments ?? []).reduce((sum, a) => sum + Number(a.file_size ?? 0), 0);
        return json({
          groupCount: groupCount ?? 0,
          messageCount: messageCount ?? 0,
          totalStorageBytes,
          settings: settings ?? null,
        });
      }

      case 'admin_update_settings': {
        if (actor.role !== 'admin' && actor.role !== 'super_admin') {
          return json({ error: 'Admin access required' }, 403);
        }
        const patch = body?.settings ?? {};
        const { data: updated, error } = await admin
          .from('chat_org_settings')
          .upsert({
            organization_id: orgId,
            ...patch,
            updated_at: new Date().toISOString(),
          })
          .select('*')
          .single();
        if (error) return json({ error: error.message }, 400);

        await admin.from('chat_audit_events').insert({
          organization_id: orgId,
          actor_id: actor.id,
          action: 'update_chat_org_settings',
          target_type: 'chat_org_settings',
          target_id: orgId,
          metadata: patch,
        });
        return json({ settings: updated });
      }

      default:
        return json({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : 'Internal error' }, 500);
  }
});
