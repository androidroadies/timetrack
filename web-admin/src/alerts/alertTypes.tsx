import { Briefcase, Clock, Coffee, Globe } from 'lucide-react';
import type { AlertRuleType } from '../api';
import type { BadgeTone } from '../components';

/** Label and colour of every alert type, shared by the alert log, alert rules and team pages. */
export const ALERT_TYPE_META: Record<AlertRuleType, { label: string; tone: BadgeTone }> = {
  overtime_break: { label: 'Overtime Break', tone: 'warning' },
  inactivity: { label: 'Inactivity', tone: 'danger' },
  restricted_website: { label: 'Restricted Website', tone: 'accent' },
  job_portal: { label: 'Job Portal', tone: 'neutral' },
};

export function AlertTypeIcon({ type }: { type: AlertRuleType }) {
  if (type === 'overtime_break') return <Coffee size={12} aria-hidden="true" />;
  if (type === 'inactivity') return <Clock size={12} aria-hidden="true" />;
  if (type === 'job_portal') return <Briefcase size={12} aria-hidden="true" />;
  return <Globe size={12} aria-hidden="true" />;
}
