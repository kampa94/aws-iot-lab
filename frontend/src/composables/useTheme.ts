import {ref, watch} from "vue";

type Theme = "light" | "dark";

const STORAGE_KEY = "nesx-theme";

function initialTheme(): Theme {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark") {
        return stored;
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
}

/** Light/dark theme with localStorage persistence. */
export function useTheme() {
    const theme = ref<Theme>(initialTheme());

    watch(
        theme,
        (value) => {
            document.documentElement.dataset.theme = value;
            localStorage.setItem(STORAGE_KEY, value);
        },
        {immediate: true},
    );

    function toggle(): void {
        theme.value = theme.value === "dark" ? "light" : "dark";
    }

    return {theme, toggle};
}
