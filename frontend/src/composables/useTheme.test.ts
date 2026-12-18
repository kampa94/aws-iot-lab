// @vitest-environment happy-dom

import {nextTick} from "vue";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

import {useTheme} from "./useTheme";

function memoryStorage(): Storage {
    const values = new Map<string, string>();
    return {
        get length(): number {
            return values.size;
        },
        clear: () => values.clear(),
        getItem: (key: string) => values.get(key) ?? null,
        key: (index: number) => Array.from(values.keys())[index] ?? null,
        removeItem: (key: string) => values.delete(key),
        setItem: (key: string, value: string) => values.set(key, value),
    } as unknown as Storage;
}

describe("useTheme", () => {
    beforeEach(() => {
        vi.stubGlobal("localStorage", memoryStorage());
        localStorage.clear();
        delete document.documentElement.dataset.theme;
        vi.restoreAllMocks();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("prefers a valid stored theme over the media query", () => {
        localStorage.setItem("nesx-theme", "dark");
        const matchMedia = vi.spyOn(window, "matchMedia");

        const {theme} = useTheme();

        expect(theme.value).toBe("dark");
        expect(matchMedia).not.toHaveBeenCalled();
        expect(document.documentElement.dataset.theme).toBe("dark");
    });

    it("uses the dark-color media query without a stored theme", () => {
        vi.spyOn(window, "matchMedia").mockReturnValue({matches: true} as MediaQueryList);

        const {theme} = useTheme();

        expect(theme.value).toBe("dark");
        expect(window.matchMedia).toHaveBeenCalledWith("(prefers-color-scheme: dark)");
    });

    it("toggles, applies and persists the theme", async () => {
        localStorage.setItem("nesx-theme", "light");
        const {theme, toggle} = useTheme();

        toggle();
        await nextTick();

        expect(theme.value).toBe("dark");
        expect(document.documentElement.dataset.theme).toBe("dark");
        expect(localStorage.getItem("nesx-theme")).toBe("dark");
    });
});
