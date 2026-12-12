import { Redirect } from 'expo-router';
import { useAuth } from '@/auth/AuthProvider';
import { teamHome } from '@/routes';

/** `/`: the Home of the team the sign-in is in, whose name is in every one of its screens' addresses. */
export default function Index() {
  const team = useAuth().current?.team;
  // Signed out, the root layout's gate shows the sign-in screen.
  return team ? <Redirect href={teamHome(team)} /> : null;
}
