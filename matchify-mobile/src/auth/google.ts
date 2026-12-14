import { GoogleSignin, isErrorWithCode, statusCodes } from '@react-native-google-signin/google-signin';
import { ApiError } from '@/api/http';

/** Sent back by Google Play services when the app's package name and signing key aren't registered (see README). */
const NOT_REGISTERED = '10';
const problem = (message: string) => new ApiError(0, message);

/**
 * Opens Google's account chooser and returns the signed ID token the API checks, or null when the person closed it.
 * The token is made for the API's own client ID, the same one the website uses.
 */
export async function askGoogle(webClientId: string): Promise<string | null> {
  try {
    GoogleSignin.configure({ webClientId });
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    // Forget the last choice, so people with several accounts are asked every time.
    await GoogleSignin.signOut().catch(() => null);
    const answer = await GoogleSignin.signIn();
    if (answer.type !== 'success') return null;
    if (!answer.data.idToken) throw problem('Google didn’t confirm your account. Please try again.');
    return answer.data.idToken;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const code = isErrorWithCode(error) ? String(error.code) : '';
    if (code === statusCodes.SIGN_IN_CANCELLED || code === statusCodes.IN_PROGRESS) return null;
    if (code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) throw problem('This phone needs Google Play services for Google sign-in. Please use your email and password.');
    if (code === NOT_REGISTERED || code === 'DEVELOPER_ERROR') throw problem('Google sign-in isn’t set up for this version of the app yet. Please use your email and password.');
    throw problem('Google sign-in didn’t work. Check your connection and try again.');
  }
}
