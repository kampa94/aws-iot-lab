import {computed, ref} from "vue";

export interface SessionUser {
    readonly email: string;
    readonly groups: readonly string[];
}

export interface SessionTokens {
    readonly idToken: string;
    readonly accessToken: string;
    readonly refreshToken: string;
}

export interface Session {
    readonly user: SessionUser;
    readonly tokens: SessionTokens;
}

/** Session lives only in this module-scope ref: never persisted, never in localStorage. */
const session = ref<Session | null>(null);

export function useSession() {
    const user = computed(() => (session.value === null ? null : session.value.user));

    function setSession(value: Session): void {
        session.value = value;
    }

    function clearSession(): void {
        session.value = null;
    }

    return {session, user, setSession, clearSession};
}
