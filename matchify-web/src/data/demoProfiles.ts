import { playerIdFor } from '@/data/bookingsData';

// DEMO MODE ONLY: photos and bios people set in this tab (and a few seeded bios). Resets on reload.

const photos = new Map<string, string>();
const bios = new Map<string, string>([
  ['usr_player_01', 'Futsal most evenings, cricket on weekends. Always up for a friendly game in F-10 or G-11.'],
  ['usr_captain_01', 'Captain, organiser and stand-in goalkeeper. Looking for players who turn up on time.'],
  [playerIdFor('Sana Malik'), 'Badminton doubles, left-handed. Happy to play with beginners.'],
  [playerIdFor('Hira Baig'), 'New to padel and loving it.'],
]);

export const demoProfiles = {
  photo: (userId: string) => photos.get(userId),
  setPhoto(userId: string, dataUrl: string | null) {
    if (dataUrl) photos.set(userId, dataUrl);
    else photos.delete(userId);
  },
  bio: (userId: string) => bios.get(userId),
  setBio(userId: string, bio: string) {
    if (bio) bios.set(userId, bio);
    else bios.delete(userId);
  },
};
