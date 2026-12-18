import {ref} from "vue";

/** Shared transient notice state. Alert role is reserved for errors. */
export function useNotice() {
    const notice = ref<string | null>(null);
    const noticeAlert = ref(false);

    function showNotice(message: string, alert: boolean): void {
        notice.value = message;
        noticeAlert.value = alert;
    }

    function clearNotice(): void {
        notice.value = null;
        noticeAlert.value = false;
    }

    return {notice, noticeAlert, showNotice, clearNotice};
}
