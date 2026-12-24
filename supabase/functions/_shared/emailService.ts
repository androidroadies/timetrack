export interface AlertEmailPayload {
  to: string
  subject: string
  html: string
  text: string
  organizationName: string
  employeeName: string
  employeeId: string
  teamName: string
  ruleName: string
  alertType: 'overtime_break' | 'inactivity' | 'restricted_website' | 'job_portal'
  alertDateTime: string
  details: string
  durationLabel?: string | null
}

export interface EmailSendResult {
  status: 'sent' | 'failed' | 'skipped_unconfigured'
  attempts: number
  providerMessageId?: string | null
  error?: string | null
}

export type EmailTransportFn = (payload: AlertEmailPayload) => Promise<{
  ok: boolean
  messageId?: string | null
  error?: string | null
  retryable?: boolean
}>

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function formatAlertTypeLabel(ruleType: AlertEmailPayload['alertType']): string {
  switch (ruleType) {
    case 'overtime_break':
      return 'Overtime Break'
    case 'inactivity':
      return 'Inactivity'
    case 'restricted_website':
      return 'Restricted Website'
    case 'job_portal':
      return 'Job Portal (Policy Event)'
  }
}

export function formatAlertTimestamp(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

export function buildAlertEmailContent(input: {
  to: string
  organizationName: string
  employeeName: string
  employeeId: string
  teamName: string
  ruleName: string
  alertType: AlertEmailPayload['alertType']
  triggeredAtIso: string
  timeZone: string
  details: string
  durationLabel?: string | null
}): AlertEmailPayload {
  const typeLabel = formatAlertTypeLabel(input.alertType)
  const formattedTime = formatAlertTimestamp(input.triggeredAtIso, input.timeZone)
  const subjectPrefix = input.alertType === 'job_portal' ? 'Policy Event' : 'Alert'
  const subject = `[${input.organizationName}] ${subjectPrefix}: ${typeLabel} — ${input.employeeName} (${input.ruleName})`

  const rows: Array<[string, string]> = [
    ['Organization', input.organizationName],
    ['Employee Name', input.employeeName],
    ['Employee ID', input.employeeId],
    ['Team', input.teamName],
    ['Alert Rule', input.ruleName],
    ['Alert Type', typeLabel],
    ['Date & Time', `${formattedTime} (${input.timeZone})`],
    ['Details', input.details],
  ]
  if (input.durationLabel) {
    rows.push(['Duration', input.durationLabel])
  }

  const policyNote = input.alertType === 'job_portal'
    ? 'Note: Job portal access is logged as a policy event for review and is not automatically classified as misconduct.'
    : 'This alert was generated automatically by TimeTrack based on your organization\'s configured team alert rules.'

  const text = [
    `${input.organizationName} — TimeTrack ${subjectPrefix}`,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    '',
    policyNote,
  ].join('\n')

  const htmlRows = rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-weight:600;width:160px;vertical-align:top;">${escapeHtml(k)}</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;">${escapeHtml(v)}</td></tr>`,
    )
    .join('')

  const html = `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
    <div style="background:#0f172a;color:#f8fafc;padding:18px 22px;">
      <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.06em;color:#93c5fd;">${escapeHtml(input.organizationName)} · TimeTrack</div>
      <h2 style="margin:6px 0 0;font-size:18px;font-weight:600;">${escapeHtml(typeLabel)}: ${escapeHtml(input.ruleName)}</h2>
    </div>
    <div style="padding:18px 22px;">
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <tbody>${htmlRows}</tbody>
      </table>
      <p style="margin:16px 0 0;font-size:12px;color:#64748b;line-height:1.5;">${escapeHtml(policyNote)}</p>
    </div>
  </div>
</body>
</html>`

  return {
    to: input.to,
    subject,
    html,
    text,
    organizationName: input.organizationName,
    employeeName: input.employeeName,
    employeeId: input.employeeId,
    teamName: input.teamName,
    ruleName: input.ruleName,
    alertType: input.alertType,
    alertDateTime: formattedTime,
    details: input.details,
    durationLabel: input.durationLabel ?? null,
  }
}

export function createDefaultEmailTransport(getEnv: (key: string) => string | undefined): EmailTransportFn | null {
  const resendKey = getEnv('RESEND_API_KEY')?.trim()
  const fromAddress = getEnv('ALERT_EMAIL_FROM')?.trim() || 'TimeTrack Alerts <alerts@timetrack.local>'
  if (resendKey) {
    return async (payload) => {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromAddress,
            to: [payload.to],
            subject: payload.subject,
            html: payload.html,
            text: payload.text,
          }),
          signal: AbortSignal.timeout(10000),
        })
        const data = await res.json().catch(() => ({})) as { id?: string; message?: string }
        if (res.ok) {
          return { ok: true, messageId: data.id ?? null }
        }
        return {
          ok: false,
          error: data.message || `Email provider returned HTTP ${res.status}`,
          retryable: res.status >= 500 || res.status === 429,
        }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Network error sending email',
          retryable: true,
        }
      }
    }
  }

  const webhookUrl = getEnv('EMAIL_WEBHOOK_URL')?.trim()
  if (webhookUrl && /^https?:\/\//i.test(webhookUrl)) {
    const secret = getEnv('EMAIL_WEBHOOK_SECRET')?.trim()
    return async (payload) => {
      try {
        const res = await fetch(webhookUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
          },
          body: JSON.stringify({ from: fromAddress, ...payload }),
          signal: AbortSignal.timeout(10000),
        })
        const data = await res.json().catch(() => ({})) as { id?: string; error?: string }
        if (res.ok) return { ok: true, messageId: data.id ?? null }
        return {
          ok: false,
          error: data.error || `Email webhook returned HTTP ${res.status}`,
          retryable: res.status >= 500 || res.status === 429,
        }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Network error calling email webhook',
          retryable: true,
        }
      }
    }
  }

  return null
}

export async function sendAlertEmailWithRetry(
  payload: AlertEmailPayload,
  transport: EmailTransportFn | null,
  options: { maxAttempts?: number; baseDelayMs?: number } = {},
): Promise<EmailSendResult> {
  if (!transport) {
    return {
      status: 'skipped_unconfigured',
      attempts: 0,
      error: 'Email delivery provider is not configured (set RESEND_API_KEY or EMAIL_WEBHOOK_URL)',
    }
  }

  const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 3, 5))
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 150)
  let lastError: string | null = null

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await transport(payload)
      if (result.ok) {
        return {
          status: 'sent',
          attempts: attempt,
          providerMessageId: result.messageId ?? null,
        }
      }
      lastError = result.error || 'Email send failed'
      if (!result.retryable || attempt >= maxAttempts) {
        return {
          status: 'failed',
          attempts: attempt,
          error: lastError,
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Unexpected email send error'
      if (attempt >= maxAttempts) {
        return {
          status: 'failed',
          attempts: attempt,
          error: lastError,
        }
      }
    }
    if (baseDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt))
    }
  }

  return {
    status: 'failed',
    attempts: maxAttempts,
    error: lastError || 'Email send failed',
  }
}
