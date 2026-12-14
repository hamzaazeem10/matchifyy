import { api, mockDelay, isLive } from './api';
import { bookingService } from './bookingService';
import { mockCredentials } from '@/data/mockCredentials';
import { demoProfiles } from '@/data/demoProfiles';
import { sportsCatalog } from '@/data/sportsData';
import { categoriesForRole, describeThisDevice } from '@/utils/settings';
import { getPasswordStrength, isValidPkMobile } from '@/utils/validation';
import { todayISO } from '@/utils/slotTime';
import type {
  PlayerSkill,
  SkillLevel,
  AuthUser,
  BookingSettings,
  LoginSession,
  NotificationPreferences,
  PasswordFormValues,
  ProfileFormValues,
  UserProfile,
} from '@/types';

// ---------------------------------------------------------------------------
// MOCK. Notification preferences, owner booking rules and the session list need storage that the current
// database does not have (see docs/BACKEND_REQUIREMENTS.md). Until Sibtain's API exists they live in memory
// here, behind the same typed contract the real endpoints will use. Every rule below is re-checked server-side.
// ---------------------------------------------------------------------------

export const ALLOWED_CANCELLATION_HOURS = [0, 2, 6, 12, 24, 48];
export const ALLOWED_ADVANCE_DAYS = [7, 14, 30, 60, 90];
export const ALLOWED_SLOT_MINUTES = [30, 45, 60, 90, 120];

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const sessions = new Map<string, LoginSession[]>();
const preferences = new Map<string, NotificationPreferences>();
const bookingSettings = new Map<string, BookingSettings>();
const mySports = new Map<string, PlayerSkill[]>();

/** Mock-only: the sports a player said they play, for their profile. */
export function peekMySports(userId: string): PlayerSkill[] | undefined {
  return mySports.get(userId)?.map((s) => ({ ...s }));
}

function sessionsFor(userId: string): LoginSession[] {
  if (!sessions.has(userId)) {
    sessions.set(userId, [
      { id: 'sess_current', device: describeThisDevice(), location: 'Islamabad, Pakistan', lastActiveAt: new Date().toISOString(), current: true },
      { id: 'sess_2', device: 'Safari on iOS', location: 'Islamabad, Pakistan', lastActiveAt: hoursAgo(5), current: false },
      { id: 'sess_3', device: 'Chrome on Windows', location: 'Rawalpindi, Pakistan', lastActiveAt: hoursAgo(72), current: false },
    ]);
  }
  return sessions.get(userId) as LoginSession[];
}

function defaultPreferences(user: AuthUser): NotificationPreferences {
  const categories = {} as NotificationPreferences['categories'];
  (['booking', 'payment', 'match', 'tournament', 'join_request', 'suggestion', 'system'] as const).forEach((c) => {
    categories[c] = { email: c !== 'system' && c !== 'suggestion', inApp: true };
  });
  void user;
  return { categories, promotionsEmail: false };
}

function defaultBookingSettings(): BookingSettings {
  return { autoConfirm: false, requireAdvancePayment: false, freeCancellationHours: 24, advanceBookingDays: 30, defaultSlotMinutes: 60 };
}

/** Demo mode only: dates of birth entered in Settings, by user id. */
const demoDatesOfBirth = new Map<string, string>();

export const MAX_BIO_LENGTH = 300;
/** What the server accepts for a profile photo; utils/media.ts shrinks whatever is picked to fit. */
export const MAX_PHOTO_BYTES = 512 * 1024;

export const settingsService = {
  /** Mock-only: an owner's current booking rules, read synchronously by the booking service when a player books. */
  peekBookingSettings(ownerId: string): BookingSettings {
    return { ...(bookingSettings.get(ownerId) ?? defaultBookingSettings()) };
  },

  async getProfile(user: AuthUser): Promise<UserProfile> {
    if (!isLive('auth')) {
      const entry = mockCredentials.findById(user.id);
      return mockDelay({ id: user.id, fullName: entry?.user.full_name ?? user.full_name, email: user.email, phone: entry?.phone ?? '', role: user.role, dateOfBirth: demoDatesOfBirth.get(user.id) ?? null, bio: demoProfiles.bio(user.id) ?? '', photoUrl: demoProfiles.photo(user.id) ?? user.avatar_url ?? null }, 350);
    }
    return api.get<UserProfile>('/users/me');
  },

  async updateProfile(user: AuthUser, values: ProfileFormValues): Promise<UserProfile> {
    if (!isLive('auth')) {
      const fullName = values.fullName.trim();
      if (fullName.length < 3) throw new Error('Enter your full name (at least 3 characters).');
      if (fullName.length > 80) throw new Error('Your name is too long (80 characters maximum).');
      if (!isValidPkMobile(values.phone)) throw new Error('Enter a valid Pakistani mobile number, e.g. 0300 1234567.');
      if ((values.bio ?? '').trim().length > MAX_BIO_LENGTH) throw new Error(`Keep your bio under ${MAX_BIO_LENGTH} characters.`);
      mockCredentials.update(user.id, { fullName, phone: values.phone.trim() });
      if (values.bio !== undefined) demoProfiles.setBio(user.id, values.bio.trim());
      if (values.dateOfBirth !== undefined) {
        if (values.dateOfBirth) demoDatesOfBirth.set(user.id, values.dateOfBirth);
        else demoDatesOfBirth.delete(user.id);
      }
      return mockDelay({ id: user.id, fullName, email: user.email, phone: values.phone.trim(), role: user.role, dateOfBirth: demoDatesOfBirth.get(user.id) ?? null, bio: demoProfiles.bio(user.id) ?? '', photoUrl: demoProfiles.photo(user.id) ?? user.avatar_url ?? null }, 500);
    }
    return api.patch<UserProfile>('/users/me', {
      full_name: values.fullName,
      phone: values.phone,
      // Only sent when the form has the field (players); left out, the server keeps what it has.
      ...(values.dateOfBirth !== undefined ? { date_of_birth: values.dateOfBirth || null } : {}),
      ...(values.bio !== undefined ? { bio: values.bio.trim() } : {}),
    });
  },

  /** Sets the profile photo (a data URL from preparePicture) or, with null, removes it. Returns where it is now. */
  async savePhoto(user: AuthUser, image: string | null): Promise<string | null> {
    if (!isLive('auth')) {
      demoProfiles.setPhoto(user.id, image);
      return mockDelay(image, 400);
    }
    const { photoUrl } = image ? await api.put<{ photoUrl: string | null }>('/users/me/photo', { image }) : await api.delete<{ photoUrl: string | null }>('/users/me/photo');
    return photoUrl;
  },

  async changePassword(user: AuthUser, values: PasswordFormValues): Promise<{ success: true }> {
    if (!isLive('auth')) {
      const entry = mockCredentials.findById(user.id);
      if (!entry || entry.password !== values.currentPassword) throw new Error('Your current password is incorrect.');
      if (values.newPassword === values.currentPassword) throw new Error('Your new password must be different from your current one.');
      if (values.newPassword.length < 8 || getPasswordStrength(values.newPassword).score < 3) {
        throw new Error('Choose a stronger password: at least 8 characters, mixing upper and lower case, numbers or symbols.');
      }
      mockCredentials.update(user.id, { password: values.newPassword });
      return mockDelay({ success: true }, 600);
    }
    return api.post('/auth/change-password', { ...(values.currentPassword ? { current_password: values.currentPassword } : {}), new_password: values.newPassword });
  },

  async getSessions(user: AuthUser): Promise<LoginSession[]> {
    if (!isLive('auth')) return mockDelay(sessionsFor(user.id).map((s) => ({ ...s })), 350);
    return api.get<LoginSession[]>('/auth/sessions');
  },

  async revokeSession(user: AuthUser, sessionId: string): Promise<{ success: true }> {
    if (!isLive('auth')) {
      const list = sessionsFor(user.id);
      const target = list.find((s) => s.id === sessionId);
      if (!target) throw new Error('That session has already ended.');
      if (target.current) throw new Error('This is the device you’re using. Use “Sign out” instead.');
      sessions.set(user.id, list.filter((s) => s.id !== sessionId));
      return mockDelay({ success: true }, 350);
    }
    return api.delete(`/auth/sessions/${sessionId}`);
  },

  async revokeOtherSessions(user: AuthUser): Promise<{ revoked: number }> {
    if (!isLive('auth')) {
      const list = sessionsFor(user.id);
      const others = list.filter((s) => !s.current);
      sessions.set(user.id, list.filter((s) => s.current));
      return mockDelay({ revoked: others.length }, 450);
    }
    return api.post('/auth/sessions/revoke-others', {});
  },

  async getNotificationPreferences(user: AuthUser): Promise<NotificationPreferences> {
    if (!isLive('people')) {
      const stored = preferences.get(user.id) ?? defaultPreferences(user);
      return mockDelay(JSON.parse(JSON.stringify(stored)) as NotificationPreferences, 300);
    }
    return api.get<NotificationPreferences>('/users/me/notification-preferences');
  },

  async saveNotificationPreferences(user: AuthUser, next: NotificationPreferences): Promise<NotificationPreferences> {
    if (!isLive('people')) {
      const relevant = categoriesForRole(user.role);
      if (relevant.includes('system') && !next.categories.system.inApp) {
        throw new Error('System notifications in the app can’t be turned off. They carry important account and security messages.');
      }
      const saved = JSON.parse(JSON.stringify(next)) as NotificationPreferences;
      preferences.set(user.id, saved);
      return mockDelay(JSON.parse(JSON.stringify(saved)) as NotificationPreferences, 450);
    }
    return api.put<NotificationPreferences>('/users/me/notification-preferences', next);
  },

  async getBookingSettings(user: AuthUser): Promise<BookingSettings> {
    if (!isLive('bookings')) {
      if (user.role !== 'ground_owner') throw new Error('Booking rules are only available to facility owners.');
      return mockDelay({ ...(bookingSettings.get(user.id) ?? defaultBookingSettings()) }, 300);
    }
    return api.get<BookingSettings>('/owners/me/booking-settings');
  },

  async saveBookingSettings(user: AuthUser, next: BookingSettings): Promise<BookingSettings> {
    if (!isLive('bookings')) {
      if (user.role !== 'ground_owner') throw new Error('Booking rules are only available to facility owners.');
      if (!ALLOWED_CANCELLATION_HOURS.includes(next.freeCancellationHours)) throw new Error('Choose one of the available cancellation windows.');
      if (!ALLOWED_ADVANCE_DAYS.includes(next.advanceBookingDays)) throw new Error('Choose one of the available advance-booking limits.');
      if (!ALLOWED_SLOT_MINUTES.includes(next.defaultSlotMinutes)) throw new Error('Choose one of the available slot lengths.');
      bookingSettings.set(user.id, { ...next });
      return mockDelay({ ...next }, 450);
    }
    return api.put<BookingSettings>('/owners/me/booking-settings', next);
  },

  /** The sports the signed-in player plays and their level in each (shown on their profile, used for match-making). */
  async getMySports(user: AuthUser): Promise<PlayerSkill[]> {
    if (!isLive('community')) return mockDelay(peekMySports(user.id) ?? [], 250);
    return api.get<PlayerSkill[]>('/users/me/sports');
  },

  async saveMySports(user: AuthUser, sports: { sportId: string; level: SkillLevel }[]): Promise<PlayerSkill[]> {
    if (!isLive('community')) {
      if (sports.length > 8) throw new Error('Choose at most 8 sports.');
      if (new Set(sports.map((s) => s.sportId)).size !== sports.length) throw new Error('Each sport can be listed once.');
      const saved = sports
        .map((s) => ({ sportId: s.sportId, sportName: sportsCatalog.find((x) => x.id === s.sportId)?.name ?? 'Sport', level: s.level }))
        .sort((a, b) => a.sportName.localeCompare(b.sportName));
      mySports.set(user.id, saved);
      return mockDelay(saved.map((x) => ({ ...x })), 400);
    }
    return api.put<PlayerSkill[]>('/users/me/sports', sports);
  },

  /** Deactivates the account. Owners must first deal with upcoming bookings so players are not left stranded. */
  async deactivateAccount(user: AuthUser, confirmEmail: string): Promise<{ success: true }> {
    if (!isLive('auth')) {
      if (confirmEmail.trim().toLowerCase() !== user.email.toLowerCase()) {
        throw new Error('The email you typed doesn’t match your account.');
      }
      if (user.role === 'ground_owner') {
        const upcoming = bookingService
          .getSnapshot()
          .filter((b) => (b.status === 'pending' || b.status === 'confirmed') && b.booking_date >= todayISO()).length;
        if (upcoming > 0) {
          throw new Error(`You still have ${upcoming} upcoming ${upcoming === 1 ? 'booking' : 'bookings'}. Cancel or complete them before deactivating, so players aren’t left without a court.`);
        }
      }
      mockCredentials.remove(user.id);
      return mockDelay({ success: true }, 600);
    }
    return api.post('/users/me/deactivate', { confirm_email: confirmEmail });
  },
};
