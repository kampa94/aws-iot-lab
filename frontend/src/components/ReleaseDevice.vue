<script setup lang="ts">
import {computed, ref, watch} from "vue";

import {releaseDevice, type ApiError} from "../api";
import {COGNITO_GROUPS, DEVICE_ID_FORMAT_MESSAGE} from "../constants";
import {useDevice} from "../composables/useDevice";
import {useNotice} from "../composables/useNotice";
import {useSession} from "../composables/useSession";
import NoticeComponent from "./NoticeComponent.vue";

const emit = defineEmits<{
    released: [deviceId: string];
}>();

const {user} = useSession();
const {deviceId} = useDevice();
const confirming = ref(false);
const releasing = ref(false);
const {notice, noticeAlert, showNotice, clearNotice} = useNotice();

/** Release is hidden from admins, including accounts in both groups. */
const isUser = computed(() => {
    const current = user.value;
    return current !== null
        && current.groups.includes(COGNITO_GROUPS.users)
        && !current.groups.includes(COGNITO_GROUPS.admins);
});

const selectedDeviceId = computed(() => deviceId.value.trim());

watch(selectedDeviceId, () => {
    confirming.value = false;
});

function errorMessage(error: ApiError): string {
    switch (error.status) {
        case 400:
            return DEVICE_ID_FORMAT_MESSAGE;
        case 403:
            return "Non puoi rilasciare questa macchina: non è assegnata al tuo account.";
        case 404:
            return "Macchina non presente nella lista onboard.";
        case 503:
            return "IoT non raggiungibile: rilascio annullato, la macchina resta assegnata al tuo account.";
        default:
            return error.message;
    }
}

async function release(): Promise<void> {
    const candidate = selectedDeviceId.value;
    if (releasing.value || candidate.length === 0) {
        return;
    }
    if (!confirming.value) {
        clearNotice();
        confirming.value = true;
        return;
    }

    clearNotice();
    releasing.value = true;
    const result = await releaseDevice(candidate);
    releasing.value = false;
    confirming.value = false;
    if (!result.ok) {
        showNotice(errorMessage(result.error), true);
        return;
    }
    emit("released", candidate);
    showNotice(`Macchina rilasciata: ${result.data.deviceId}.`, false);
}
</script>

<template>
    <section v-if="isUser" class="card" aria-labelledby="release-title">
        <div class="section-heading">
            <div>
                <h2 id="release-title">Rilascio macchina</h2>
                <p class="section-note">
                    Rilascia la macchina selezionata per renderla di nuovo riscattabile.
                </p>
            </div>
        </div>
        <div class="controls onboard-controls">
            <p class="section-note">
                Device selezionato: <strong>{{ selectedDeviceId || "nessuno" }}</strong>
            </p>
            <button
                type="button"
                class="secondary-button danger-button"
                :aria-disabled="releasing || selectedDeviceId.length === 0"
                @click="release"
            >
                {{ releasing ? "Rilascio…" : confirming ? "Conferma rilascio" : "Rilascia macchina" }}
            </button>
            <button
                v-if="confirming && !releasing"
                type="button"
                class="secondary-button"
                @click="confirming = false"
            >
                Annulla
            </button>
        </div>
        <p v-if="confirming" class="section-note">
            Premi Conferma rilascio per rimuovere l'assegnazione al tuo account.
        </p>
        <NoticeComponent :notice="notice" :alert="noticeAlert" />
    </section>
</template>
