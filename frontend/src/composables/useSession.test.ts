import {beforeEach, describe, expect, it} from "vitest";

import {useSession, type Session} from "./useSession";

const exampleSession: Session = {
    user: {email: "user@example.com", groups: ["users"]},
    tokens: {
        idToken: "id-token",
        accessToken: "access-token",
        refreshToken: "refresh-token",
    },
};

describe("useSession", () => {
    beforeEach(() => {
        useSession().clearSession();
    });

    it("starts without an authenticated user", () => {
        const {session, user} = useSession();

        expect(session.value).toBeNull();
        expect(user.value).toBeNull();
    });

    it("shares session and derived user between consumers", () => {
        const first = useSession();
        const second = useSession();

        first.setSession(exampleSession);

        expect(second.session.value).toEqual(exampleSession);
        expect(second.user.value).toEqual(exampleSession.user);
    });

    it("clears both session and user", () => {
        const current = useSession();
        current.setSession(exampleSession);

        current.clearSession();

        expect(current.session.value).toBeNull();
        expect(current.user.value).toBeNull();
    });
});
