<script setup lang="ts">
import {ref} from "vue";
import {useRouter} from "vue-router";

import {register} from "../api";

const MIN_PASSWORD_LENGTH = 12;

const router = useRouter();

const email = ref("");
const password = ref("");
const submitting = ref(false);
const notice = ref<string | null>(null);
const noticeAlert = ref(false);

function showNotice(message: string, alert: boolean): void {
    notice.value = message;
    noticeAlert.value = alert;
}

async function submitRegister(): Promise<void> {
    if (submitting.value) {
        return;
    }
    const mail = email.value.trim();
    if (mail.length === 0 || password.value.length === 0) {
        showNotice("Inserire email e password.", true);
        return;
    }
    if (password.value.length < MIN_PASSWORD_LENGTH) {
        showNotice("La password deve avere almeno 12 caratteri.", true);
        return;
    }
    notice.value = null;
    submitting.value = true;
    const outcome = await register(mail, password.value);
    submitting.value = false;
    if (!outcome.ok) {
        showNotice(outcome.error.message, true);
        return;
    }
    void router.push({path: "/login", query: {registered: "1"}});
}

function backToLogin(): void {
    void router.push("/login");
}
</script>

<template>
    <div class="view">
        <section class="card login-card" aria-labelledby="register-title">
            <div class="section-heading">
                <div>
                    <h2 id="register-title">Registrazione</h2>
                    <p class="section-note">Crea un account proprietario nExpressed.</p>
                </div>
            </div>

            <form class="controls onboard-controls" novalidate @submit.prevent="submitRegister">
                <label class="field field--device" for="register-email">
                    <span>Email</span>
                    <input
                        id="register-email"
                        v-model.trim="email"
                        type="email"
                        autocomplete="username"
                        spellcheck="false"
                        placeholder="utente@esempio.it"
                    />
                </label>
                <label class="field" for="register-password">
                    <span>Password</span>
                    <input
                        id="register-password"
                        v-model="password"
                        type="password"
                        autocomplete="new-password"
                        placeholder="Password"
                        aria-describedby="register-password-hint"
                    />
                    <span id="register-password-hint" class="field-hint">
                        Minimo 12 caratteri, con maiuscola, minuscola, numero e simbolo.
                    </span>
                </label>
                <button type="submit" :aria-disabled="submitting">
                    {{ submitting ? "Registrazione…" : "Registrati" }}
                </button>
                <button type="button" class="secondary-button" @click="backToLogin">
                    Torna al login
                </button>
            </form>

            <div v-if="notice !== null" aria-live="polite" aria-atomic="true">
                <p class="empty-state" :role="noticeAlert ? 'alert' : undefined">{{ notice }}</p>
            </div>

            <p class="section-note">
                I token restano solo in memoria: al refresh della pagina serve di nuovo l'accesso.
            </p>
        </section>
    </div>
</template>
