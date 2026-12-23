import { CONTACT_INFO } from '../data/fisadriveData';
import type { LessonBooking } from '../types/booking';
import { formatBookingTimeRange, formatReadableDate } from './bookingsStore';

const EMAILJS_ENDPOINT = 'https://api.emailjs.com/api/v1.0/email/send';

export type BookingEmailType =
  | 'confirmation'
  | 'cancellation'
  | 'new_booking_alert'
  | 'admin_cancel_alert'
  | 'reminder';

export interface EmailSendResult {
  sent: boolean;
  configured: boolean;
  error?: string;
}

interface EmailJsConfig {
  serviceId: string;
  publicKey: string;
  templates: Record<BookingEmailType, string>;
}

function getEmailJsConfig(): EmailJsConfig {
  const env = import.meta.env;
  const serviceId = String(env.VITE_EMAILJS_SERVICE_ID || '').trim();
  const publicKey = String(env.VITE_EMAILJS_PUBLIC_KEY || '').trim();
  const confirmation = String(env.VITE_EMAILJS_TEMPLATE_CONFIRMATION || '').trim();
  const cancellation = String(env.VITE_EMAILJS_TEMPLATE_CANCELLATION || '').trim();
  const adminAlert = String(env.VITE_EMAILJS_TEMPLATE_ADMIN_ALERT || '').trim();
  const reminder = String(env.VITE_EMAILJS_TEMPLATE_REMINDER || '').trim() || confirmation;

  return {
    serviceId,
    publicKey,
    templates: {
      confirmation,
      cancellation,
      new_booking_alert: adminAlert,
      admin_cancel_alert: adminAlert,
      reminder,
    },
  };
}

export function isEmailJsConfiguredFor(type?: BookingEmailType): boolean {
  const cfg = getEmailJsConfig();
  if (!cfg.serviceId || !cfg.publicKey) return false;
  if (!type) return true;
  return Boolean(cfg.templates[type]);
}

function buildEmailCopy(
  type: BookingEmailType,
  booking: LessonBooking,
  cancelledBy?: 'student' | 'instructor'
): { toEmail: string; toName: string; subject: string; message: string } {
  const dateLabel = formatReadableDate(booking.date);
  const timeLabel = formatBookingTimeRange(
    booking.time,
    booking.durationHours,
    booking.endTime
  );
  const pickup = [booking.address1, booking.city, booking.postcode].filter(Boolean).join(', ');

  if (type === 'new_booking_alert') {
    return {
      toEmail: CONTACT_INFO.email,
      toName: 'Kaz (FisaDrive)',
      subject: `New booking request ${booking.reference} — ${booking.name}`,
      message: [
        `New lesson request received on FisaDrive.`,
        ``,
        `Reference: ${booking.reference}`,
        `Student: ${booking.name}`,
        `Phone: ${booking.phone}`,
        `Email: ${booking.email}`,
        `Course: ${booking.service}`,
        `Date: ${dateLabel}`,
        `Time: ${timeLabel}`,
        `Pick-up: ${pickup}`,
        booking.notes ? `Notes: ${booking.notes}` : null,
      ]
        .filter((line): line is string => line !== null)
        .join('\n'),
    };
  }

  if (type === 'admin_cancel_alert') {
    const actor = cancelledBy === 'student' ? 'the learner' : 'Kaz (Instructor Portal)';
    return {
      toEmail: CONTACT_INFO.email,
      toName: 'Kaz (FisaDrive)',
      subject: `Booking cancelled ${booking.reference} — ${booking.name}`,
      message: [
        `A lesson booking was cancelled by ${actor}.`,
        ``,
        `Reference: ${booking.reference}`,
        `Student: ${booking.name}`,
        `Phone: ${booking.phone}`,
        `Email: ${booking.email}`,
        `Course: ${booking.service}`,
        `Date: ${dateLabel}`,
        `Time: ${timeLabel}`,
        `Pick-up: ${pickup}`,
        `The time slot has been reopened for booking.`,
      ].join('\n'),
    };
  }

  if (type === 'confirmation') {
    const isPending = booking.status === 'pending';
    return {
      toEmail: booking.email,
      toName: booking.name,
      subject: isPending
        ? `Booking request received — ${dateLabel} (${booking.reference})`
        : `Lesson confirmed — ${dateLabel} (${booking.reference})`,
      message: (isPending
        ? [
            `Hi ${booking.name},`,
            ``,
            `Thanks for booking with FisaDrive. We have received your ${booking.service} lesson request and Kaz will confirm it shortly.`,
            ``,
            `Reference: ${booking.reference}`,
            `Date: ${dateLabel}`,
            `Time: ${timeLabel}`,
            `Pick-up: ${pickup}`,
            ``,
            `If you have any questions, call or WhatsApp ${CONTACT_INFO.primaryPhone}.`,
            ``,
            `Thanks,`,
            `FisaDrive`,
          ]
        : [
            `Hi ${booking.name},`,
            ``,
            `Your FisaDrive ${booking.service} lesson with Kaz is confirmed.`,
            ``,
            `Reference: ${booking.reference}`,
            `Date: ${dateLabel}`,
            `Time: ${timeLabel}`,
            `Pick-up: ${pickup}`,
            ``,
            `Please have your UK provisional licence ready for your lesson.`,
            `Need to reschedule? Please give at least 48 hours notice by replying or calling ${CONTACT_INFO.primaryPhone}.`,
            ``,
            `See you soon,`,
            `Kaz — FisaDrive`,
          ]
      ).join('\n'),
    };
  }

  if (type === 'reminder') {
    return {
      toEmail: booking.email,
      toName: booking.name,
      subject: `Reminder: Your driving lesson — ${dateLabel} at ${timeLabel} (${booking.reference})`,
      message: [
        `Hi ${booking.name},`,
        ``,
        `Friendly reminder about your upcoming FisaDrive ${booking.service} lesson with Kaz.`,
        ``,
        `Reference: ${booking.reference}`,
        `Date: ${dateLabel}`,
        `Time: ${timeLabel}`,
        `Pick-up: ${pickup}`,
        ``,
        `Please bring your UK provisional licence. Call or WhatsApp ${CONTACT_INFO.primaryPhone} if you need anything.`,
        ``,
        `See you soon,`,
        `Kaz — FisaDrive`,
      ].join('\n'),
    };
  }

  const byText =
    cancelledBy === 'student'
      ? 'You have cancelled your upcoming lesson.'
      : 'Your lesson has been cancelled by FisaDrive.';

  return {
    toEmail: booking.email,
    toName: booking.name,
    subject: `Lesson cancelled — ${dateLabel} (${booking.reference})`,
    message: [
      `Hi ${booking.name},`,
      ``,
      byText,
      ``,
      `Reference: ${booking.reference}`,
      `Course: ${booking.service}`,
      `Date: ${dateLabel}`,
      `Time: ${timeLabel}`,
      ``,
      `If you would like to rebook another slot, visit our website or contact Kaz on ${CONTACT_INFO.primaryPhone}.`,
      ``,
      `Regards,`,
      `FisaDrive`,
    ].join('\n'),
  };
}

export async function sendBookingEmail(
  type: BookingEmailType,
  booking: LessonBooking,
  options?: { cancelledBy?: 'student' | 'instructor' }
): Promise<EmailSendResult> {
  const cfg = getEmailJsConfig();
  const templateId = cfg.templates[type];

  if (!cfg.serviceId || !cfg.publicKey || !templateId) {
    return { sent: false, configured: false };
  }

  const copy = buildEmailCopy(type, booking, options?.cancelledBy);
  if (!copy.toEmail) {
    return { sent: false, configured: true, error: 'Missing recipient email address.' };
  }

  const dateLabel = formatReadableDate(booking.date);
  const timeLabel = formatBookingTimeRange(
    booking.time,
    booking.durationHours,
    booking.endTime
  );
  const pickup = [booking.address1, booking.city, booking.postcode].filter(Boolean).join(', ');

  const statusValue =
    type === 'cancellation' || type === 'admin_cancel_alert'
      ? 'cancelled'
      : type === 'new_booking_alert'
        ? 'pending'
        : booking.status;

  const templateParams = {
    email_type: type,
    to_email: copy.toEmail,
    to_name: copy.toName,
    subject: copy.subject,
    message: copy.message,
    reference: booking.reference,
    student_name: booking.name,
    student_email: booking.email,
    student_phone: booking.phone,
    service: booking.service,
    date: dateLabel,
    iso_date: booking.date,
    time: timeLabel,
    duration_hours: String(booking.durationHours),
    pickup_address: pickup,
    city: booking.city,
    postcode: booking.postcode,
    notes: booking.notes || 'None',
    status: statusValue,
    instructor_name: CONTACT_INFO.instructorName,
    instructor_email: CONTACT_INFO.email,
    instructor_phone: CONTACT_INFO.primaryPhone,
  };

  try {
    const response = await fetch(EMAILJS_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        service_id: cfg.serviceId,
        template_id: templateId,
        user_id: cfg.publicKey,
        template_params: templateParams,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      return {
        sent: false,
        configured: true,
        error: errorText || `EmailJS returned status ${response.status}.`,
      };
    }

    return { sent: true, configured: true };
  } catch (err) {
    return {
      sent: false,
      configured: true,
      error: err instanceof Error ? err.message : 'Network error sending email.',
    };
  }
}

export function getTomorrowUkIsoDate(): string {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(tomorrow);
}

export function getTodayUkIsoDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export async function sendDailyRemindersBatch(bookings: LessonBooking[]): Promise<{
  configured: boolean;
  sentCount: number;
  failedCount: number;
  sentIds: string[];
}> {
  if (!isEmailJsConfiguredFor('reminder')) {
    return { configured: false, sentCount: 0, failedCount: 0, sentIds: [] };
  }

  let sentCount = 0;
  let failedCount = 0;
  const sentIds: string[] = [];

  for (const booking of bookings) {
    const result = await sendBookingEmail('reminder', booking);
    if (result.sent) {
      sentCount += 1;
      sentIds.push(booking.id);
    } else {
      failedCount += 1;
    }
  }

  return { configured: true, sentCount, failedCount, sentIds };
}
