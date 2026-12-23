import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  Loader2,
  LogIn,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  buildWhatsAppUrl,
  formatBookingTimeRange,
  formatReadableDate,
  recordBookingEmailSent,
  subscribeToAllBookingsForAdmin,
  updateBookingStatusAsAdmin,
} from '../lib/bookingsStore';
import {
  getTodayUkIsoDate,
  getTomorrowUkIsoDate,
  sendBookingEmail,
  sendDailyRemindersBatch,
} from '../lib/emailService';
import type { LessonBooking } from '../types/booking';
import { AuthErrorBanner } from './AuthErrorBanner';
import { StudentStoriesUploader } from './StudentStoriesUploader';

interface AdminBookingsViewProps {
  initialSection?: 'bookings' | 'stories';
  onBackHome: () => void;
  onBookingsMutated: () => void;
  onStoriesMutated: () => void;
}

type SortMode = 'upcoming' | 'newest';
type NoticeState = { tone: 'success' | 'info' | 'error'; text: string } | null;

const PAGE_STEP = 200;

export const AdminBookingsView: React.FC<AdminBookingsViewProps> = ({
  initialSection = 'bookings',
  onBackHome,
  onBookingsMutated,
  onStoriesMutated,
}) => {
  const { user, authReady, signingIn, isAdmin, signInWithGoogle, signOutUser } = useAuth();
  const [section, setSection] = useState<'bookings' | 'stories'>(initialSection);
  const [bookings, setBookings] = useState<LessonBooking[]>([]);
  const [fetchLimit, setFetchLimit] = useState(PAGE_STEP);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tab, setTab] = useState<'pending' | 'confirmed' | 'cancelled' | 'all'>('pending');
  const [sortMode, setSortMode] = useState<SortMode>('upcoming');
  const [sendingReminders, setSendingReminders] = useState(false);
  const [notice, setNotice] = useState<NoticeState>(null);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    setLoading(true);
    setLoadError(null);

    const unsubscribe = subscribeToAllBookingsForAdmin(
      fetchLimit,
      (list, moreAvailable) => {
        setBookings(list);
        setHasMore(moreAvailable);
        setLoading(false);
      },
      () => {
        setLoadError('Could not load live bookings right now. Check your connection and sign-in.');
        setLoading(false);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [authReady, isAdmin, fetchLimit]);

  const counts = useMemo(
    () => ({
      pending: bookings.filter((b) => b.status === 'pending').length,
      confirmed: bookings.filter((b) => b.status === 'confirmed').length,
      cancelled: bookings.filter((b) => b.status === 'cancelled').length,
      all: bookings.length,
    }),
    [bookings]
  );

  const tomorrowIso = useMemo(() => getTomorrowUkIsoDate(), []);
  const todayIso = useMemo(() => getTodayUkIsoDate(), []);

  const tomorrowConfirmed = useMemo(
    () =>
      bookings
        .filter((b) => b.status === 'confirmed' && b.date === tomorrowIso)
        .sort((a, b) => a.time.localeCompare(b.time)),
    [bookings, tomorrowIso]
  );

  const unsentTomorrowConfirmed = useMemo(
    () => tomorrowConfirmed.filter((b) => !b.reminderEmailSentAt),
    [tomorrowConfirmed]
  );

  const formatShortTimestamp = (iso?: string): string => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/London',
    });
  };

  const visible = useMemo(() => {
    const filtered = tab === 'all' ? bookings : bookings.filter((b) => b.status === tab);
    const copy = [...filtered];

    if (sortMode === 'newest') {
      return copy.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    }

    return copy.sort((a, b) => {
      const aUpcoming = a.status !== 'cancelled' && a.date >= todayIso;
      const bUpcoming = b.status !== 'cancelled' && b.date >= todayIso;
      if (aUpcoming && !bUpcoming) return -1;
      if (!aUpcoming && bUpcoming) return 1;
      if (aUpcoming && bUpcoming) {
        return `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`);
      }
      return `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`);
    });
  }, [bookings, tab, sortMode, todayIso]);

  const handleStatusChange = async (
    booking: LessonBooking,
    nextStatus: 'confirmed' | 'cancelled'
  ) => {
    setBusyId(booking.id);
    setNotice(null);
    try {
      await updateBookingStatusAsAdmin(booking, nextStatus);
      onBookingsMutated();

      const updatedBooking = { ...booking, status: nextStatus };
      const emailType = nextStatus === 'confirmed' ? 'confirmation' : 'cancellation';
      const emailResult = await sendBookingEmail(
        emailType,
        updatedBooking,
        nextStatus === 'cancelled' ? { cancelledBy: 'instructor' } : undefined
      );

      if (nextStatus === 'cancelled') {
        void sendBookingEmail('admin_cancel_alert', updatedBooking, {
          cancelledBy: 'instructor',
        });
      }

      if (emailResult.sent) {
        await recordBookingEmailSent(booking.id, emailType);
        setNotice({
          tone: 'success',
          text: `${nextStatus === 'confirmed' ? 'Confirmed' : 'Cancelled'} ${booking.reference} and emailed ${booking.email}.`,
        });
      } else if (!emailResult.configured) {
        setNotice({
          tone: 'info',
          text: `${nextStatus === 'confirmed' ? 'Confirmed' : 'Cancelled'} ${booking.reference}. Add EmailJS keys to your environment to send automatic emails.`,
        });
      } else {
        setNotice({
          tone: 'error',
          text: `${nextStatus === 'confirmed' ? 'Confirmed' : 'Cancelled'} ${booking.reference}, but email to ${booking.email} failed.`,
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSendSingleEmail = async (
    booking: LessonBooking,
    emailType: 'confirmation' | 'cancellation' | 'reminder'
  ) => {
    setBusyId(booking.id);
    setNotice(null);
    try {
      const emailResult = await sendBookingEmail(
        emailType,
        booking,
        emailType === 'cancellation' ? { cancelledBy: 'instructor' } : undefined
      );

      if (emailResult.sent) {
        await recordBookingEmailSent(booking.id, emailType);
        setNotice({
          tone: 'success',
          text: `Sent ${emailType} email for ${booking.reference} to ${booking.email} and saved in Firebase.`,
        });
      } else if (!emailResult.configured) {
        setNotice({
          tone: 'info',
          text: 'EmailJS is not configured yet. Add your EmailJS keys to send emails.',
        });
      } else {
        setNotice({
          tone: 'error',
          text: `Failed to send ${emailType} email for ${booking.reference} to ${booking.email}.`,
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSendReminders = async () => {
    if (unsentTomorrowConfirmed.length === 0) return;
    setSendingReminders(true);
    setNotice(null);
    try {
      const result = await sendDailyRemindersBatch(unsentTomorrowConfirmed);
      if (!result.configured) {
        setNotice({
          tone: 'info',
          text: 'EmailJS is not configured yet. Add your EmailJS service, public key, and template IDs to send reminders.',
        });
        return;
      }

      if (result.sentIds.length > 0) {
        await Promise.all(
          result.sentIds.map((id) => recordBookingEmailSent(id, 'reminder'))
        );
      }

      if (result.failedCount === 0) {
        setNotice({
          tone: 'success',
          text: `Sent ${result.sentCount} reminder ${result.sentCount === 1 ? 'email' : 'emails'} for tomorrow (${formatReadableDate(tomorrowIso)}).`,
        });
      } else {
        setNotice({
          tone: 'error',
          text: `Sent ${result.sentCount} reminder ${result.sentCount === 1 ? 'email' : 'emails'}; ${result.failedCount} failed.`,
        });
      }
    } finally {
      setSendingReminders(false);
    }
  };

  if (!authReady) {
    return (
      <div className="container-fisa pt-32 pb-24 flex justify-center">
        <Loader2 className="w-7 h-7 animate-spin text-amber-dark" />
      </div>
    );
  }

  return (
    <div className="container-fisa pt-28 pb-20 lg:pt-32 min-h-[70vh]">
      <div className="max-w-5xl mx-auto">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-charcoal mb-6 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to FisaDrive Home</span>
        </button>

        {!user ? (
          <div className="bg-surface border border-border rounded-sm p-10 text-center max-w-md mx-auto">
            <h1 className="font-display text-2xl font-bold text-charcoal mb-2">
              Instructor Portal
            </h1>
            <p className="text-sm text-muted-foreground mb-6">
              Sign in with your FisaDrive Google account (`fisadrive@gmail.com`) to manage lesson
              bookings or upload student pass photos and comments.
            </p>
            <AuthErrorBanner className="mb-5 text-left" />
            <button
              type="button"
              disabled={signingIn}
              onClick={() => void signInWithGoogle()}
              className="inline-flex items-center justify-center gap-2 bg-amber hover:bg-amber-dark text-charcoal font-display font-semibold uppercase tracking-wider text-sm px-6 py-3 rounded-sm cursor-pointer disabled:opacity-60"
            >
              {signingIn ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <LogIn className="w-4 h-4" />
              )}
              <span>Sign in with Google</span>
            </button>
          </div>
        ) : !isAdmin ? (
          <div className="bg-surface border border-border rounded-sm p-10 text-center max-w-md mx-auto">
            <h1 className="font-display text-2xl font-bold text-charcoal mb-2">
              Instructor Access Required
            </h1>
            <p className="text-sm text-muted-foreground mb-6">
              {user.email} does not have instructor portal permissions. Sign in with
              fisadrive@gmail.com.
            </p>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="border border-border hover:border-charcoal text-charcoal text-sm px-5 py-2.5 rounded-sm cursor-pointer"
            >
              Sign out
            </button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
              <div>
                <h1 className="font-display text-3xl sm:text-4xl font-bold text-charcoal">
                  Instructor Portal
                </h1>
                <p className="text-sm text-muted-foreground mt-1">Signed in as {user.email}</p>
              </div>
              <button
                type="button"
                onClick={() => void signOutUser()}
                className="border border-border hover:border-charcoal text-charcoal text-sm px-4 py-2 rounded-sm cursor-pointer"
              >
                Sign out
              </button>
            </div>

            {/* Section Switch: Bookings vs Student Photos & Reviews */}
            <div className="inline-flex items-center gap-1 p-1 bg-muted rounded-sm border border-border mb-8">
              <button
                type="button"
                onClick={() => setSection('bookings')}
                className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                  section === 'bookings'
                    ? 'bg-charcoal text-white'
                    : 'text-charcoal/80 hover:text-charcoal'
                }`}
              >
                <Calendar className="w-4 h-4" />
                <span>Lesson Bookings</span>
              </button>
              <button
                type="button"
                onClick={() => setSection('stories')}
                className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                  section === 'stories'
                    ? 'bg-charcoal text-white'
                    : 'text-charcoal/80 hover:text-charcoal'
                }`}
              >
                <Camera className="w-4 h-4" />
                <span>Student Photos &amp; Comments</span>
              </button>
            </div>

            {section === 'stories' ? (
              <StudentStoriesUploader onStoriesChanged={onStoriesMutated} />
            ) : (
              <>
                <div className="grid grid-cols-3 gap-4 mb-6">
                  <div className="bg-surface border border-border rounded-sm p-5">
                    <p className="font-display text-3xl font-bold text-charcoal tabular-nums">
                      {counts.pending}
                    </p>
                    <p className="text-xs text-muted-foreground uppercase tracking-wider mt-1">
                      Needs Confirming
                    </p>
                  </div>
                  <div className="bg-surface border border-border rounded-sm p-5">
                    <p className="font-display text-3xl font-bold text-charcoal tabular-nums">
                      {counts.confirmed}
                    </p>
                    <p className="text-xs text-muted-foreground uppercase tracking-wider mt-1">
                      Confirmed
                    </p>
                  </div>
                  <div className="bg-surface border border-border rounded-sm p-5">
                    <p className="font-display text-3xl font-bold text-charcoal tabular-nums">
                      {counts.all}
                      {hasMore ? '+' : ''}
                    </p>
                    <p className="text-xs text-muted-foreground uppercase tracking-wider mt-1">
                      Total Requests
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
                  <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-muted rounded-sm border border-border">
                    {(['pending', 'confirmed', 'cancelled', 'all'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTab(t)}
                        className={`px-4 py-1.5 text-sm font-medium rounded-sm capitalize transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                          tab === t ? 'bg-charcoal text-white' : 'text-charcoal/75 hover:text-charcoal'
                        }`}
                      >
                        {t} ({counts[t]})
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="inline-flex items-center gap-1 p-1 bg-muted rounded-sm border border-border">
                      <button
                        type="button"
                        onClick={() => setSortMode('upcoming')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                          sortMode === 'upcoming'
                            ? 'bg-surface text-charcoal shadow-xs'
                            : 'text-charcoal/70 hover:text-charcoal'
                        }`}
                      >
                        Upcoming first
                      </button>
                      <button
                        type="button"
                        onClick={() => setSortMode('newest')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                          sortMode === 'newest'
                            ? 'bg-surface text-charcoal shadow-xs'
                            : 'text-charcoal/70 hover:text-charcoal'
                        }`}
                      >
                        Newest first
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={sendingReminders || unsentTomorrowConfirmed.length === 0}
                      onClick={() => void handleSendReminders()}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-amber hover:bg-amber-dark text-charcoal rounded-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {sendingReminders ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Bell className="w-3.5 h-3.5" />
                      )}
                      <span>
                        Send reminders for tomorrow ({unsentTomorrowConfirmed.length})
                      </span>
                    </button>
                  </div>
                </div>

                {notice && (
                  <div
                    role="status"
                    className={`mb-5 px-4 py-3 text-sm rounded-sm border flex items-center justify-between gap-3 ${
                      notice.tone === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : notice.tone === 'error'
                          ? 'bg-red-50 border-red-200 text-red-900'
                          : 'bg-amber/10 border-amber/40 text-charcoal'
                    }`}
                  >
                    <span>{notice.text}</span>
                    <button
                      type="button"
                      onClick={() => setNotice(null)}
                      className="text-xs underline underline-offset-2 shrink-0 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {loadError && (
                  <div className="mb-5 px-4 py-3 text-sm rounded-sm border bg-red-50 border-red-200 text-red-900">
                    {loadError}
                  </div>
                )}

                {loading ? (
                  <div className="py-12 flex justify-center">
                    <Loader2 className="w-6 h-6 animate-spin text-amber-dark" />
                  </div>
                ) : visible.length === 0 ? (
                  <div className="bg-surface border border-border rounded-sm p-8 text-center text-muted-foreground text-sm">
                    No bookings in this category.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {visible.map((b) => (
                      <div
                        key={b.id}
                        className="bg-surface border border-border rounded-sm p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5"
                      >
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-2.5 text-xs">
                            <span className="font-mono font-semibold text-charcoal tabular-nums">
                              {b.reference}
                            </span>
                            <span aria-hidden="true">·</span>
                            {b.status === 'pending' && (
                              <span className="inline-flex items-center gap-1 font-semibold text-amber-dark">
                                <Clock className="w-3.5 h-3.5" /> Pending
                              </span>
                            )}
                            {b.status === 'confirmed' && (
                              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Confirmed
                              </span>
                            )}
                            {b.status === 'cancelled' && (
                              <span className="inline-flex items-center gap-1 font-semibold text-muted-foreground">
                                <XCircle className="w-3.5 h-3.5" /> Cancelled
                              </span>
                            )}
                            {b.status === 'confirmed' && b.date === tomorrowIso && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-semibold text-amber-dark">
                                  Tomorrow{b.reminderEmailSentAt ? ' (Reminded)' : ''}
                                </span>
                              </>
                            )}
                          </div>

                          <h2 className="font-display text-xl font-bold text-charcoal">
                            {b.name} — {b.service}
                          </h2>

                          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-charcoal/85">
                            <span className="inline-flex items-center gap-1.5">
                              <Calendar className="w-4 h-4 text-amber-dark" />
                              {formatReadableDate(b.date)} ·{' '}
                              <span className="font-mono tabular-nums">
                                {formatBookingTimeRange(b.time, b.durationHours, b.endTime)}
                              </span>
                            </span>
                            <a
                              href={`tel:${b.phone}`}
                              className="inline-flex items-center gap-1.5 hover:text-amber-dark tabular-nums"
                            >
                              <Phone className="w-4 h-4 text-amber-dark" />
                              {b.phone}
                            </a>
                            <a
                              href={`mailto:${b.email}`}
                              className="inline-flex items-center gap-1.5 hover:text-amber-dark"
                            >
                              <Mail className="w-4 h-4 text-amber-dark" />
                              {b.email}
                            </a>
                            <span className="inline-flex items-center gap-1.5">
                              <MapPin className="w-4 h-4 text-amber-dark" />
                              {[b.address1, b.city, b.postcode].filter(Boolean).join(', ')}
                            </span>
                          </div>

                          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground">
                            {b.alertEmailSentAt && (
                              <span className="inline-flex items-center gap-1">
                                <Mail className="w-3.5 h-3.5 text-emerald-700" />
                                Alert sent {formatShortTimestamp(b.alertEmailSentAt)}
                              </span>
                            )}
                            {b.confirmationEmailSentAt && (
                              <span className="inline-flex items-center gap-1 text-emerald-800">
                                <Mail className="w-3.5 h-3.5 text-emerald-700" />
                                Confirmation sent {formatShortTimestamp(b.confirmationEmailSentAt)}
                              </span>
                            )}
                            {b.reminderEmailSentAt && (
                              <span className="inline-flex items-center gap-1 text-emerald-800">
                                <Bell className="w-3.5 h-3.5 text-emerald-700" />
                                Reminder sent {formatShortTimestamp(b.reminderEmailSentAt)}
                              </span>
                            )}
                            {b.cancellationEmailSentAt && (
                              <span className="inline-flex items-center gap-1 text-charcoal/80">
                                <Mail className="w-3.5 h-3.5 text-charcoal/60" />
                                Cancellation sent {formatShortTimestamp(b.cancellationEmailSentAt)}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                          <a
                            href={buildWhatsAppUrl(
                              `Hi ${b.name}, it's Kaz from FisaDrive confirming your ${b.service} lesson on ${formatReadableDate(
                                b.date
                              )} (${formatBookingTimeRange(b.time, b.durationHours, b.endTime)}).`
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#1D8A48] hover:bg-[#17723B] text-white rounded-sm"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>WhatsApp</span>
                          </a>

                          {b.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busyId === b.id}
                              onClick={() => void handleStatusChange(b, 'confirmed')}
                              className="px-4 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-sm cursor-pointer disabled:opacity-60"
                            >
                              Confirm
                            </button>
                          )}

                          {b.status === 'confirmed' && b.date >= todayIso && (
                            <button
                              type="button"
                              disabled={busyId === b.id}
                              onClick={() => void handleSendSingleEmail(b, 'reminder')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-amber/70 bg-amber/15 hover:bg-amber/30 text-charcoal rounded-sm cursor-pointer disabled:opacity-60"
                            >
                              <Bell className="w-3.5 h-3.5" />
                              <span>{b.reminderEmailSentAt ? 'Resend reminder' : 'Send reminder'}</span>
                            </button>
                          )}

                          {b.status === 'confirmed' && !b.confirmationEmailSentAt && (
                            <button
                              type="button"
                              disabled={busyId === b.id}
                              onClick={() => void handleSendSingleEmail(b, 'confirmation')}
                              className="px-3.5 py-2 text-xs font-semibold border border-border hover:border-charcoal text-charcoal rounded-sm cursor-pointer disabled:opacity-60"
                            >
                              Email confirmation
                            </button>
                          )}

                          {b.status === 'cancelled' && !b.cancellationEmailSentAt && (
                            <button
                              type="button"
                              disabled={busyId === b.id}
                              onClick={() => void handleSendSingleEmail(b, 'cancellation')}
                              className="px-3.5 py-2 text-xs font-semibold border border-border hover:border-charcoal text-charcoal rounded-sm cursor-pointer disabled:opacity-60"
                            >
                              Email cancellation
                            </button>
                          )}

                          {b.status !== 'cancelled' && (
                            <button
                              type="button"
                              disabled={busyId === b.id}
                              onClick={() => void handleStatusChange(b, 'cancelled')}
                              className="px-4 py-2 text-xs font-semibold border border-red-300 text-red-700 hover:bg-red-50 rounded-sm cursor-pointer disabled:opacity-60"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>
                    ))}

                    {hasMore && (
                      <div className="pt-2 text-center">
                        <button
                          type="button"
                          onClick={() => setFetchLimit((prev) => prev + PAGE_STEP)}
                          className="border border-border hover:border-charcoal bg-surface text-charcoal text-sm font-medium px-5 py-2.5 rounded-sm cursor-pointer"
                        >
                          Load older bookings
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
};
