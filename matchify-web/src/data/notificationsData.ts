import type { UserNotification, RoleName } from '@/types';

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

const playerNotifications: UserNotification[] = [
  {
    id: 'ntf_p_001',
    category: 'booking',
    title: 'Booking confirmed',
    message: 'Your Futsal booking at Green Valley Arena (Court 2) is confirmed for tomorrow, 8:00 PM.',
    createdAt: minutesAgo(18),
    read: false,
  },
  {
    id: 'ntf_p_002',
    category: 'payment',
    title: 'Payment successful',
    message: 'PKR 3,000 was paid for your Green Valley Arena booking.',
    createdAt: minutesAgo(19),
    read: false,
  },
  {
    id: 'ntf_p_003',
    category: 'match',
    title: 'Match starting soon',
    message: 'Padel at Margalla Sports Complex starts in 2 hours. Don\u2019t forget to check in.',
    createdAt: minutesAgo(95),
    read: false,
  },
  {
    id: 'ntf_p_004',
    category: 'join_request',
    title: 'Join request accepted',
    message: 'Bilal Ahmed accepted your request to join Tuesday\u2019s 5-a-side futsal match.',
    createdAt: minutesAgo(60 * 6),
    read: true,
  },
  {
    id: 'ntf_p_005',
    category: 'tournament',
    title: 'Tournament update',
    message: 'Islamabad Futsal Cup registration closes in 3 days. Your team is not registered yet.',
    createdAt: minutesAgo(60 * 26),
    read: true,
  },
  {
    id: 'ntf_p_006',
    category: 'system',
    title: 'Welcome to Matchify',
    message: 'Complete your player profile to get better match suggestions.',
    createdAt: minutesAgo(60 * 24 * 5),
    read: true,
  },
];

const captainNotifications: UserNotification[] = [
  {
    id: 'ntf_c_001',
    category: 'join_request',
    title: 'New join request',
    message: 'Fahad Ahmed wants to join Margalla Strikers FC as a midfielder.',
    createdAt: minutesAgo(12),
    read: false,
  },
  {
    id: 'ntf_c_002',
    category: 'tournament',
    title: 'Registration approved',
    message: 'Margalla Strikers FC has been approved for the Rawalpindi Futsal League.',
    createdAt: minutesAgo(60 * 3),
    read: false,
  },
  {
    id: 'ntf_c_003',
    category: 'match',
    title: 'Squad incomplete',
    message: 'Thursday\u2019s match has 8 of 10 players confirmed. Invite 2 more players.',
    createdAt: minutesAgo(60 * 20),
    read: true,
  },
  {
    id: 'ntf_c_004',
    category: 'booking',
    title: 'Booking confirmed',
    message: 'Green Valley Arena, Court 1 \u2014 Friday 9:00 PM is confirmed.',
    createdAt: minutesAgo(60 * 30),
    read: true,
  },
];

const ownerNotifications: UserNotification[] = [
  {
    id: 'ntf_o_001',
    category: 'booking',
    title: 'New booking received',
    message: 'Usman Tariq booked Tennis, Court 1 at Margalla Sports Complex for 7:00 PM.',
    createdAt: minutesAgo(6),
    read: false,
  },
  {
    id: 'ntf_o_002',
    category: 'payment',
    title: 'Payment received',
    message: 'PKR 5,000 received from Danish Iqbal.',
    createdAt: minutesAgo(42),
    read: false,
  },
  {
    id: 'ntf_o_003',
    category: 'booking',
    title: 'Booking cancelled',
    message: 'Fatima Noor cancelled a Padel booking on Court C. The slot is available again.',
    createdAt: minutesAgo(60 * 2),
    read: false,
  },
  {
    id: 'ntf_o_004',
    category: 'system',
    title: 'New review',
    message: 'Green Valley Arena received a 5-star review from Ayesha Raza.',
    createdAt: minutesAgo(60 * 5),
    read: true,
  },
  {
    id: 'ntf_o_005',
    category: 'system',
    title: 'Court under maintenance',
    message: 'Premium Court is marked as under maintenance. Its slots are hidden from players.',
    createdAt: minutesAgo(60 * 28),
    read: true,
  },
];

const adminNotifications: UserNotification[] = [
  {
    id: 'ntf_a_001',
    category: 'system',
    title: 'Facility awaiting approval',
    message: 'Blue Area Sports Hub submitted a new facility listing for review.',
    createdAt: minutesAgo(25),
    read: false,
  },
  {
    id: 'ntf_a_002',
    category: 'system',
    title: 'Review flagged',
    message: 'A ground review was flagged by a facility owner for moderation.',
    createdAt: minutesAgo(60 * 4),
    read: false,
  },
  {
    id: 'ntf_a_003',
    category: 'tournament',
    title: 'Tournament created',
    message: 'Islamabad Futsal Cup was created and is open for registration.',
    createdAt: minutesAgo(60 * 30),
    read: true,
  },
];

export const notificationsByRole: Record<RoleName, UserNotification[]> = {
  player: playerNotifications,
  team_captain: captainNotifications,
  ground_owner: ownerNotifications,
  // Front-desk staff hear about bookings, not money.
  facility_staff: ownerNotifications.filter((n) => n.category === 'booking'),
  admin: adminNotifications,
};
