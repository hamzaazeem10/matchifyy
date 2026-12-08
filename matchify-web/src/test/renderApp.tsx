import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '@/routes/AppRoutes';
import { AuthProvider } from '@/context/AuthProvider';
import { ToastProvider } from '@/context/ToastProvider';

export function renderApp(initialPath: string) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <AuthProvider>
        <ToastProvider>
          <AppRoutes />
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

const demoUsers = {
  ground_owner: { id: 'usr_owner_01', full_name: 'Hamza Azeem', email: 'owner@matchify.app', role: 'ground_owner' },
  player: { id: 'usr_player_01', full_name: 'Ahmed Khan', email: 'player@matchify.app', role: 'player' },
  team_captain: { id: 'usr_captain_01', full_name: 'Usman Malik', email: 'captain@matchify.app', role: 'team_captain' },
  admin: { id: 'usr_admin_01', full_name: 'Admin', email: 'admin@matchify.app', role: 'admin' },
  facility_staff: { id: 'usr_staff_01', full_name: 'Bilal Raza', email: 'staff@matchify.app', role: 'facility_staff' },
} as const;

/** Seeds a stored session so a test can start already signed in. */
export function signInAs(role: keyof typeof demoUsers) {
  localStorage.setItem('matchify_session', JSON.stringify({ user: demoUsers[role], token: 'test-token' }));
}
