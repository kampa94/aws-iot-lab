<script setup lang="ts">
import {computed, ref} from "vue";

import {claimDevice, isValidDeviceId} from "../api";
import {COGNITO_GROUPS, DEVICE_ID_FORMAT_MESSAGE} from "../constants";
import {useNotice} from "../composables/useNotice";
import {useSession} from "../composables/useSession";
import NoticeComponent from "./NoticeComponent.vue";

const {user} = useSession();

/** Claim section is meant for the users group only. */
const isUser = computed(() => {
    const current = user.value;
    return current !== null && current.groups.includes(COGNITO_GROUPS.users);
});

const claimDeviceId = ref("");
const claiming = ref(false);
const {notice: claimNotice, noticeAlert: claimNoticeAlert, showNotice: showClaimNotice, clearNotice} =
    useNotice();

async function claim(): Promise<void> {
    if (claiming.value) {
        return;
    }
    const candidate = claimDeviceId.value.trim();
    if (!isValidDeviceId(candidate)) {
        showClaimNotice(DEVICE_ID_FORMAT_MESSAGE, true);
        return;
    }

    clearNotice();
    claiming.value = true;
    const result = await claimDevice(candidate);
    claiming.value = false;
    if (!result.ok) {
        showClaimNotice(result.error.message, true);
        return;
    }
    claimDeviceId.value = "";
    showClaimNotice(`Macchina riscattata: ${result.data.deviceId}.`, false);
}
</script>

<template>
    <section v-if="isUser" class="card" aria-labelledby="claim-title">
        <div class="section-heading">
            <div>
                <h2 id="claim-title">Ottieni macchina</h2>
                <p class="section-note">
                    Inserisci l'identificatore della macchina presente nella lista onboard per riservarla.
                </p>
            </div>
        </div>
        <form class="controls onboard-controls" novalidate @submit.prevent="claim">
            <label class="field field--device" for="claim-device-id">
                <span>Device ID da ottenere</span>
                <input
                    id="claim-device-id"
                    v-model.trim="claimDeviceId"
                    autocomplete="off"
                    spellcheck="false"
                    placeholder="nesxpressed-device-0002"
                    aria-describedby="claim-device-hint"
                />
                <span id="claim-device-hint" class="field-hint">1–128 caratteri: lettere, cifre, : _ -</span>
            </label>
            <button type="submit" :aria-disabled="claiming">
                {{ claiming ? "Richiesta…" : "Ottieni macchina" }}
            </button>
        </form>
        <NoticeComponent :notice="claimNotice" :alert="claimNoticeAlert" />
    </section>
</template>
