import {computed, ref} from "vue";

/** Admin key lives only in this reactive ref: never persisted anywhere. */
const adminKey = ref("");

export function useAdminKey() {
    const hasKey = computed(() => adminKey.value.trim().length > 0);

    function setKey(value: string): void {
        adminKey.value = value;
    }

    return {adminKey, hasKey, setKey};
}
