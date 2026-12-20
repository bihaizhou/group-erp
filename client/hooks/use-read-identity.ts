import { useAuthentication } from '@nocobase/app-plugin-authentication/client';
import { useAuthorizationRevision } from '@nocobase/app-plugin-authorization/client';

/** Keep concurrent reads isolated across a sign-in or permission change. */
export function useReadIdentity() {
  const { session, isPending } = useAuthentication();
  const revision = useAuthorizationRevision();
  return {
    ready: !isPending,
    identity: [session?.user?.id, session?.session?.id, revision] as const,
  };
}
